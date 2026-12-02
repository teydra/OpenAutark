// The wheel schedule of the recorded hand: seeded, whole notches that add up to the distance, pace scales only the time.
// Owns: these checks. Never: input, a page or the helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planWheel, planWheelWithModel, wheelNotches, type WheelStep } from '../../../src/shared/model/scroll-human.ts';

const sum = (p: readonly WheelStep[]) => p.reduce((s, x) => s + x.dy, 0);

test('seeded schedule repeats; a different seed changes the schedule', () => {
  const a = planWheel(420, { seed: 52 });
  assert.ok(a.length > 1);
  assert.deepEqual(a, planWheel(420, { seed: 52 }));
  assert.notDeepEqual(a, planWheel(420, { seed: 315 }));
});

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

test('pace scales all timestamps, even the initial lead-in, but not amounts', () => {
  const p = planWheel(600, { seed: 583 });
  assert.deepEqual(planWheel(600, { seed: 583, pace: .5 }), p.map(s => ({ ...s, t: s.t * .5 })));
  const paces: [number, number][] = [[0, .25], [-20, .25], [5, 4], [NaN, 1], [Infinity, 1]];
  for (const [pace, clamped] of paces) {
    assert.deepEqual(planWheel(600, { seed: 583, pace }), p.map(s => ({ ...s, t: s.t * clamped })));
  }
});

test('zero and non-finite distances produce no events; invalid options use defaults', () => {
  for (const x of [0, -0, NaN, Infinity, -Infinity]) {
    assert.deepEqual(planWheel(x), []);
    assert.equal(wheelNotches(x), 0);
  }
  for (const x of [0, -3, NaN, Infinity]) {
    assert.deepEqual(planWheel(320, { notchPx: x }), planWheel(320));
  }
  assert.deepEqual(planWheel(320, { seed: NaN }), planWheel(320));
  assert.throws(() => planWheel(Number.MAX_VALUE), RangeError);
  const large = planWheel(1e8);
  assert.ok(large.length <= 10000);
  assert.equal(sum(large), 1e8);
});

test('signed training shape permits a measured correction without changing net travel', () => {
  const model = {
    notchPx: 1, burstGapMs: 90, quantiles: [0, 1], reactionMs: [50, 50],
    timing: [[{ weight: 1, ms: [16, 16] }]], countExponent: 0,
    templates: [{ distance: 100, bursts: [{ count: 3, pauseMs: 0,
      forward: [0, .7, 1.2, 1.2], reverse: [0, 0, 0, .2] }] }],
  };
  assert.deepEqual(planWheelWithModel(model, 100), [{ t: 50, dy: 70 }, { t: 66, dy: 50 }, { t: 82, dy: -20 }]);
});
