// The one injectable timer pair (Einfach-Runde 2, point 27): the shape and the hooks' fallback in shared/flow/timers.ts
// (shared starts no timer itself), the real pair once per layer – runtime/flow/timers.ts and main/timers.ts: they fire
// once and never keep the process alive; clear of an empty handle does nothing; a deps record's optional hooks win, a
// missing hook is the real timer. And the look-again schedule of a live view without a change event
// (ui/workspace/look-again.ts): soon after a change, doubling while nothing changes, at most every 10 s, quiet while hidden.
// Owns: these assertions only.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hooked } from '../../../src/shared/flow/timers.ts';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import { realTimers as mainTimers, timersOf } from '../../../src/main/timers.ts';
import { lookAgain } from '../../../src/ui/workspace/look-again.ts';

test('the real pair of each layer fires once, unref\'d; clear stops one; an empty handle is nothing', async () => {
  for (const timers of [realTimers, mainTimers]) {
    let fired = 0;
    const handle = timers.set(() => { fired += 1; }, 1);
    assert.equal((handle as { hasRef?: () => boolean }).hasRef?.(), false, 'never keeps the process alive');
    const cleared = timers.set(() => { fired += 10; }, 1);
    timers.clear(cleared);
    timers.clear(undefined);
    timers.clear(null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fired, 1);
  }
});

test('hooks: the ones a deps record carries win, a missing one is the real timer (main: timersOf)', () => {
  const calls: string[] = [];
  const real = { set: () => { calls.push('real set'); return 1; }, clear: () => { calls.push('real clear'); } };
  const both = hooked({ setTimer: (_fn, ms) => { calls.push(`set ${ms}`); return 7; }, clearTimer: (handle) => { calls.push(`clear ${String(handle)}`); } }, real);
  both.clear(both.set(() => {}, 30));
  const half = hooked({ setTimer: () => 9 }, real);
  half.clear(half.set(() => {}, 5));
  assert.deepEqual(calls, ['set 30', 'clear 7', 'real clear']);
  const none = timersOf({});
  let fired = false;
  none.clear(none.set(() => { fired = true; }, 1));
  assert.equal(fired, false, 'main\'s real pair: set and cleared');
});

function page() {
  const listeners = new Set<() => void>();
  return {
    hidden: false,
    addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
    show() { this.hidden = false; for (const listener of listeners) listener(); },
    listeners,
  };
}

test('look again: 0.5 s doubling to 10 s while nothing changes, soon again after a change, nothing while hidden', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const at: number[] = [];
    let now = 0;
    let change = false;
    const p = page();
    const stop = lookAgain(async () => { at.push(now); const seen = change; change = false; return seen; }, p as unknown as Document);
    const tick = async (ms: number) => { now += ms; mock.timers.tick(ms); for (let n = 0; n < 5; n++) await Promise.resolve(); };
    for (const ms of [500, 1000, 2000, 4000, 8000, 10_000, 10_000]) await tick(ms);
    assert.deepEqual(at, [500, 1500, 3500, 7500, 15_500, 25_500, 35_500], 'a quiet folder is read ever more rarely');
    change = true;
    await tick(10_000); // this look sees the change
    await tick(500);
    assert.deepEqual(at.slice(-2), [45_500, 46_000], 'after a change the next look comes soon');
    p.hidden = true;
    await tick(60_000);
    assert.equal(at.length, 9, 'a hidden window does not look');
    p.show();
    await tick(0);
    assert.equal(at.length, 10, 'shown again: one look at once');
    stop();
    await tick(60_000);
    assert.equal(at.length, 10);
    assert.equal(p.listeners.size, 0);
  } finally {
    mock.timers.reset();
  }
});
