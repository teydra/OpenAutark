// The one injectable timer pair (Einfach-Runde 2, point 27): the shape and the hooks' fallback in shared/flow/timers.ts
// (shared starts no timer itself), the real pair once per layer – runtime/flow/timers.ts and main/timers.ts: they fire
// once and never keep the process alive; clear of an empty handle does nothing; a deps record's optional hooks win, a
// missing hook is the real timer. And the look-again schedule of a live view without a change event
// (ui/workspace/look-again.ts): soon after a change, doubling while nothing changes, at most every 10 s, quiet while hidden.
// Owns: these assertions only.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { lookAgain } from '../../../src/ui/workspace/look-again.ts';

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
