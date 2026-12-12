// Connected calendars in the database (B-041 track G; migration 068 calendar_sources): the source rows – a vault id
// (`secret_id`: the ICS address, the app password or a refresh token, never the value), the Google calendar written to
// (`write_calendar_id`, the own "Workforce" calendar), status, last error (a user-safe sentence) and the last good sync. A
// source's mirrored calendar_events rows are read and written with calendar/repo.ts (track A1: bySource, byCalendar,
// byExternal) through sources/apply.ts. What the account's reads know lives beside them (migration 141, a local cache,
// never synced): its calendars (calendar_collections), one read state per calendar with its cursor (calendar_streams) and
// CalDAV's raw objects (calendar_objects). State that has no column (the client id used at connect) lives in kv namespace
// 'calendar-sources'.
// Owns: SQL for calendar_sources, calendar_collections, calendar_streams, calendar_objects. Never: a secret value, emits
// events, or decides a sync.

import { bool, int, type Db } from '../../db/database.ts';
import { nul, opt } from '../../store/rows.ts';
import { KvRepo } from '../../store/kv.ts';
import type { CalendarAccess, CalendarSource, CalendarSourceKind, SourceCalendar } from '../../../shared/model/calendar.ts';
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
  writeCalendarId?: string;
  status: StoredStatus;
  error?: string;
  lastSyncAt?: number;
  createdAt: number;
  /** The account's calendars as last listed (with the ones gone since). */
  calendars?: SourceCalendar[];
}

/** A calendar's read state: what query covered which window, and the cursor that continues it. */
export interface StreamState { query: string; covers: { from: number; to: number }; cursor?: string }

/** A CalDAV object as the server holds it. */
export interface DavObject { etag: string; ics: string }

/** kv state of one source (no column for it in 068). */
export interface SourceState {
  /** Google: the OAuth client the refresh token belongs to. */
  clientId?: string;
  /** Google, Microsoft: the scopes the person granted (one may be left out on the consent page). */
  scopes?: string[];
  /** Google: the account's stable id (`sub`, from the consent's ID token); cleared at every connect, so it is the account whose token this source holds. None: not known – the source only reads. */
  account?: string;
  /** Microsoft, CalDAV: the account's own address – who the person is in an entry's organizer and attendees. */
  address?: string;
  /** Microsoft: the online meeting kind the account makes ('teamsForBusiness', 'teamsForConsumer' …); none: no link. */
  meetingProvider?: string;
  /** CalDAV: the server's base address, the login name, the calendar collections as discovered and the one written to. */
  server?: string;
  user?: string;
  home?: string;
  calendars?: string[];
  writeHref?: string;
}

const KV_NS = 'calendar-sources';
// Local crash journal, not a distributed lock across PCs.
const CREATE_NS = 'calendar-google-mirror-create';
/** How long a calendar that left the account's list is still named (as gone). */
const GONE_KEPT_MS = 30 * 86_400_000;

function toRecord(row: Row): SourceRecord {
  const record: SourceRecord = {
    id: String(row.id), ownerId: String(row.owner_id), kind: String(row.kind) as CalendarSourceKind, label: String(row.label), visible: bool(row.visible),
    writable: bool(row.writable), status: (['ok', 'error', 'reconnect'].includes(String(row.status)) ? String(row.status) : 'ok') as StoredStatus,
    createdAt: Number(row.created_at),
  };
  const optional = { color: opt<string>(row.color), secretId: opt<string>(row.secret_id), writeCalendarId: opt<string>(row.write_calendar_id), error: opt<string>(row.error) };
  for (const [key, value] of Object.entries(optional)) if (value !== undefined) (record as unknown as Record<string, unknown>)[key] = value;
  if (row.last_sync_at !== null && row.last_sync_at !== undefined) record.lastSyncAt = Number(row.last_sync_at);
  return record;
}

function toCalendar(row: Row): SourceCalendar {
  const calendar: SourceCalendar = { id: String(row.calendar_id), name: String(row.name), access: String(row.access) as CalendarAccess, writable: bool(row.writable) };
  const color = opt<string>(row.color);
  if (color) calendar.color = color;
  if (bool(row.is_primary)) calendar.primary = true;
  if (bool(row.hidden)) calendar.hidden = true;
  if (row.gone_at !== null && row.gone_at !== undefined) calendar.gone = true;
  return calendar;
}

/** The public shape (no vault id, no write calendar id). */
export function publicSource(record: SourceRecord, status: CalendarSource['status'] = record.status, writable = record.writable): CalendarSource {
  const source: CalendarSource = { id: record.id, ownerId: record.ownerId, kind: record.kind, label: record.label, visible: record.visible, writable, status };
  if (record.color) source.color = record.color;
  if (record.error && status !== 'ok' && status !== 'syncing') source.error = record.error;
  if (record.lastSyncAt !== undefined) source.lastSyncAt = record.lastSyncAt;
  if (record.calendars?.length) source.calendars = record.calendars;
  return source;
}

const COLUMNS: Readonly<Record<string, string>> = {
  label: 'label', color: 'color', visible: 'visible', writable: 'writable', secretId: 'secret_id', writeCalendarId: 'write_calendar_id',
  status: 'status', error: 'error', lastSyncAt: 'last_sync_at',
};

export class SourcesRepo {
  readonly db: Db;
  private readonly kv: KvRepo;
  constructor(db: Db) { this.db = db; this.kv = new KvRepo(db); }

  list(ownerId?: string): SourceRecord[] {
    const rows = ownerId === undefined
      ? this.db.all<Row>('SELECT * FROM calendar_sources ORDER BY created_at, id')
      : this.db.all<Row>('SELECT * FROM calendar_sources WHERE owner_id = ? ORDER BY created_at, id', [ownerId]);
    return rows.map((row) => this.withCalendars(toRecord(row)));
  }

  get(id: string): SourceRecord | undefined {
    const row = this.db.get<Row>('SELECT * FROM calendar_sources WHERE id = ?', [id]);
    return row ? this.withCalendars(toRecord(row)) : undefined;
  }

  private withCalendars(record: SourceRecord): SourceRecord {
    const calendars = this.calendars(record.id);
    return calendars.length ? { ...record, calendars } : record;
  }

  insert(record: SourceRecord): void {
    this.db.run(
      `INSERT INTO calendar_sources (id, owner_id, kind, label, color, visible, writable, secret_id, write_calendar_id, status, error,
         last_sync_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [record.id, record.ownerId, record.kind, record.label, nul(record.color), int(record.visible), int(record.writable), nul(record.secretId),
        nul(record.writeCalendarId), record.status, nul(record.error), nul(record.lastSyncAt), record.createdAt],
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

  // ------------------------------------------------------------- the account's calendars and what was read of them

  /** The account's calendars, the main one first. */
  calendars(sourceId: string): SourceCalendar[] {
    return this.db.all<Row>('SELECT * FROM calendar_collections WHERE source_id = ? ORDER BY is_primary DESC, name, calendar_id', [sourceId]).map(toCalendar);
  }

  calendar(sourceId: string, calendarId: string): SourceCalendar | undefined {
    const row = this.db.get<Row>('SELECT * FROM calendar_collections WHERE source_id = ? AND calendar_id = ?', [sourceId, calendarId]);
    return row ? toCalendar(row) : undefined;
  }

  /** The calendars whose entries the views leave out. */
  hiddenCalendars(sourceId: string): Set<string> {
    return new Set(this.db.all<{ calendar_id: string }>('SELECT calendar_id FROM calendar_collections WHERE source_id = ? AND hidden = 1', [sourceId]).map((row) => row.calendar_id));
  }

  /** The list as the account gives it now: one no longer listed stays as 'gone' for a while, without cursor and objects. */
  saveCalendars(sourceId: string, calendars: readonly SourceCalendar[], at: number): void {
    const listed = new Set(calendars.map((calendar) => calendar.id));
    for (const calendar of calendars) {
      this.db.run(
        `INSERT INTO calendar_collections (source_id, calendar_id, name, color, access, writable, is_primary, hidden, gone_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(source_id, calendar_id) DO UPDATE SET name = excluded.name, color = excluded.color, access = excluded.access, writable = excluded.writable,
           is_primary = excluded.is_primary, hidden = excluded.hidden, gone_at = NULL`,
        [sourceId, calendar.id, calendar.name, nul(calendar.color), calendar.access, int(calendar.writable), int(calendar.primary === true), int(calendar.hidden === true)],
      );
    }
    for (const known of this.calendars(sourceId)) {
      if (listed.has(known.id)) continue;
      this.db.run('UPDATE calendar_collections SET gone_at = COALESCE(gone_at, ?), writable = 0 WHERE source_id = ? AND calendar_id = ?', [at, sourceId, known.id]);
      this.clearStream(sourceId, known.id);
      this.db.run('DELETE FROM calendar_objects WHERE source_id = ? AND calendar_id = ?', [sourceId, known.id]);
    }
    this.db.run('DELETE FROM calendar_collections WHERE source_id = ? AND gone_at < ?', [sourceId, at - GONE_KEPT_MS]);
  }

  stream(sourceId: string, calendarId: string): StreamState | undefined {
    const row = this.db.get<Row>('SELECT * FROM calendar_streams WHERE source_id = ? AND calendar_id = ?', [sourceId, calendarId]);
    if (!row) return undefined;
    const cursor = opt<string>(row.cursor);
    return { query: String(row.query), covers: { from: Number(row.window_from), to: Number(row.window_to) }, ...(cursor ? { cursor } : {}) };
  }

  saveStream(sourceId: string, calendarId: string, state: StreamState, at: number): void {
    this.db.run(
      `INSERT INTO calendar_streams (source_id, calendar_id, query, window_from, window_to, cursor, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id, calendar_id) DO UPDATE SET query = excluded.query, window_from = excluded.window_from, window_to = excluded.window_to,
         cursor = excluded.cursor, read_at = excluded.read_at`,
      [sourceId, calendarId, state.query, state.covers.from, state.covers.to, nul(state.cursor), at],
    );
  }

  /** Read this calendar whole next time. */
  clearStream(sourceId: string, calendarId: string): void {
    this.db.run('DELETE FROM calendar_streams WHERE source_id = ? AND calendar_id = ?', [sourceId, calendarId]);
  }

  /** Forgets everything the source's reads know (another account signed in, or the source goes). */
  forgetReads(sourceId: string): void {
    for (const table of ['calendar_collections', 'calendar_streams', 'calendar_objects']) this.db.run(`DELETE FROM ${table} WHERE source_id = ?`, [sourceId]);
  }

  objects(sourceId: string, calendarId: string): Map<string, DavObject> {
    const rows = this.db.all<{ href: string; etag: string; ics: string }>('SELECT href, etag, ics FROM calendar_objects WHERE source_id = ? AND calendar_id = ?', [sourceId, calendarId]);
    return new Map(rows.map((row) => [row.href, { etag: row.etag, ics: row.ics }]));
  }

  saveObject(sourceId: string, calendarId: string, href: string, object: DavObject): void {
    this.db.run(
      `INSERT INTO calendar_objects (source_id, calendar_id, href, etag, ics) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(source_id, calendar_id, href) DO UPDATE SET etag = excluded.etag, ics = excluded.ics`,
      [sourceId, calendarId, href, object.etag, object.ics],
    );
  }

  deleteObject(sourceId: string, calendarId: string, href: string): void {
    this.db.run('DELETE FROM calendar_objects WHERE source_id = ? AND calendar_id = ? AND href = ?', [sourceId, calendarId, href]);
  }

  // ------------------------------------------------------------- the Google mirror's calendar

  /** The create journal's key: the Google account's canonical identity (owner + account id, hashed) – never a source row id, so a new row cannot bypass it. Undefined: the account is not known. */
  mirrorKey(source: Pick<SourceRecord, 'id' | 'ownerId'>): string | undefined {
    return accountKeyOf(source.ownerId, this.state(source.id).account);
  }

  /** Claim before POST; a surviving claim means its outcome must be checked (listed), never retried blindly. */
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

  finishMirrorCreate(sourceId: string, key: string, calendarId: string): void {
    this.db.tx(() => {
      if (!this.get(sourceId)) throw new Error('Calendar source was removed during creation');
      this.patch(sourceId, { writeCalendarId: calendarId });
      this.kv.delete(CREATE_NS, key);
    });
  }

  delete(id: string): void {
    this.forgetReads(id);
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
