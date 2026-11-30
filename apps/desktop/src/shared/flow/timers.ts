// The one injectable timer shape, next to the one waiting rule (again.ts) – Einfach-Runde 2, point 27, 30.11.2026: before,
// about 26 files each wrote their own "real timers unless a test passes fakes" (set/clear around setTimeout with unref,
// under names like realTimers, REAL_TIMERS, NODE_TIMERS, and in main optional setTimer/clearTimer hooks with a private
// fallback). A part that waits takes `Timers` (tests pass fakes). Shared code starts no timer itself (SM10,
// scripts/check-boundaries.mjs), so the real pair is one file per layer: runtime/flow/timers.ts and main/timers.ts (the
// page uses the browser's own).
// Owns: the one-shot timer shape, the optional hooks of a deps record, and how missing hooks fall back to a real pair.
// Never: starts a timer, how long to wait (again.ts), state.

export interface Timers {
  /** Runs `fn` once after `ms`; the handle is for clear(). */
  set(fn: () => void, ms: number): unknown;
  /** Cancels a timer that has not run yet (an empty or spent handle does nothing). */
  clear(handle: unknown): void;
}

/** Optional timer hooks in a deps record (tests pass fakes; missing ones are the real ones). */
export interface TimerHooks {
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

/** The hooks of `deps` as Timers: each hook that is missing is `real`'s. */
export function hooked(deps: TimerHooks, real: Timers): Timers {
  return {
    set: (fn, ms) => (deps.setTimer ? deps.setTimer(fn, ms) : real.set(fn, ms)),
    clear: (handle) => { if (deps.clearTimer) deps.clearTimer(handle); else real.clear(handle); },
  };
}
