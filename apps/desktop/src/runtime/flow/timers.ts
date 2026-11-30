// The runtime's real timers, its one copy of the injectable pair (the shape: shared/flow/timers.ts; Einfach-Runde 2,
// point 27, 30.11.2026 – before, every waiting part of the runtime wrote its own). One-shot and unref'd: a waiting
// timer never keeps the process alive.
// Owns: the real pair for the runtime. Never: intervals, how long to wait (shared/flow/again.ts), state.

import type { Timers } from '../../shared/flow/timers.ts';

export type { Timers };

export const realTimers: Timers = {
  set: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clear: (handle) => { if (handle !== undefined && handle !== null) clearTimeout(handle as ReturnType<typeof setTimeout>); },
};
