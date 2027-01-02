// The wheel schedule of the recorded hand: seeded, whole notches that add up to the distance, pace scales only the time.
// Owns: these checks. Never: input, a page or the helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planWheel, wheelNotches, type WheelStep } from '../../../src/shared/model/scroll-human.ts';

const sum = (p: readonly WheelStep[]) => p.reduce((s, x) => s + x.dy, 0);

test('signed sum and notch multiples, even with alternate quanta', () => {
  for (const total of [-409.5, -9, -2.5, .499, .5, 1, 5, 315, 1000]) {
    for (const notchPx of [.25, 1, 8, 100]) {
      const p = planWheel(total, { seed: 7, notchPx });
      assert.equal(sum(p), wheelNotches(total, notchPx) * notchPx || 0);
      assert.ok(Math.abs(sum(p) - total) <= notchPx / 2);
      assert.ok(p.every(s => Number.isInteger(s.dy / notchPx) && Math.sign(s.dy) === Math.sign(total)));
      assert.ok(p.every((s, i) => Number.isFinite(s.t) && s.t > (p[i-1]?.t ?? 0)));
    }
  }
  assert.equal(wheelNotches(-2.5, 1), -3);
  assert.equal(wheelNotches(2.5, 1), 3);
});
