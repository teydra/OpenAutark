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
}

/** The window every read keeps current, around today; other dates are read when the person goes there. */
const BEFORE_DAYS = 30;
const AFTER_DAYS = 365;
/** What the Google mirror writes into the app's own calendar. */
const MIRROR_BEFORE_DAYS = 7;
const MIRROR_AFTER_DAYS = 60;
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
export function landRead(rows: SourceRows, record: SourceRecord, read: ReadResult, request: ReadRequest, home: SyncWindow): void {
  const stored = rows.calendar.bySource(record.id);
  if (request.mode === 'range') {
    const items = ('full' in read ? read.full : read.upserts).filter((item) => overlaps(item, request.window));
    const wanted = new Set(items.map((item) => item.externalId));
    const gone = 'full' in read ? stored.filter((row) => row.externalId && !wanted.has(row.externalId) && overlaps(row, request.window) && !overlaps(row, home)).map((row) => row.externalId!) : [];
    rows.change(record, items, gone);
    return;
  }
  const kept = new Set(stored.filter((row) => !overlaps(row, home) && request.held.some((window) => overlaps(row, window))).map((row) => row.id));
  if ('full' in read) {
    if (!kept.size) rows.replace(record, read.full);
    else {
      const wanted = new Set(read.full.map((item) => item.externalId));
      rows.change(record, read.full, stored.filter((row) => row.externalId && !wanted.has(row.externalId) && !kept.has(row.id)).map((row) => row.externalId!));
    }
  } else {
    // "No longer in the window" does not take a row a view shows; what was deleted there goes with that range's read.
    const removals = read.removals.filter((externalId) => {
      const hit = rows.calendar.bySeries(record.id, externalId);
      return !hit.length || hit.some((row) => !kept.has(row.id));
    });
    const past = stored.filter((row) => row.externalId && row.startAt >= home.to + BEYOND_MS && !kept.has(row.id)).map((row) => row.externalId!);
    rows.change(record, read.upserts, [...removals, ...past]);
  }
  read.keep?.();
}

export interface ReadsDeps {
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
  sendLocal(): void;
  needsReconnect(id: string): void;
  /** A source, its status or its rows changed. */
  changed(): void;
}

export class SourceReads {
  private readonly d: ReadsDeps;
  private readonly scheduler: RangeScheduler;
  /** Each view's range outside the usual window, and which of those ranges each source has read. */
  private readonly ranges = new Map<object, SyncWindow>();
  private readonly fetched = new Map<string, Set<string>>();

  constructor(d: ReadsDeps) {
    this.d = d;
    this.scheduler = new RangeScheduler({
      now: () => d.now(), timers: d.timers, random: Math.random,
      sources: () => this.polled(), read: (id, reason) => this.read(id, reason), settled: () => d.changed(),
    });
  }

  start(): void { this.scheduler.start(); this.scheduler.front(); }
  stop(): void { this.scheduler.stop(); this.ranges.clear(); }
  front(): void { this.scheduler.front(); }
  wrote(id: string): void { this.scheduler.wrote(id); }
  /** A source came or was shown or hidden: when it is due may have changed. */
  arm(): void { this.scheduler.arm(); }
  forget(id: string): void { this.fetched.delete(id); this.scheduler.forget(id); }
  running(id: string): boolean { return this.scheduler.running(id) !== undefined; }
  backingOff(id: string): boolean { return this.scheduler.backingOff(id); }

  /** One read of a source now; a running one is shared, one done in the last 30 s is not repeated (unless `force`). */
  one(id: string, reason: ReadReason, force = false): Promise<void> {
    const running = this.scheduler.running(id);
    if (running) return running;
    const record = this.d.repo.get(id);
    if (!record) return Promise.resolve();
    if (!force && record.status === 'ok' && record.lastSyncAt !== undefined && this.d.now() - record.lastSyncAt < FRESH_MS) return Promise.resolve();
    return this.scheduler.run(id, reason);
  }

  /** A view came, moved or went (`range` null: its calendar is not on screen). */
  view(viewer: object, range: SyncWindow | null, front: boolean): void {
    const outside = range ? this.outside(range) : undefined;
    if (outside) this.ranges.set(viewer, outside); else this.ranges.delete(viewer);
    const held = this.held();
    const keys = new Set(held.map(rangeKey));
    for (const read of this.fetched.values()) for (const key of read) if (!keys.has(key)) read.delete(key);
    const opened = this.scheduler.show(viewer, range !== null);
    if (opened || front) this.scheduler.front();
    if (this.polled().some((source) => source.shown && held.some((window) => !this.fetched.get(source.id)?.has(rangeKey(window))))) this.scheduler.navigate();
  }

  /** `before` … `after` days around today (default: the usual window), local midnight to local midnight. */
  window(before = BEFORE_DAYS, after = AFTER_DAYS): SyncWindow {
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

  /** A Google connection whose account is not known yet asks to connect again, and still reads. */
  private readsOn(record: SourceRecord): boolean {
    return record.kind === 'google' && !this.d.writer.identity(record);
  }

  /** What the schedule reads: every source but those waiting for a new sign-in; the person's shown ones are on screen. */
  private polled(): Polled[] {
    return this.d.repo.list().filter((record) => record.status !== 'reconnect' || this.readsOn(record))
      .map((record) => ({ id: record.id, lastReadAt: record.lastSyncAt, shown: record.ownerId === HUMAN_ID && record.visible }));
  }

  /** One read of a source for the schedule: the usual window and the other ranges on screen. */
  private async read(id: string, reason: ReadReason): Promise<Throttled | undefined> {
    const record = this.d.repo.get(id);
    if (!record) return undefined;
    const held = this.held();
    const seen = this.fetched.get(id) ?? new Set<string>();
    this.fetched.set(id, seen);
    const ranges = reason === 'navigate' ? held.filter((window) => !seen.has(rangeKey(window))) : held;
    if (reason === 'navigate' && !ranges.length) return undefined;
    this.d.changed();
    const zone = this.d.zone();
    try {
      if (reason !== 'navigate') await this.d.readWindow(record, { window: this.window(), zone, mode: 'home', held, reason });
      for (const window of ranges) {
        await this.d.readWindow(record, { window, zone, mode: 'range', held, reason });
        seen.add(rangeKey(window));
      }
      if (reason === 'navigate') return undefined;
      let unknown = false; // a Google connection made before accounts were told apart: read, but it connects again once before any PC writes
      if (record.kind === 'google') {
        const known = this.d.repo.get(record.id) ?? record;
        this.d.writer.settle(known); // the account is known now: end an old removal here, ack what is proposed
        unknown = !this.d.writer.identity(known);
        this.d.sendLocal();
        await this.d.mirror.reconcile(known, this.d.google.api(known), this.window(MIRROR_BEFORE_DAYS, MIRROR_AFTER_DAYS));
      }
      this.d.repo.patch(record.id, { ...(unknown ? { status: 'reconnect' as const, error: CONNECT_ONCE } : { status: 'ok' as const, error: null }), lastSyncAt: this.d.now() });
    } catch (error) {
      if (error instanceof ReconnectNeeded) { this.d.needsReconnect(record.id); return undefined; }
      this.d.repo.patch(record.id, { status: 'error', error: failureText(error, record.kind, 'read') });
      this.d.log?.warn('calendar source did not sync', { sourceId: record.id, kind: record.kind, reason, code: error instanceof WorkforceError ? error.code : error instanceof HttpFailure ? error.status : 'error', ...(error instanceof HttpFailure && error.code ? { why: error.code } : {}) });
      return throttleOf(error);
    }
    return undefined;
  }
}
