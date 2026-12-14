// Connected calendars (B-041 track G; 29.11.2026 every kind of calendar): the calendar_sources rows (sources/repo.ts; a
// vault id instead of an ICS address, a password or a refresh token), each read by its provider (sources/provider.ts)
// into calendar_events (sources/apply.ts) for the window −7 … +60 days – ICS links read only (sources/ics.ts), Google
// (sources/google.ts; sources/google-mirror.ts writes the app's own rows into a "Workforce" calendar from the one
// writing PC), Microsoft = Outlook.com, Microsoft 365, Teams (sources/microsoft/), CalDAV = iCloud, Fastmail, Nextcloud
// … (sources/caldav/) – and 'calendar.sources' events (owner only) whenever a source, its status or its rows change.
// Sync triggers are events only: shortly after start (the one timer of this module), host.onPower resume/unlock,
// before every plan (the day service), the Sync button, the UI regaining focus (calendar.sync) and an agent's read of the
// calendar (freshen: sources older than 2 minutes, waited for 8 s at most). A source synced in the last 30 s is not read
// again; one sync per source runs at a time, later callers share it. Status: 'syncing' while
// it runs (memory only), 'ok', 'error' with a user-safe sentence, 'reconnect' when a sign-in expired. The AI's writes
// (calendar.meeting: an entry, a change, a cancellation, an answer, others' free/busy) are routed by sources/writes.ts.
// Built by compose/calendar.ts with the late-bound services record. B-078: an ICS calendar can belong to a room
// (owner room:<slug>; its rows are that room's – calendar.list with who reads its busy times).
// Owns: the sources and their sync. Never: a secret value outside the vault, an address or token in a log, a
// periodic timer, or a provider's protocol.

import { HUMAN_ID, SYSTEM_ID, newId } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type {
  CaldavInput, CalendarAccountState, CalendarEvent, CalendarSource, CalendarSourceKind, FreeBusy, MeetingInput, MeetingKind, MeetingReply, WriterStatus,
} from '../../../shared/model/calendar.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CalendarSources } from '../../contracts/calendar.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { CalendarWriter, CONNECT_ONCE } from '../writer.ts';
import { SourceRows } from './apply.ts';
import { CaldavCalendar } from './caldav/index.ts';
import { GoogleMirror } from './google-mirror.ts';
import { GoogleCalendar } from './google.ts';
import { globalFetch, HttpFailure, type FetchFn } from './http.ts';
import { fetchIcs, icsAddress, readIcs } from './ics.ts';
import { isZone } from './ics-time.ts';
import { MicrosoftCalendar } from './microsoft/index.ts';
import { ReconnectNeeded } from './oauth-account.ts';
import type { Provider, ProviderDeps, ReadResult, SignInProvider, SyncWindow } from './provider.ts';
import { failureText, signInExpired, SourceWrites } from './writes.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
import type { LoopbackServerFactory } from '../../apps/oauth/loopback.ts';
import { publicSource, SourcesRepo, type SourceRecord } from './repo.ts';

export type SourcesDeps = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'settings' | 'secrets'> & Partial<Pick<RuntimeServices, 'log' | 'host' | 'calendar' | 'devices' | 'tasks' | 'numbers'>>;

export interface SourcesOptions {
  fetch?: FetchFn;
  timers?: Timers;
  loopback?: LoopbackServerFactory;
  env?: Readonly<Record<string, string | undefined>>;
}

/** calendar.google: the contract's answer plus the state of an open consent and why the last one failed. */
export type GoogleState = CalendarAccountState;

const BEFORE_DAYS = 7;
const AFTER_DAYS = 60;
const START_DELAY_MS = 4_000;
const FRESH_MS = 30_000;
/** How old a source may be when an agent reads it, and how long that read waits for a slow provider. */
const READ_FRESH_MS = 2 * 60_000;
const READ_WAIT_MS = 8_000;

/** A room's calendar owner (members.ts roomId). */
const isRoom = (ownerId: string): boolean => /^room:[a-z0-9-]{1,60}$/.test(ownerId);

export class CalendarSourcesImpl implements CalendarSources {
  readonly s: SourcesDeps;
  readonly repo: SourcesRepo;
  readonly rows: SourceRows;
  readonly googleClient: GoogleCalendar;
  readonly microsoftClient: MicrosoftCalendar;
  readonly caldav: CaldavCalendar;
  readonly mirror: GoogleMirror;
  readonly writes: SourceWrites;
  /** The one rule for which PC changes a Google account (calendar/writer.ts); the Google client and the mirror ask it before every change. */
  readonly pcWriter: CalendarWriter;
  private readonly providers: Readonly<Record<CalendarSourceKind, Provider>>;
  private readonly fetchFn: FetchFn;
  private readonly timers: Timers;
  private readonly syncing = new Map<string, Promise<void>>();
  private offs: Array<() => void> = [];
  private startTimer: unknown;
  private started = false;

  constructor(s: SourcesDeps, options: SourcesOptions = {}) {
    this.s = s;
    this.repo = new SourcesRepo(s.db);
    this.rows = new SourceRows(s, this.repo);
    this.fetchFn = options.fetch ?? globalFetch;
    this.timers = options.timers ?? realTimers;
    this.pcWriter = new CalendarWriter(s, this.repo);
    const deps: ProviderDeps = {
      s, repo: this.repo, rows: this.rows, writer: this.pcWriter, fetch: this.fetchFn, env: options.env ?? process.env, timers: options.timers, loopback: options.loopback,
      zone: () => this.zone(), changed: () => this.changed(), connected: (id) => { void this.syncOne(id, 'connect', true); },
    };
    this.googleClient = new GoogleCalendar(deps);
    this.microsoftClient = new MicrosoftCalendar(deps);
    this.caldav = new CaldavCalendar(deps);
    this.providers = { ics: { read: (record, window, zone) => this.readIcsSource(record, window, zone) }, google: this.googleClient, microsoft: this.microsoftClient, caldav: this.caldav };
    this.mirror = new GoogleMirror({ s, repo: this.repo, writer: this.pcWriter, google: this.googleClient, zone: () => this.zone(), reconnect: (source) => this.needsReconnect(source) });
    this.writes = new SourceWrites({
      repo: this.repo, rows: this.rows, providers: this.providers, log: s.log, view: (record) => this.view(record), needsReconnect: (record) => this.needsReconnect(record),
      resync: (id) => { void this.syncOne(id, 'reply', true).catch(() => undefined); },
    });
  }

  /** Subscribes the triggers: power events, the local calendar's changes (the Google mirror) and one sync shortly after start. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.mirror.start();
    const host = this.s.host;
    if (host?.onPower) this.offs.push(host.onPower((event) => { if (event === 'resume' || event === 'unlock') void this.sync(undefined, 'resume').catch(() => undefined); }));
    if (this.s.calendar) this.offs.push(this.s.calendar.onLocalChange((change) => this.mirror.changed(change)));
    this.startTimer = this.timers.set(() => { this.startTimer = undefined; void this.sync(undefined, 'start').catch(() => undefined); }, START_DELAY_MS);
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    if (this.startTimer !== undefined) this.timers.clear(this.startTimer);
    this.startTimer = undefined;
    this.googleClient.stop();
    this.microsoftClient.stop();
    this.mirror.stop();
    this.started = false;
  }

  list(ownerId: string): CalendarSource[] {
    return this.repo.list(ownerId).map((record) => this.view(record));
  }

  /** What Settings › Calendar shows the owner: their calendars, then the rooms' (owner room:…), each with Remove. */
  listWithRooms(ownerId: string): CalendarSource[] {
    return [...this.list(ownerId), ...this.repo.list().filter((record) => isRoom(record.ownerId)).map((record) => this.view(record))];
  }

  /** `room` (B-078, a room:… id from members.ts roomId): the calendar belongs to that room, not to `by`. */
  async addIcs(input: { url: string; label?: string; room?: string }, by: string): Promise<CalendarSource> {
    const address = icsAddress(input.url);
    if (!address) throw new WorkforceError('bad_request', 'This is not a calendar link (https://… or webcal://…).');
    const window = this.window();
    const read = readIcs(await fetchIcs(this.fetchFn, address.url), window.from, window.to, this.zone()); // a link that returns no calendar is never stored
    const label = (input.label?.trim() || read.name || address.host).slice(0, 80);
    const now = this.s.clock.now();
    // the app's own secret (createdBy SYSTEM_ID): Settings › Secrets does not list it, the calendar's Remove deletes it
    const secret = await this.s.secrets.save({ label: `Calendar link: ${label}`, kind: 'token', value: address.url, source: address.host, createdBy: SYSTEM_ID });
    const ownerId = input.room && isRoom(input.room) ? input.room : this.ownerOf(by);
    const record: SourceRecord = { id: newId('cal', now), ownerId, kind: 'ics', label, visible: true, writable: false, secretId: secret.id, status: 'ok', lastSyncAt: now, createdAt: now };
    this.repo.insert(record);
    this.rows.replace(record, read.occurrences);
    this.s.log?.info('calendar link added', { sourceId: record.id, events: read.occurrences.length }); // never the address
    this.changed();
    return this.view(record);
  }

  /** A CalDAV account: the provider finds the server, checks the login and stores it; then it syncs once. */
  async addCaldav(input: CaldavInput, by: string): Promise<CalendarSource> {
    const record = await this.caldav.add(input, this.ownerOf(by));
    this.s.log?.info('caldav calendar added', { sourceId: record.id }); // never the address or the password
    this.changed();
    await this.syncOne(record.id, 'connect', true);
    return this.view(this.repo.get(record.id) ?? record);
  }

  update(id: string, patch: { label?: string; visible?: boolean; color?: string }, _by: string): CalendarSource {
    const record = this.require(id);
    const next: SourceRecord = { ...record, ...(patch.label ? { label: patch.label } : {}), ...(patch.visible !== undefined ? { visible: patch.visible } : {}), ...(patch.color !== undefined ? { color: patch.color } : {}) };
    this.repo.patch(id, { label: next.label, visible: next.visible, color: patch.color === undefined ? undefined : patch.color || null });
    if (next.visible !== record.visible) this.rows.announce(next, next.visible);
    this.changed();
    return this.view(this.repo.get(id) ?? next);
  }

  async remove(id: string, _by: string): Promise<void> {
    const record = this.require(id);
    await this.providers[record.kind]?.disconnect?.(record);
    if (record.kind === 'google') {
      if (!this.repo.googleRemovalCurrent(record)) return;
      this.rows.clear(record, (afterCommit) => {
        this.pcWriter.withdraw(record, afterCommit); // the tombstone needs the account before the delete
        if (!this.repo.googleRemovalCurrent(record)) throw new WorkforceError('conflict', 'Calendar connection changed.');
        this.repo.delete(id);
      });
    } else this.rows.clear(record);
    if (record.secretId) { try { this.s.secrets.remove(record.secretId); } catch (error) { this.s.log?.warn('calendar source secret not removed', { sourceId: id, error: String(error).slice(0, 120) }); } }
    if (record.kind !== 'google') this.repo.delete(id);
    this.changed();
  }

  async sync(id?: string, reason = 'button'): Promise<CalendarSource[]> {
    const targets = id ? [this.require(id)] : this.repo.list();
    await Promise.all(targets.map((record) => this.syncOne(record.id, reason)));
    return this.listWithRooms(HUMAN_ID);
  }

  /**
   * Before an agent reads these calendars: syncs the sources older than READ_FRESH_MS, waiting READ_WAIT_MS at most
   * (a slow one goes on by itself). Undefined: all current; else the answer may be old – `since` the oldest last good
   * read among those left behind (absent: one was never read).
   */
  async freshen(ownerIds: readonly string[]): Promise<{ since?: number } | undefined> {
    const limit = this.s.clock.now() - READ_FRESH_MS;
    const behind = () => [...new Set(ownerIds)].flatMap((ownerId) => this.repo.list(ownerId)).filter((record) =>
      record.lastSyncAt === undefined || record.lastSyncAt <= limit || (record.kind === 'google' && !record.generation));
    const runs = behind().filter((record) => record.status !== 'reconnect').map((record) => this.syncOne(record.id, 'read').catch(() => undefined));
    if (runs.length) {
      let cap: unknown;
      await Promise.race([Promise.all(runs), new Promise<void>((done) => { cap = this.timers.set(done, READ_WAIT_MS); })]);
      this.timers.clear(cap);
    }
    const left = behind();
    if (!left.length) return undefined;
    const times = left.flatMap((record) => (record.lastSyncAt === undefined ? [] : [record.lastSyncAt]));
    return times.length === left.length ? { since: Math.min(...times) } : {};
  }

  async refreshForWrite(sourceId: string): Promise<boolean> {
    const source = this.repo.get(sourceId);
    if (!source || source.status === 'reconnect') return false;
    let cap: unknown;
    try {
      return await Promise.race([
        this.syncOne(sourceId, 'write preflight', true).then(() => this.repo.current(source) && this.repo.get(sourceId)?.status === 'ok', () => false),
        new Promise<boolean>((done) => { cap = this.timers.set(() => done(false), READ_WAIT_MS); }),
      ]);
    } finally { this.timers.clear(cap); }
  }

  /** Which PC writes to the Google account of `sourceId`, whether this one may, and why not (calendar/writer.ts). */
  writerStatus(sourceId: string): WriterStatus { return this.pcWriter.status(this.require(sourceId)); }

  /** The person or an agent chooses the PC that writes (default: this one) – every PC of the person must be on to confirm it; `cutOff`: a PC that wrote before and is not linked any more is cut off. */
  chooseWriter(sourceId: string, pc?: string, cutOff?: boolean): WriterStatus {
    const status = this.pcWriter.choose(this.require(sourceId), pc, cutOff === true);
    this.changed();
    return status;
  }

  google(): CalendarAccountState { return this.account('google', this.googleClient); }
  connectGoogle(clientId?: string): Promise<{ authUrl: string }> { return this.googleClient.connect(HUMAN_ID, clientId); }
  microsoft(): CalendarAccountState { return this.account('microsoft', this.microsoftClient); }
  connectMicrosoft(clientId?: string): Promise<{ authUrl: string }> { return this.microsoftClient.connect(HUMAN_ID, clientId); }

  // ------------------------------------------------------------- the AI's writes (sources/writes.ts)

  row(rowId: string): CalendarEvent | undefined { return this.writes.row(rowId); }
  writer(ownerId: string, sourceId?: string): { source: CalendarSource } | { reason: string } { return this.writes.writer(ownerId, sourceId); }
  /** Why the AI's entries cannot go into this calendar now (undefined: they can). */
  whyNot(sourceId: string): string | undefined { const record = this.repo.get(sourceId); return record ? this.writes.whyNot(record) : 'This calendar is no longer connected.'; }
  putMeeting(ownerId: string, input: MeetingInput, options?: { rowId?: string; sourceId?: string }): Promise<CalendarEvent> { return this.writes.put(ownerId, input, options); }
  removeMeeting(rowId: string, reason?: string): Promise<void> { return this.writes.remove(rowId, reason); }
  replyMeeting(rowId: string, answer: MeetingReply, comment?: string): Promise<CalendarEvent | undefined> { return this.writes.reply(rowId, answer, comment); }
  freeBusy(ownerId: string, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]> { return this.writes.freeBusy(ownerId, addresses, from, to); }

  // ------------------------------------------------------------- internals

  private account(kind: 'google' | 'microsoft', client: SignInProvider): CalendarAccountState {
    const source = this.repo.list(HUMAN_ID).find((record) => record.kind === kind);
    return {
      configured: Boolean(client.clientId()), connected: Boolean(source), ...(source ? { sourceId: source.id } : {}),
      ...(client.waiting ? { waiting: true } : {}), ...(client.lastError ? { error: client.lastError } : {}),
    };
  }

  /** writable: the AI's entries can go there now (Google also: this PC mirrors the to-do blocks). */
  private view(record: SourceRecord): CalendarSource {
    const writes = !this.writes.whyNot(record) || (record.kind === 'google' && this.mirror.writes(record));
    const kinds: MeetingKind[] = record.kind === 'google' ? ['meet'] : record.kind === 'microsoft' && this.repo.state(record.id).meetingProvider ? ['teams'] : [];
    return { ...publicSource(record, this.syncing.has(record.generation ?? record.id) ? 'syncing' : record.status, writes), ...(kinds.length ? { meetingKinds: kinds } : {}) };
  }

  private require(id: string): SourceRecord {
    const record = this.repo.get(id);
    if (!record) throw new WorkforceError('not_found', 'Calendar not found.', { details: { id } });
    return record;
  }

  /** One sync of a source; a running one is shared, one done in the last 30 s is not repeated (unless `force`). */
  private syncOne(id: string, reason: string, force = false): Promise<void> {
    const record = this.repo.get(id);
    if (!record) return Promise.resolve();
    if (record.kind === 'google' && !record.generation) {
      if (this.repo.invalidateGoogle(record, CONNECT_ONCE, this.s.clock.now())) this.changed();
      return Promise.resolve();
    }
    const key = record.generation ?? id;
    const running = this.syncing.get(key);
    if (running) return running;
    if (!force && record.status === 'ok' && record.lastSyncAt !== undefined && this.s.clock.now() - record.lastSyncAt < FRESH_MS) return Promise.resolve();
    const run = this.run(record, reason).finally(() => {
      this.syncing.delete(key);
      if (record.kind !== 'google' || this.repo.current(record)) this.changed();
    });
    this.syncing.set(key, run);
    this.changed();
    return run;
  }

  private async run(record: SourceRecord, reason: string): Promise<void> {
    const window = this.window();
    try {
      const provider = this.providers[record.kind];
      if (!provider) throw new WorkforceError('unavailable', 'This kind of calendar is not known to this version of Autark.');
      this.apply(record, await provider.read(record, window, this.zone()));
      if (record.kind === 'google') {
        if (!this.repo.current(record)) return;
        this.pcWriter.settle(record);
        await this.mirror.reconcile(record, this.googleClient.api(record), window);
        return;
      }
      this.repo.patch(record.id, { status: 'ok', error: null, lastSyncAt: this.s.clock.now() });
    } catch (error) {
      if (error instanceof ReconnectNeeded) { this.needsReconnect(record, record.kind === 'google'); return; }
      this.s.db.tx(() => {
        if (this.repo.current(record)) this.repo.patch(record.id, { status: 'error', error: failureText(error, record.kind, 'read') });
      });
      this.s.log?.warn('calendar source did not sync', { sourceId: record.id, kind: record.kind, reason, code: error instanceof WorkforceError ? error.code : error instanceof HttpFailure ? error.status : 'error', ...(error instanceof HttpFailure && error.code ? { why: error.code } : {}) });
    }
  }

  /** Google publishes the cursor, horizon and freshness in the row transaction, before any listeners run. */
  private apply(record: SourceRecord, read: ReadResult): void {
    const publish = record.kind === 'google' ? () => {
      // The vault slot can disappear while a previously authorized read is in flight.
      this.googleClient.tokens.check(record.id, record.secretId ?? '', record.generation);
      read.keep?.();
      this.repo.patch(record.id, { status: 'ok', error: null, lastSyncAt: this.s.clock.now() });
    } : undefined;
    if ('full' in read) this.rows.replace(record, read.full, publish); else this.rows.change(record, read.upserts, read.removals, publish);
    if (!publish) read.keep?.();
  }

  private async readIcsSource(record: SourceRecord, window: SyncWindow, zone: string): Promise<ReadResult> {
    if (!record.secretId) throw new WorkforceError('not_found', 'The calendar link is no longer stored. Remove the calendar and add it again.');
    let url: string;
    try { url = await this.s.secrets.use(record.secretId, SYSTEM_ID); } catch { throw new WorkforceError('not_found', 'The calendar link is no longer stored. Remove the calendar and add it again.'); }
    return { full: readIcs(await fetchIcs(this.fetchFn, url), window.from, window.to, zone).occurrences };
  }

  private needsReconnect(record: SourceRecord, announce = true): void {
    if (record.kind === 'google') {
      if (!this.googleClient.invalidate(record)) return;
    } else this.repo.patch(record.id, { status: 'reconnect', error: signInExpired(record.kind) });
    if (announce) this.changed();
  }

  private changed(): void {
    this.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  }

  /** Whose calendar `by` connects: a person's own, else the owner's (devices and the owner act as 'human'). */
  private ownerOf(by: string): string {
    return isPersonId(by) ? by : HUMAN_ID;
  }

  /** The profile zone all day math uses. */
  private zone(): string {
    let zone: string | undefined;
    try { zone = this.s.settings.get().profile.timezone; } catch { /* no settings */ }
    return zone && isZone(zone) ? zone : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  }

  /** −7 … +60 days around today, from local midnight to local midnight (stable within a day). */
  private window(): SyncWindow {
    const zone = this.zone();
    const today = wallOf(this.s.clock.now(), zone).date;
    return { from: wallTime(addDays(today, -BEFORE_DAYS), 0, zone), to: wallTime(addDays(today, AFTER_DAYS + 1), 0, zone) };
  }
}
