// Connected calendars in the database (B-041 track G; migration 068 calendar_sources): the source rows – a vault id
// (`secret_id`: the ICS address or Google's refresh token, never the value), the Google calendar written to
// (`write_calendar_id`, the own "Workforce" calendar), the incremental sync token, status, last error (a user-safe sentence) and the last good sync. A source's mirrored
// calendar_events rows are read and written with calendar/repo.ts (track A1: bySource, bySeries, byExternal) through
// sources/apply.ts. A source's per-sync state that has no column (the Google window horizon, the client id used at
// connect) lives in kv namespace 'calendar-sources'; the app calendar made for a Google account (by account, not by row) in
// 'calendar-google-mirror-calendar'.
// Owns: SQL for calendar_sources. Never: a secret value, emits events, or decides a sync.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { bool, int, type Db } from '../../db/database.ts';
import { nul, opt } from '../../store/rows.ts';
import { KvRepo } from '../../store/kv.ts';
import type { CalendarSource, CalendarSourceKind } from '../../../shared/model/calendar.ts';
import { accountKeyOf } from '../writer-record.ts';

type Row = Record<string, unknown>;
/** The stored status ('syncing' is held in memory only: a crash never leaves a source "syncing"). */
export type StoredStatus = 'ok' | 'error' | 'reconnect';

export interface SourceRecord {
  id: string;
  ownerId: string;
  kind: CalendarSourceKind;
  label: string;
  color?: string;
  visible: boolean;
  writable: boolean;
  secretId?: string;
  /** Internal snapshot of the verified Google grant that can use this vault entry. */
  generation?: string;
  writeCalendarId?: string;
  syncToken?: string;
  status: StoredStatus;
  error?: string;
  lastSyncAt?: number;
  createdAt: number;
}

/** kv state of one source (no column for it in 068). */
export interface SourceState {
  /** Google: the end of the window the stored rows cover (a full sync renews it). */
  horizon?: number;
  /** Google: the OAuth client the refresh token belongs to. */
  clientId?: string;
  /** Google, Microsoft: the scopes the person granted (one may be left out on the consent page). */
  scopes?: string[];
  /** Google: the stable sub from the consent's ID token. Also needed for writer withdrawal after grant loss. */
  account?: string;
  /** Google: canonical owner/account key and a fresh nonce per verified consent. Never inferred on upgrade. */
  generation?: string;
  /** Microsoft, CalDAV: the account's own address – who the person is in an entry's organizer and attendees. */
  address?: string;
  /** Microsoft: the online meeting kind the account makes ('teamsForBusiness', 'teamsForConsumer' …); none: no link. */
  meetingProvider?: string;
  /** CalDAV: the server's base address, the login name, the calendar collections read and the one written to. */
  server?: string;
  user?: string;
  calendars?: string[];
  writeHref?: string;
}

const KV_NS = 'calendar-sources';
// Local crash journal, not a distributed lock across PCs.
const CREATE_NS = 'calendar-google-mirror-create';
// The app calendar made for an account, with the OAuth client that made it: Google lists it only to a calendarList scope Autark does not ask for.
const MADE_NS = 'calendar-google-mirror-calendar';

export function googleGeneration(ownerId: string, account: string | undefined): string | undefined {
  const key = accountKeyOf(ownerId, account);
  return key ? `${key}:${randomBytes(16).toString('hex')}` : undefined;
}

function toRecord(row: Row): SourceRecord {
  const record: SourceRecord = {
    id: String(row.id), ownerId: String(row.owner_id), kind: String(row.kind) as CalendarSourceKind, label: String(row.label), visible: bool(row.visible),
    writable: bool(row.writable), status: (['ok', 'error', 'reconnect'].includes(String(row.status)) ? String(row.status) : 'ok') as StoredStatus,
    createdAt: Number(row.created_at),
  };
  const optional = { color: opt<string>(row.color), secretId: opt<string>(row.secret_id), writeCalendarId: opt<string>(row.write_calendar_id),
    syncToken: opt<string>(row.sync_token), error: opt<string>(row.error) };
  for (const [key, value] of Object.entries(optional)) if (value !== undefined) (record as unknown as Record<string, unknown>)[key] = value;
  if (row.last_sync_at !== null && row.last_sync_at !== undefined) record.lastSyncAt = Number(row.last_sync_at);
  return record;
}

/** The public shape (no vault id, no sync token, no write calendar id). */
export function publicSource(record: SourceRecord, status: CalendarSource['status'] = record.status, writable = record.writable): CalendarSource {
  const source: CalendarSource = { id: record.id, ownerId: record.ownerId, kind: record.kind, label: record.label, visible: record.visible, writable, status };
  if (record.color) source.color = record.color;
  if (record.error && status !== 'ok' && status !== 'syncing') source.error = record.error;
  if (record.lastSyncAt !== undefined) source.lastSyncAt = record.lastSyncAt;
  return source;
}

const COLUMNS: Readonly<Record<string, string>> = {
  label: 'label', color: 'color', visible: 'visible', writable: 'writable', secretId: 'secret_id', writeCalendarId: 'write_calendar_id',
  syncToken: 'sync_token', status: 'status', error: 'error', lastSyncAt: 'last_sync_at',
};

export class SourcesRepo {
  readonly db: Db;
  private readonly kv: KvRepo;
  constructor(db: Db) { this.db = db; this.kv = new KvRepo(db); }

  list(ownerId?: string): SourceRecord[] {
    const rows = ownerId === undefined
      ? this.db.all<Row>('SELECT * FROM calendar_sources ORDER BY created_at, id')
      : this.db.all<Row>('SELECT * FROM calendar_sources WHERE owner_id = ? ORDER BY created_at, id', [ownerId]);
    return rows.map((row) => this.record(row));
  }

  get(id: string): SourceRecord | undefined {
    const row = this.db.get<Row>('SELECT * FROM calendar_sources WHERE id = ?', [id]);
    return row ? this.record(row) : undefined;
  }

  private record(row: Row): SourceRecord {
    const source = toRecord(row);
    if (source.kind === 'google' && source.secretId && source.status !== 'reconnect') {
      const { account, generation } = this.state(source.id);
      const key = typeof account === 'string' && accountKeyOf(source.ownerId, account);
      if (key && typeof generation === 'string' && generation.startsWith(`${key}:`) && /^[a-f0-9]{32}:[a-f0-9]{32}$/.test(generation)) {
        source.generation = generation;
      }
    }
    return source;
  }

  /** Compare the request snapshot with the durable connection, including inside the publishing transaction. */
  current(source: SourceRecord, live = this.get(source.id)): boolean {
    return !!live && live.id === source.id && live.kind === source.kind && live.ownerId === source.ownerId && (source.kind !== 'google' ||
      (!!source.generation && source.generation === live.generation && source.secretId === live.secretId));
  }

  /** A replacement is left alone. A hidden or unreadable generation is no proof of invalidation. */
  googleRemovalCurrent(source: SourceRecord): boolean {
    const live = this.get(source.id);
    if (!live || live.kind !== 'google' || live.ownerId !== source.ownerId) return false;
    // get() deliberately hides generations for reconnect and mismatched accounts. Check the stored value too.
    const state = this.kv.get<SourceState>(KV_NS, source.id);
    const failure = () => new WorkforceError('unavailable', 'Could not confirm removal of the Google sign-in.');
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw failure();
    if (source.generation && state.generation === source.generation) throw failure();
    if (live.secretId !== source.secretId || live.generation) return false;
    if (state.generation !== undefined) throw failure();
    if (source.generation) {
      const key = typeof state.account === 'string' && accountKeyOf(live.ownerId, state.account);
      if (!key || !source.generation.startsWith(`${key}:`) || live.status !== 'reconnect') throw failure();
    }
    return true;
  }

  invalidateGoogle(source: SourceRecord, error: string, at: number): boolean {
    return this.db.tx(() => {
      const live = this.get(source.id);
      if (live?.kind !== 'google' || live.ownerId !== source.ownerId || live.status === 'reconnect' || live.secretId !== source.secretId || live.generation !== source.generation) return false;
      this.patch(source.id, { status: 'reconnect', error, syncToken: null, lastSyncAt: null });
      this.setState(source.id, { ...this.state(source.id), generation: undefined, horizon: undefined }, at);
      if (source.generation && !this.googleRemovalCurrent(source)) throw new WorkforceError('conflict', 'Calendar connection changed.');
      return true;
    });
  }

  insert(record: SourceRecord): void {
    this.db.run(
      `INSERT INTO calendar_sources (id, owner_id, kind, label, color, visible, writable, secret_id, write_calendar_id, sync_token, status, error,
         last_sync_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.ownerId, record.kind, record.label, nul(record.color), int(record.visible), int(record.writable), nul(record.secretId),
        nul(record.writeCalendarId), nul(record.syncToken), record.status, nul(record.error), nul(record.lastSyncAt), record.createdAt],
    );
  }

  /** Writes the named fields (`null` clears an optional one). */
  patch(id: string, fields: { [K in keyof SourceRecord]?: SourceRecord[K] | null }): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(fields)) {
      const column = COLUMNS[key];
      if (!column || value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(typeof value === 'boolean' ? int(value) : (value as string | number | null));
    }
    if (sets.length) this.db.run(`UPDATE calendar_sources SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
  }

  /** The create journal's key: the Google account's canonical identity (owner + account id, hashed) – never a source row id, so a new row cannot bypass it. Undefined: the account is not known. */
  mirrorKey(source: Pick<SourceRecord, 'id' | 'ownerId'>): string | undefined {
    return accountKeyOf(source.ownerId, this.state(source.id).account);
  }

  /** Claim before POST; a surviving claim means the answer was lost: no new insert before CREATE_SETTLE_MS (google-mirror.ts). */
  beginMirrorCreate(key: string, at: number): boolean {
    return this.kv.insert(CREATE_NS, key, { at }, at);
  }

  /** When the claim of `key` was made (0: an older claim without a time); undefined: none. */
  mirrorCreateAt(key: string): number | undefined {
    const claim = this.kv.get<{ at?: number } | true>(CREATE_NS, key);
    return claim === undefined ? undefined : typeof claim === 'object' && typeof claim.at === 'number' ? claim.at : 0;
  }

  /** The claim is settled: its calendar was found (or none exists any more). */
  clearMirrorCreate(key: string): void {
    this.kv.delete(CREATE_NS, key);
  }

  /** The app calendar of the account is known: the source writes to it, the claim is settled, and the calendar is remembered for the account. */
  finishMirrorCreate(source: SourceRecord, key: string, calendarId: string, at: number): void {
    this.db.tx(() => {
      if (!this.current(source) || this.mirrorKey(source) !== key) throw new Error('Calendar connection changed during creation');
      this.patch(source.id, { writeCalendarId: calendarId });
      this.kv.delete(CREATE_NS, key);
      this.kv.set(MADE_NS, key, { id: calendarId, clientId: this.state(source.id).clientId ?? null }, at);
    });
  }

  /** The app calendar once made for the account of `key` through the OAuth client `source` uses now (a calendar of another client is out of its reach). */
  madeCalendar(source: Pick<SourceRecord, 'id'>, key: string): string | undefined {
    const made = this.kv.get<{ id?: string; clientId?: string | null }>(MADE_NS, key);
    return typeof made?.id === 'string' && (made.clientId ?? undefined) === this.state(source.id).clientId ? made.id : undefined;
  }

  /** The made calendar of `key` is gone in Google. */
  forgetMadeCalendar(key: string): void {
    this.kv.delete(MADE_NS, key);
  }

  delete(id: string): void {
    this.db.run('DELETE FROM calendar_sources WHERE id = ?', [id]);
    this.kv.delete(KV_NS, id);
  }

  state(id: string): SourceState {
    return this.kv.get<SourceState>(KV_NS, id) ?? {};
  }

  setState(id: string, state: SourceState, at: number): void {
    this.kv.set(KV_NS, id, state, at);
  }
}
