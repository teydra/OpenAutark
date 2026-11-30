// Main's real timers, its one copy of the injectable pair (the shape and the hooks: shared/flow/timers.ts; Einfach-Runde 2,
// point 27, 30.11.2026 – before, about ten main files each had a private setTimer/clearTimer fallback). A deps record
// with optional setTimer/clearTimer hooks (tests pass fakes) becomes Timers through timersOf; one-shot and unref'd.
// Owns: the real pair for main and that fallback. Never: intervals, how long to wait (shared/flow/again.ts), state.

import { hooked, type TimerHooks, type Timers } from '../shared/flow/timers.ts';

export type { TimerHooks, Timers };

export const realTimers: Timers = {
  set: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clear: (handle) => { if (handle !== undefined && handle !== null) clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/** The hooks of `deps` as Timers: each hook that is missing is the real timer. */
export function timersOf(deps: TimerHooks): Timers { return hooked(deps, realTimers); }
