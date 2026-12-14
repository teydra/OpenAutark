// Connected calendars (B-041 track G; 29.11.2026 every kind of calendar): the calendar_sources rows (sources/repo.ts; a
// vault id instead of an ICS address, a password or a refresh token), each read by its provider (sources/provider.ts)
// into calendar_events (sources/apply.ts) for the window −7 … +60 days – ICS links read only (sources/ics.ts), Google
// (sources/google.ts; sources/google-mirror.ts writes the app's own rows into a "Workforce" calendar from the one
// writing PC), Microsoft = Outlook.com, Microsoft 365, Teams (sources/microsoft/), CalDAV = iCloud, Fastmail, Nextcloud
// … (sources/caldav/) – and 'calendar.sources' events (owner only) whenever a source, its status or its rows change.
// By default sync is event-driven (start, wake, focus, manual sync and existing reads). calendar.rangeSync opts this
// PC into sources/scheduler.ts (2 min on screen, 15 min otherwise, at once on start, focus, wake and
// after a change; one read per connection; backoff when the provider says slow down) through sources/reads.ts, which
// calls readWindow here. Two doors: the CalendarSources contract – what tools, linked PCs and services hold – never
// reads or changes a Google calendar (Google's rule: agents use Google's Calendar MCP, calendar/google-mcp.ts, and
// nothing falls back to REST); humanCalendar() (sources/human.ts) is the person's own door.
// Status: 'syncing' while a read runs (memory only), 'ok', 'error' with a user-safe sentence, 'reconnect' when a sign-in
// expired.
// Built by compose/calendar.ts with the late-bound services record. B-078: an ICS calendar can belong to a room
// (owner room:<slug>; its rows are that room's – calendar.list with who reads its busy times).
// Owns: the sources, their sync and the two doors. Never: a secret value outside the vault, an address or token in a
// log, or a provider's protocol.

import { HUMAN_ID, SYSTEM_ID, newId } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type {
  CaldavInput, CalendarAccountState, CalendarEvent, CalendarSource, CalendarSourceKind, FreeBusy, MeetingInput, MeetingKind, MeetingReply, WriterStatus,
} from '../../../shared/model/calendar.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CalendarSources } from '../../contracts/calendar.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { CalendarWriter } from '../writer.ts';
import type { HumanCalendar } from './human.ts';
import { landRead, SourceReads, type ReadRequest } from './reads.ts';
import { SourceRows } from './apply.ts';
import { checkedFetch, providerCall, requireCurrent, type Current } from './consent.ts';
import { CaldavCalendar } from './caldav/index.ts';
import { GoogleMirror } from './google-mirror.ts';
import { GoogleCalendar } from './google.ts';
import { globalFetch, type FetchFn } from './http.ts';
import { fetchIcs, icsAddress, readIcs } from './ics.ts';
import { isZone } from './ics-time.ts';
import { MicrosoftCalendar } from './microsoft/index.ts';
import type { Provider, ProviderDeps, ReadResult, SignInProvider, SyncWindow } from './provider.ts';
import { signInExpired, SourceWrites } from './writes.ts';
import type { LoopbackServerFactory } from '../../apps/oauth/loopback.ts';
import { publicSource, SourcesRepo, type SourceRecord } from './repo.ts';

export type SourcesDeps = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'settings' | 'secrets'> & Partial<Pick<RuntimeServices, 'log' | 'host' | 'calendar' | 'devices' | 'tasks' | 'numbers'>>;

export interface SourcesOptions {
  fetch?: FetchFn;
  timers?: Timers;
  loopback?: LoopbackServerFactory;
  env?: Readonly<Record<string, string | undefined>>;
}

export { humanCalendar, type HumanCalendar } from './human.ts';
export type { ReadRequest } from './reads.ts';
export type { ReadReason } from './scheduler.ts';

/** calendar.google: the contract's answer plus the state of an open consent and why the last one failed. */
export type GoogleState = CalendarAccountState;

const START_DELAY_MS = 4_000;
/** How old a source may be when an agent reads it, and how long that read waits for a slow provider. */
const READ_FRESH_MS = 2 * 60_000;
const READ_WAIT_MS = 8_000;

const AGENT_GOOGLE = "An agent changes a Google calendar only through Google's Calendar MCP, never through the person's own connection. Nothing was changed.";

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
  /** The person's door (humanCalendar above). */
  readonly human: HumanCalendar;
  private readonly reads: SourceReads;
  /** Changes of Autark's own rows the Google mirror has not seen yet. */
  private readonly unsent = new Map<string, CalendarEvent | { removed: string }>();
  private offs: Array<() => void> = [];
  private startTimer: unknown;
  private started = false;

  constructor(s: SourcesDeps, options: SourcesOptions = {}) {
    this.s = s;
    this.repo = new SourcesRepo(s.db);
    this.rows = new SourceRows(s, this.repo);
    this.fetchFn = checkedFetch(options.fetch ?? globalFetch);
    this.timers = options.timers ?? realTimers;
    this.pcWriter = new CalendarWriter(s, this.repo);
    const deps: ProviderDeps = {
      s, repo: this.repo, rows: this.rows, writer: this.pcWriter, fetch: this.fetchFn, env: options.env ?? process.env, timers: options.timers, loopback: options.loopback,
      zone: () => this.zone(), changed: () => this.changed(), connected: (id) => { this.reads.forget(id); void this.reads.one(id, 'focus', true); },
    };
    this.googleClient = new GoogleCalendar(deps);
    this.microsoftClient = new MicrosoftCalendar(deps);
    this.caldav = new CaldavCalendar(deps);
    this.providers = { ics: { read: (record, window, zone) => this.readIcsSource(record, window, zone) }, google: this.googleClient, microsoft: this.microsoftClient, caldav: this.caldav };
    this.mirror = new GoogleMirror({ s, repo: this.repo, writer: this.pcWriter, google: this.googleClient, zone: () => this.zone(), reconnect: (source) => this.needsReconnect(source) });
    this.writes = new SourceWrites({
      repo: this.repo, rows: this.rows, providers: this.providers, log: s.log, view: (record) => this.view(record), needsReconnect: (record) => this.needsReconnect(record),
      resync: (id) => { if (!this.reads.enabled) void this.reads.one(id, 'focus', true); }, // original reply refresh
    });
    this.reads = new SourceReads({
      decision: () => s.settings?.calendarRangeDecision?.(),
      repo: this.repo, writer: this.pcWriter, mirror: this.mirror, google: this.googleClient, log: s.log, timers: this.timers,
      now: () => s.clock.now(), zone: () => this.zone(), readWindow: (record, request) => this.readWindow(record, request),
      sendLocal: (current) => this.sendLocal(current), needsReconnect: (record) => this.needsReconnect(record, record.kind === 'google'), changed: () => this.changed(),
    });
    this.human = {
      view: (viewer, range, front) => this.reads.view(viewer, range, front),
      sync: async (id) => {
        const targets = id ? [this.require(id)] : this.repo.list();
        await Promise.all(targets.map((record) => this.reads.one(record.id, 'focus')));
        return this.listWithRooms(HUMAN_ID);
      },
      saved: () => this.sendLocal(),
      put: async (ownerId, input, options) => this.put(ownerId, input, options, this.requireHumanWrite(ownerId, options?.rowId)),
      remove: async (rowId, reason) => this.drop(rowId, reason, this.requireHumanWrite(HUMAN_ID, rowId)),
      reply: async (rowId, answer, comment) => this.answer(rowId, answer, comment, this.requireHumanWrite(HUMAN_ID, rowId)),
    };
  }

  /** Subscribes the triggers (power events, the local calendar's changes) and starts the schedule shortly after start. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.mirror.start();
    const host = this.s.host;
    const configure = () => this.reads.configure(this.s.settings?.calendarRangeDecision?.());
    configure();
    this.offs.push(this.s.bus.on('settings.updated', configure));
    if (host?.onPower) this.offs.push(host.onPower((event) => {
      if (event === 'resume' || event === 'unlock') this.reads.wake();
      if (event === 'online') this.reads.online();
    }));
    // An agent's to-do must not make a Google call: a change waits for the person's own save or the next scheduled read.
    if (this.s.calendar) this.offs.push(this.s.calendar.onLocalChange((change) => { if (this.mirror.writer()) this.unsent.set('removed' in change ? change.removed : change.id, change); }));
    this.startTimer = this.timers.set(() => { this.startTimer = undefined; this.reads.start(); }, START_DELAY_MS);
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    if (this.startTimer !== undefined) this.timers.clear(this.startTimer);
    this.startTimer = undefined;
    this.reads.stop();
    this.unsent.clear();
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
    const ownerId = input.room && isRoom(input.room) ? input.room : this.ownerOf(by);
    const current = ownerId === HUMAN_ID ? this.reads.capture() : undefined;
    const window = this.reads.window(ownerId);
    const text = await fetchIcs(this.fetchFn, address.url);
    const read = readIcs(text, window.from, window.to, this.zone()); // a link that returns no calendar is never stored
    const label = (input.label?.trim() || read.name || address.host).slice(0, 80);
    const now = this.s.clock.now();
    // the app's own secret (createdBy SYSTEM_ID): Settings › Secrets does not list it, the calendar's Remove deletes it
    const secret = await this.s.secrets.save({ label: `Calendar link: ${label}`, kind: 'token', value: address.url, source: address.host, createdBy: SYSTEM_ID });
    const record: SourceRecord = { id: newId('cal', now), ownerId, kind: 'ics', label, visible: true, writable: false, secretId: secret.id, status: 'ok', lastSyncAt: now, createdAt: now };
    // Adding the link itself is independent of range sync. A revoked wide read can only add legacy rows.
    const narrow = current && !current() ? this.reads.legacyWindow() : undefined;
    const rows = narrow ? readIcs(text, narrow.from, narrow.to, this.zone()).occurrences : read.occurrences;
    this.repo.insert(record);
    this.rows.replace(record, rows, { current: narrow ? undefined : current });
    this.s.log?.info('calendar link added', { sourceId: record.id, events: rows.length }); // never the address
    this.reads.arm();
    this.changed();
    return this.view(record);
  }

  /** A CalDAV account: the provider finds the server, checks the login and stores it; then it syncs once. */
  async addCaldav(input: CaldavInput, by: string): Promise<CalendarSource> {
    const record = await this.caldav.add(input, this.ownerOf(by));
    this.s.log?.info('caldav calendar added', { sourceId: record.id }); // never the address or the password
    this.changed();
    await this.reads.one(record.id, 'focus', true);
    return this.view(this.repo.get(record.id) ?? record);
  }

  update(id: string, patch: { label?: string; visible?: boolean; color?: string }, _by: string): CalendarSource {
    const record = this.require(id);
    const next: SourceRecord = { ...record, ...(patch.label ? { label: patch.label } : {}), ...(patch.visible !== undefined ? { visible: patch.visible } : {}), ...(patch.color !== undefined ? { color: patch.color } : {}) };
    this.repo.patch(id, { label: next.label, visible: next.visible, color: patch.color === undefined ? undefined : patch.color || null });
    if (next.visible !== record.visible) this.rows.announce(next, next.visible);
    this.reads.arm(); // a shown calendar is read more often than a hidden one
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
    this.reads.forget(id);
    this.changed();
  }

  /** The contract's sync (an agent's calendar.connect): every source but Google's, which syncs for the person alone. */
  async sync(id?: string): Promise<CalendarSource[]> {
    const targets = (id ? [this.require(id)] : this.repo.list()).filter((record) => record.kind !== 'google');
    await Promise.all(targets.map((record) => this.reads.one(record.id, 'focus')));
    return this.listWithRooms(HUMAN_ID);
  }

  /**
   * Before an agent reads these calendars: syncs the sources older than READ_FRESH_MS, waiting READ_WAIT_MS at most
   * (a slow one goes on by itself). Undefined: all current; else the answer may be old – `since` the oldest last good
   * read among those left behind (absent: one was never read). Google's sources are no part of it: agents read Google live.
   */
  async freshen(ownerIds: readonly string[]): Promise<{ since?: number } | undefined> {
    const limit = this.s.clock.now() - READ_FRESH_MS;
    const behind = () => [...new Set(ownerIds)].flatMap((ownerId) => this.repo.list(ownerId)).filter((record) => record.kind !== 'google' && (record.lastSyncAt === undefined || record.lastSyncAt <= limit));
    const runs = behind().filter((record) => record.status !== 'reconnect').map((record) => this.reads.one(record.id, 'background'));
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
    if (!source || source.kind === 'google' || source.status === 'reconnect' || this.reads.backingOff(sourceId)) return false;
    let cap: unknown;
    try {
      return await Promise.race([
        this.reads.one(sourceId, 'focus', true).then(() => this.repo.current(source) && this.repo.get(sourceId)?.status === 'ok', () => false),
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
  async putMeeting(ownerId: string, input: MeetingInput, options?: { rowId?: string; sourceId?: string }): Promise<CalendarEvent> {
    if (options?.rowId) this.refuseGoogle(this.sourceOf(options.rowId)?.kind);
    else {
      const target = this.writes.writer(ownerId, options?.sourceId);
      if ('source' in target) this.refuseGoogle(target.source.kind);
    }
    return this.put(ownerId, input, options);
  }
  async removeMeeting(rowId: string, reason?: string): Promise<void> {
    this.refuseGoogle(this.sourceOf(rowId)?.kind);
    return this.drop(rowId, reason);
  }
  async replyMeeting(rowId: string, answer: MeetingReply, comment?: string): Promise<CalendarEvent | undefined> {
    this.refuseGoogle(this.sourceOf(rowId)?.kind);
    return this.answer(rowId, answer, comment);
  }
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
    return { ...publicSource(record, this.reads.running(record) ? 'syncing' : record.status, writes), ...(kinds.length ? { meetingKinds: kinds } : {}) };
  }

  private require(id: string): SourceRecord {
    const record = this.repo.get(id);
    if (!record) throw new WorkforceError('not_found', 'Calendar not found.', { details: { id } });
    return record;
  }

  private sourceOf(rowId: string): SourceRecord | undefined {
    const sourceId = this.writes.row(rowId)?.sourceId;
    return sourceId ? this.repo.get(sourceId) : undefined;
  }

  private refuseGoogle(kind: CalendarSourceKind | undefined): void {
    if (kind === 'google') throw new WorkforceError('unavailable', AGENT_GOOGLE);
  }

  /** The new direct meeting methods are separate from the existing human Sync button and local edits. */
  private requireHumanWrite(ownerId: string, rowId?: string): Current {
    const current = this.reads.capture();
    if (!current) throw new WorkforceError('unavailable', 'Calendar range sync is off on this PC.');
    if (ownerId !== HUMAN_ID || (rowId !== undefined && (this.row(rowId)?.ownerId !== HUMAN_ID || this.sourceOf(rowId)?.ownerId !== HUMAN_ID))) {
      throw new WorkforceError('forbidden', 'This entry is outside your calendar.');
    }
    return current;
  }

  private async put(ownerId: string, input: MeetingInput, options?: { rowId?: string; sourceId?: string }, current?: Current): Promise<CalendarEvent> {
    const row = await this.writes.put(ownerId, input, options, current);
    requireCurrent(current);
    if (row.sourceId) this.reads.wrote(row.sourceId);
    return row;
  }

  private async drop(rowId: string, reason?: string, current?: Current): Promise<void> {
    const source = this.sourceOf(rowId);
    await this.writes.remove(rowId, reason, current);
    requireCurrent(current);
    if (source) this.reads.wrote(source.id);
  }

  private async answer(rowId: string, answer: MeetingReply, comment?: string, current?: Current): Promise<CalendarEvent | undefined> {
    const source = this.sourceOf(rowId);
    const row = await this.writes.reply(rowId, answer, comment, current);
    requireCurrent(current);
    if (source) this.reads.wrote(source.id);
    return row;
  }

  private sendLocal(current?: Current): void {
    const changes = [...this.unsent.values()];
    this.unsent.clear();
    for (const change of changes) this.mirror.changed(change, current);
  }

  /**
   * The one seam from the schedule to a provider: brings the rows of `record` for `request.window` up to date; throws
   * when it cannot (ReconnectNeeded; a throttle keeps its status, see reads.ts throttleOf).
   */
  private async readWindow(record: SourceRecord, request: ReadRequest): Promise<void> {
    const provider = this.providers[record.kind];
    if (!provider) throw new WorkforceError('unavailable', 'This kind of calendar is not known to this version of Autark.');
    // Another range never uses the cursor of the usual window.
    const read = await providerCall(request.current, () => provider.read(request.mode === 'home' ? record : { ...record, syncToken: undefined }, request.window, request.zone));
    if (request.current && !request.current()) return;
    // Check the grant inside the row transaction, even for a range without a cursor.
    const keep = () => {
      if (record.kind === 'google') this.googleClient.tokens.check(record.id, record.secretId ?? '', record.generation);
      if (request.mode !== 'home') return;
      read.keep?.();
      if (record.kind === 'google') this.repo.patch(record.id, { status: 'ok', error: null, lastSyncAt: this.s.clock.now() });
    };
    if (request.current) landRead(this.rows, record, read, request, request.mode === 'home' ? request.window : this.reads.window(), keep);
    // Original one-shot sync: no pruning or retention based on a view.
    else if ('full' in read) this.rows.replace(record, read.full, { keep });
    else this.rows.change(record, read.upserts, read.removals, { keep });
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
}
