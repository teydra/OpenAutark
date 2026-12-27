// Time for a test that must not wait: `at` is the clock, and a timer runs when the test lets the time pass.

import type { Timers } from '../../../src/runtime/devices/mesh.ts';

export interface FakeTimers {
  at: number;
  now: () => number;
  timers: Timers;
  /** Lets this much time pass (default: until nothing waits any more) and runs what is due, in order. */
  run(ms?: number): void;
  /** Runs the next one, if it is due by then; false: none is. */
  step(end: number): boolean;
  waiting(): number;
}

export function fakeTimers(at = 0): FakeTimers {
  const waiting = new Map<number, { due: number; run: () => void }>();
  let ids = 0;
  const time: FakeTimers = {
    at,
    now: () => time.at,
    timers: {
      set: (run: () => void, ms: number) => { waiting.set(++ids, { due: time.at + ms, run }); return ids; },
      clear: (id: number) => { waiting.delete(id); },
    } as unknown as Timers,
    run: (ms = Infinity) => {
      const end = time.at + ms;
      for (let steps = 0; time.step(end); steps++) if (steps > 100_000) throw new Error('it never comes to rest');
      if (ms !== Infinity) time.at = Math.max(time.at, end);
    },
    step: (end) => {
      const [next] = [...waiting].sort(([a, one], [b, other]) => one.due - other.due || a - b);
      if (!next || next[1].due > end) return false;
      waiting.delete(next[0]);
      time.at = Math.max(time.at, next[1].due);
      next[1].run();
      return true;
    },
    waiting: () => waiting.size,
  };
  return time;
}
