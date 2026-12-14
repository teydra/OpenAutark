// What is read and when it lands (rebuild C step 2, slice 2): the schedule (sources/scheduler.ts) with what each view
// shows, one read of one connection – the usual window around today and the other ranges on screen, each through the
// service's readWindow –, the rows of such a read, and the status it leaves. The usual window carries the provider's
// sync cursor; another range is read without it and never takes rows of the usual window.
// Owns: the ranges on screen and which of them each source has read (memory only). Never: a provider's protocol.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
import type { Timers } from '../../flow/timers.ts';
import { CONNECT_ONCE, type CalendarWriter } from '../writer.ts';
import type { SourceRows } from './apply.ts';
import { providerCall, type Current } from './consent.ts';
import type { GoogleMirror } from './google-mirror.ts';
import type { GoogleCalendar } from './google.ts';
import { HttpFailure } from './http.ts';
import { ReconnectNeeded } from './oauth-account.ts';
import type { ReadResult, SyncWindow } from './provider.ts';
import type { SourceRecord, SourcesRepo } from './repo.ts';
import { RangeScheduler, type Polled, type ReadReason, type Throttled } from './scheduler.ts';
import { failureText } from './writes.ts';

/** What readWindow reads: the usual window ('home', the one a sync cursor belongs to) or another range on screen. */
export interface ReadRequest {
  window: SyncWindow;
  zone: string;
  mode: 'home' | 'range';
  /** The other ranges on screen now: a home read does not prune the rows in them. */
  held: readonly SyncWindow[];
  reason: ReadReason;
  /** Present only for scheduled reads. A late response belongs to the schedule that requested it. */
  current?: () => boolean;
}

/** The window every read keeps current, around today; other dates are read when the person goes there. */
const RANGE_BEFORE = 30;
const RANGE_AFTER = 365;
/** The original sync window, also the only window the Google mirror writes. */
const BEFORE = 7;
const AFTER = 60;
/** How far past the usual window a full Google read keeps rows (google.ts). */
const BEYOND_MS = 7 * 86_400_000;
/** A source read well this recently is not read again for a mere "sync now". */
const FRESH_MS = 30_000;
const SLOW_DOWN = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded']);

/** The provider asked to slow down (and for how long, when it said). */
function throttleOf(error: unknown): Throttled | undefined {
  const slow = error instanceof HttpFailure ? error.status === 429 || error.status === 503 || (error.status === 403 && SLOW_DOWN.has(error.code ?? ''))
    : error instanceof WorkforceError && error.code === 'rate_limited';
  if (!slow) return undefined;
  const { retryAfterMs } = error as { retryAfterMs?: number };
  return retryAfterMs ? { retryAfterMs } : {};
}

const overlaps = (item: { startAt: number; endAt: number }, window: SyncWindow): boolean => item.startAt < window.to && Math.max(item.endAt, item.startAt + 1) > window.from;
const rangeKey = (window: SyncWindow): string => `${window.from}-${window.to}`;

/**
 * A read's rows land. Home: rows outside the window go, unless a view shows their range; then the provider keeps what it
 * keeps of the read (its next sync token). Range: only rows outside the usual window `home` can go, and no token moves.
 */
export function landRead(rows: SourceRows, record: SourceRecord, read: ReadResult, request: ReadRequest, home: SyncWindow, keep: () => void): void {
  const stored = rows.calendar.bySource(record.id);
  const publish = { current: request.current, keep };
  if (request.mode === 'range') {
    const items = ('full' in read ? read.full : read.upserts).filter((item) => overlaps(item, request.window));
    const wanted = new Set(items.map((item) => item.externalId));
    const gone = 'full' in read ? stored.filter((row) => row.externalId && !wanted.has(row.externalId) && overlaps(row, request.window) && !overlaps(row, home)).map((row) => row.externalId!) : [];
    rows.change(record, items, gone, publish);
    return;
  }
  const kept = new Set(stored.filter((row) => !overlaps(row, home) && request.held.some((window) => overlaps(row, window))).map((row) => row.id));
  if ('full' in read) {
    if (!kept.size) rows.replace(record, read.full, publish);
    else {
      const wanted = new Set(read.full.map((item) => item.externalId));
      rows.change(record, read.full, stored.filter((row) => row.externalId && !wanted.has(row.externalId) && !kept.has(row.id)).map((row) => row.externalId!), publish);
    }
  } else {
    // "No longer in the window" does not take a row a view shows; what was deleted there goes with that range's read.
    const removals = read.removals.filter((externalId) => {
      const hit = rows.calendar.bySeries(record.id, externalId);
      return !hit.length || hit.some((row) => !kept.has(row.id));
    });
    const past = stored.filter((row) => row.externalId && row.startAt >= home.to + BEYOND_MS && !kept.has(row.id)).map((row) => row.externalId!);
    rows.change(record, read.upserts, [...removals, ...past], publish);
  }
}

export interface ReadsDeps {
  decision(): symbol | undefined;
  repo: SourcesRepo;
  writer: CalendarWriter;
  mirror: GoogleMirror;
  google: GoogleCalendar;
  log?: { warn(message: string, fields: Record<string, unknown>): void };
  timers: Timers;
  now(): number;
  zone(): string;
  /** Brings one connection's rows for one window up to date (the service's seam to its provider). */
  readWindow(record: SourceRecord, request: ReadRequest): Promise<void>;
  /** Hands the queued changes of Autark's own rows to the Google mirror. */
  sendLocal(current: Current | undefined): void;
  needsReconnect(record: SourceRecord): void;
  /** A source, its status or its rows changed. */
  changed(): void;
}

export class SourceReads {
  private readonly d: ReadsDeps;
  private scheduler?: RangeScheduler;
  private decision?: symbol;
  private readonly syncing = new Map<string, Promise<void>>();
  private started = false;
  /** Each view's range outside the usual window, and which of those ranges each source has read. */
  private readonly ranges = new Map<object, SyncWindow>();
  private readonly fetched = new Map<string, Set<string>>();

  constructor(d: ReadsDeps) {
    this.d = d;
  }

  get enabled(): boolean { return this.scheduler !== undefined && this.decision === this.d.decision(); }

  capture(): Current | undefined {
    const schedule = this.scheduler;
    return schedule && this.enabled ? () => schedule === this.scheduler && this.enabled : undefined;
  }

  configure(decision: symbol | undefined): void {
    if (decision === this.decision) return;
    this.scheduler?.stop();
    this.scheduler = undefined;
    this.ranges.clear();
    this.fetched.clear();
    this.decision = decision;
    if (!decision) return;
    const d = this.d;
    const scheduler: RangeScheduler = new RangeScheduler({
      now: () => d.now(), timers: d.timers, random: Math.random,
      sources: () => scheduler === this.scheduler && this.enabled ? this.polled() : [],
      settled: () => { if (scheduler === this.scheduler && this.enabled) d.changed(); },
      read: async (id, reason) => {
        const record = d.repo.get(id);
        if (!record) return 'obsolete';
        const result = await this.read(record, reason, scheduler);
        return record.generation && !d.repo.current(record) ? 'obsolete' : result;
      },
    });
    this.scheduler = scheduler;
    if (this.started) scheduler.start();
  }

  start(): void { this.started = true; this.scheduler?.start(); this.wake(); }
  stop(): void { this.started = false; this.configure(undefined); }

  /** Startup, resume and unlock already refreshed all connections before range sync. */
  wake(): void {
    this.scheduler?.front();
    for (const record of this.d.repo.list()) {
      if (!this.enabled || record.ownerId !== HUMAN_ID) void this.one(record.id, 'focus');
    }
  }

  online(): void { this.scheduler?.front(); }
  wrote(id: string): void { this.scheduler?.wrote(id); }
  /** A source came or was shown or hidden: when it is due may have changed. */
  arm(): void { this.scheduler?.arm(); }
  forget(id: string): void { this.fetched.delete(id); this.scheduler?.forget(id); }
  running(record: SourceRecord): boolean { return this.syncing.has(record.generation ?? record.id) || this.scheduler?.running(record.id) !== undefined; }
  backingOff(id: string): boolean { return this.scheduler?.backingOff(id) ?? false; }

  /** One read of a source now; a running one is shared, one done in the last 30 s is not repeated (unless `force`). */
  one(id: string, reason: ReadReason, force = false): Promise<void> {
    const record = this.d.repo.get(id);
    if (!record) return Promise.resolve();
    if (record.kind === 'google' && !record.generation) {
      if (this.d.repo.invalidateGoogle(record, CONNECT_ONCE, this.d.now())) this.d.changed();
      return Promise.resolve();
    }
    const key = record.generation ?? id;
    const running = this.syncing.get(key) ?? this.scheduler?.running(id);
    if (running) return running;
    if (!force && record.status === 'ok' && record.lastSyncAt !== undefined && this.d.now() - record.lastSyncAt < FRESH_MS) return Promise.resolve();
    if (this.scheduler && this.enabled && record.ownerId === HUMAN_ID) return this.scheduler.run(id, reason);
    const run = Promise.resolve().then(() => this.read(record, reason)).then(() => undefined)
      .finally(() => { this.syncing.delete(key); if (record.kind !== 'google' || this.d.repo.current(record)) this.d.changed(); });
    this.syncing.set(key, run);
    return run;
  }

  /** A view came, moved or went (`range` null: its calendar is not on screen). */
  view(viewer: object, range: SyncWindow | null, front: boolean): boolean {
    if (!this.scheduler || !this.enabled) return false;
    const outside = range ? this.outside(range) : undefined;
    if (outside) this.ranges.set(viewer, outside); else this.ranges.delete(viewer);
    const held = this.held();
    const keys = new Set(held.map(rangeKey));
    for (const read of this.fetched.values()) for (const key of read) if (!keys.has(key)) read.delete(key);
    const opened = this.scheduler.show(viewer, range !== null);
    if (opened || front) this.scheduler.front();
    if (this.polled().some((source) => source.shown && held.some((window) => !this.fetched.get(source.id)?.has(rangeKey(window))))) this.scheduler.navigate();
    return true;
  }

  /** Only the owner's opt-in widens their reads. Rooms and colleagues keep the original window. */
  window(ownerId: string = HUMAN_ID): SyncWindow {
    return this.enabled && ownerId === HUMAN_ID ? this.days(RANGE_BEFORE, RANGE_AFTER) : this.legacyWindow();
  }

  legacyWindow(): SyncWindow { return this.days(BEFORE, AFTER); }

  private days(before: number, after: number): SyncWindow {
    const zone = this.d.zone();
    const today = wallOf(this.d.now(), zone).date;
    return { from: wallTime(addDays(today, -before), 0, zone), to: wallTime(addDays(today, after + 1), 0, zone) };
  }

  /** The part of a shown range outside the usual window, widened to whole months (week by week is then one read). */
  private outside(range: SyncWindow): SyncWindow | undefined {
    const home = this.window();
    if (range.from >= home.from && range.to <= home.to) return undefined;
    const zone = this.d.zone();
    const month = (at: number) => `${wallOf(at, zone).date.slice(0, 7)}-01`;
    const from = wallTime(month(range.from), 0, zone);
    const to = wallTime(`${addDays(month(range.to - 1), 32).slice(0, 7)}-01`, 0, zone);
    return range.from < home.from ? { from, to: Math.min(to, home.from) } : { from: Math.max(from, home.to), to };
  }

  private held(): SyncWindow[] {
    return [...new Map([...this.ranges.values()].map((window) => [rangeKey(window), window])).values()];
  }

  /** Only the owner's sources participate in their schedule. */
  private polled(): Polled[] {
    return this.d.repo.list(HUMAN_ID).filter((record) => record.status !== 'reconnect')
      .map((record) => ({ id: record.id, lastReadAt: record.lastSyncAt, shown: record.visible }));
  }

  /** One read of a source for the schedule: the usual window and the other ranges on screen. */
  private async read(record: SourceRecord, reason: ReadReason, scheduler?: RangeScheduler): Promise<Throttled | undefined> {
    const { id } = record;
    const current = scheduler ? () => scheduler === this.scheduler && this.enabled : undefined;
    if (current && !current()) return undefined;
    if (scheduler && record.ownerId !== HUMAN_ID) return undefined;
    if (record.kind === 'google' && !record.generation) {
      this.d.repo.invalidateGoogle(record, CONNECT_ONCE, this.d.now());
      return undefined;
    }
    const stale = () => (current && !current()) || !this.d.repo.current(record);
    if (stale()) return undefined;
    const held = scheduler && record.visible ? this.held() : [];
    const seen = this.fetched.get(id) ?? new Set<string>();
    if (held.length) this.fetched.set(id, seen);
    const ranges = reason === 'navigate' ? held.filter((window) => !seen.has(rangeKey(window))) : held;
    if (reason === 'navigate' && !ranges.length) return undefined;
    this.d.changed();
    const zone = this.d.zone();
    try {
      const home = scheduler ? this.window(record.ownerId) : this.days(BEFORE, AFTER);
      if (reason !== 'navigate') await this.d.readWindow(record, { window: home, zone, mode: 'home', held, reason, current });
      for (const window of ranges) {
        if (stale() || !this.d.repo.get(id)?.visible) return undefined;
        await this.d.readWindow(record, { window, zone, mode: 'range', held, reason, current });
        if (stale()) return undefined;
        seen.add(rangeKey(window));
      }
      if (reason === 'navigate' || stale()) return undefined;
      if (record.kind === 'google') {
        this.d.writer.settle(record);
        await providerCall(current, () => {
          this.d.sendLocal(current);
          return this.d.mirror.reconcile(record, this.d.google.api(record), this.legacyWindow());
        });
      } else this.d.repo.patch(record.id, { status: 'ok', error: null, lastSyncAt: this.d.now() });
    } catch (error) {
      if (stale()) return undefined;
      if (error instanceof ReconnectNeeded) { this.d.needsReconnect(record); return undefined; }
      this.d.repo.db.tx(() => {
        if (!stale()) this.d.repo.patch(record.id, { status: 'error', error: failureText(error, record.kind, 'read') });
      });
      this.d.log?.warn('calendar source did not sync', { sourceId: record.id, kind: record.kind, reason, code: error instanceof WorkforceError ? error.code : error instanceof HttpFailure ? error.status : 'error', ...(error instanceof HttpFailure && error.code ? { why: error.code } : {}) });
      return throttleOf(error);
    }
    return undefined;
  }
}
