// When each connected calendar is read (rebuild C step 2, engine-gaps slice 2). No public server takes a provider's
// push, so the app asks: every 2 minutes while the person's calendar is on screen, every 15 minutes otherwise, at once
// when it comes to the front (open, focus, wake) and once after a change. One timer, armed for the next connection
// that is due; one read per connection at a time; a burst of the same trigger is one read. A provider that says "slow
// down" (429, 503, a rate limit) is left alone for as long as it says, else 4 → 60 minutes, whatever triggers come.
// Owns: the cadence, the coalescing and the backoff, in memory. Never: a provider call, a row, a status (`read` does).

import type { Timers } from '../../../shared/flow/timers.ts';

/** Why a connection is read. */
export type ReadReason = 'visible' | 'background' | 'focus' | 'post-write' | 'navigate';

export const VISIBLE_MS = 2 * 60_000;
export const BACKGROUND_MS = 15 * 60_000;
/** Coming to the front reads what was not read for this long (focus, page visible and wake arrive together). */
export const FOCUS_GAP_MS = 30_000;
/** Changes made within this long of each other share one read. */
export const SETTLE_MS = 1_000;
export const BACKOFF_MAX_MS = 60 * 60_000;

/** The provider asked to slow down; `retryAfterMs` when it said for how long. */
export interface Throttled { retryAfterMs?: number }

/** A connection that may be polled: when it was last read well, and whether the person's calendar shows its events. */
export interface Polled { id: string; lastReadAt?: number; shown: boolean }

export interface SchedulerDeps {
  now(): number;
  timers: Timers;
  /** 0 … 1, for the jitter of a backoff. */
  random(): number;
  sources(): Polled[];
  /** An obsolete read belongs to a removed or replaced connection. Discard its cadence and notification. */
  read(id: string, reason: ReadReason): Promise<Throttled | 'obsolete' | undefined>;
  /** That read ended: `running` answers undefined again. */
  settled(id: string): void;
}

interface State {
  /** When the last read of the connection's home window began ('navigate' reads another range and does not count). */
  lastStart?: number;
  running?: Promise<void>;
  /** A read that is owed besides the cadence. */
  pending?: { reason: ReadReason; at: number };
  /** Nothing is asked of the provider before this. */
  until?: number;
  strikes: number;
}

export class RangeScheduler {
  private readonly d: SchedulerDeps;
  private readonly states = new Map<string, State>();
  /** The views that show the calendar now (one per connected window or phone). */
  private readonly viewers = new Set<object>();
  private timer: unknown;
  private started = false;

  constructor(d: SchedulerDeps) {
    this.d = d;
  }

  start(): void {
    this.started = true;
    this.arm();
  }

  stop(): void {
    this.started = false;
    this.d.timers.clear(this.timer);
    this.timer = undefined;
    this.viewers.clear();
  }

  get onScreen(): boolean { return this.viewers.size > 0; }

  running(id: string): Promise<void> | undefined { return this.states.get(id)?.running; }

  /** The provider asked to slow down and the time it named has not passed. */
  backingOff(id: string): boolean {
    const until = this.states.get(id)?.until;
    return until !== undefined && until > this.d.now();
  }

  /** `viewer` shows the calendar now, or no longer. True when it started to. */
  show(viewer: object, shows: boolean): boolean {
    const had = this.viewers.has(viewer);
    if (shows) this.viewers.add(viewer); else this.viewers.delete(viewer);
    if (had !== shows) this.arm();
    return shows && !had;
  }

  /** The app came to the front (open, focus, wake): read what was not just read. */
  front(): void {
    const now = this.d.now();
    for (const source of this.d.sources()) {
      const state = this.state(source.id);
      if (state.running) continue;
      const last = state.lastStart ?? source.lastReadAt;
      if (last !== undefined && now - last < FOCUS_GAP_MS) continue;
      if (this.backingOff(source.id)) state.pending ??= { reason: 'focus', at: now };
      else this.begin(source.id, 'focus');
    }
    this.arm();
  }

  /** A range outside the usual window is on screen for the first time. */
  navigate(): void {
    for (const source of this.d.sources()) {
      if (!source.shown) continue;
      const state = this.state(source.id);
      if (state.running || this.backingOff(source.id)) state.pending ??= { reason: 'navigate', at: this.d.now() };
      else this.begin(source.id, 'navigate');
    }
    this.arm();
  }

  /** Something was changed through this connection: read it once, shortly (a running read may have missed it). */
  wrote(id: string): void {
    const state = this.state(id);
    if (state.pending?.reason !== 'post-write') state.pending = { reason: 'post-write', at: this.d.now() + SETTLE_MS };
    this.arm();
  }

  /**
   * A read right now (a connection just made, the Sync button, a check before a change): the running one when there is
   * one; none while the provider is being left alone.
   */
  run(id: string, reason: ReadReason): Promise<void> {
    const running = this.running(id);
    if (running) return running;
    if (this.backingOff(id)) return Promise.resolve();
    const run = this.begin(id, reason);
    this.arm();
    return run;
  }

  forget(id: string): void {
    this.states.delete(id);
    this.arm();
  }

  /** Arms the one timer for the next connection that is due (also after a connection came or went). */
  arm(): void {
    this.d.timers.clear(this.timer);
    this.timer = undefined;
    if (!this.started) return;
    const now = this.d.now();
    let next: number | undefined;
    for (const source of this.d.sources()) {
      if (this.running(source.id)) continue;
      const due = this.due(source, now);
      if (next === undefined || due < next) next = due;
    }
    if (next !== undefined) this.timer = this.d.timers.set(() => this.fire(), Math.max(0, next - now));
  }

  private fire(): void {
    this.timer = undefined;
    const now = this.d.now();
    for (const source of this.d.sources()) {
      if (this.running(source.id) || this.due(source, now) > now) continue;
      const owed = this.state(source.id).pending?.reason;
      const cadence = this.onScreen && source.shown ? 'visible' : 'background';
      // A read of another range only never stands in for the usual read that is due with it.
      this.begin(source.id, owed === undefined || (owed === 'navigate' && this.cadenceDue(source, now) <= now) ? cadence : owed);
    }
    this.arm();
  }

  private cadenceDue(source: Polled, now: number): number {
    const last = this.states.get(source.id)?.lastStart ?? source.lastReadAt;
    return last === undefined ? now : last + (this.onScreen && source.shown ? VISIBLE_MS : BACKGROUND_MS);
  }

  private due(source: Polled, now: number): number {
    const state = this.states.get(source.id);
    const cadence = this.cadenceDue(source, now);
    return Math.max(state?.pending ? Math.min(cadence, state.pending.at) : cadence, state?.until ?? 0);
  }

  private state(id: string): State {
    let state = this.states.get(id);
    if (!state) { state = { strikes: 0 }; this.states.set(id, state); }
    return state;
  }

  private begin(id: string, reason: ReadReason): Promise<void> {
    const state = this.state(id);
    state.pending = undefined;
    if (reason !== 'navigate') state.lastStart = this.d.now();
    const done = (throttled: Throttled | 'obsolete' | undefined) => {
      if (this.states.get(id) !== state) return;
      if (throttled === 'obsolete') { this.forget(id); return; }
      state.running = undefined;
      if (throttled) {
        state.strikes += 1;
        state.until = this.d.now() + this.backoff(state.strikes, throttled.retryAfterMs);
        // what was owed is still owed; the cadence brings the rest back by itself
        if (reason === 'post-write' || reason === 'navigate') state.pending ??= { reason, at: this.d.now() };
      } else {
        state.strikes = 0;
        state.until = undefined;
      }
      this.arm();
      this.d.settled(id);
    };
    // `read` begins in a later turn, so `running` is set when it asks.
    state.running = Promise.resolve().then(() => this.states.get(id) === state ? this.d.read(id, reason) : undefined).then(done, () => done(undefined));
    return state.running;
  }

  private backoff(strikes: number, retryAfterMs: number | undefined): number {
    if (retryAfterMs !== undefined && retryAfterMs > 0) return Math.max(retryAfterMs, SETTLE_MS);
    return Math.round(Math.min(VISIBLE_MS * 2 ** strikes, BACKOFF_MAX_MS) * (1 + 0.2 * this.d.random()));
  }
}
