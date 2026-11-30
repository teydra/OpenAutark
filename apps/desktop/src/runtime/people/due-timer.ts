// One re-armable timer for "the earliest next step" (agents/dispatch-gate, day/keep-awake) – armed
// for one moment at a time, never ticking. A moment
// beyond what setTimeout holds (~24.8 days) fires early and the owner simply arms it again.
// Owns: the one handle. Never: decides what is due (its owner recomputes on every fire).

import { realTimers, type Timers } from '../flow/timers.ts';

const MAX_DELAY_MS = 2_147_483_647;

/** The real timers (runtime/flow/timers.ts) under their old name, for agents/redelivery.ts and tasks/watch.ts (other owners this round). */
export const REAL_DUE_TIMERS: Timers = realTimers;

export class DueTimer {
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly fire: () => void;
  private handle: unknown;
  private at: number | undefined;

  constructor(timers: Timers, now: () => number, fire: () => void) {
    this.timers = timers;
    this.now = now;
    this.fire = fire;
  }

  /** Armed for `at` (undefined = nothing due); the same moment again keeps the running timer. */
  arm(at: number | undefined): void {
    if (at === this.at && (this.handle !== undefined || at === undefined)) return;
    this.stop();
    if (at === undefined) return;
    this.at = at;
    this.handle = this.timers.set(() => { this.handle = undefined; this.at = undefined; this.fire(); }, Math.min(MAX_DELAY_MS, Math.max(0, at - this.now())));
  }

  stop(): void {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = undefined;
    this.at = undefined;
  }
}
