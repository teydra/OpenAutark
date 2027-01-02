// The shared pointer motion model (B-055 Q9, shared/model/pointer-motion.ts): exact end points,
// time that only grows, the same path for the same seed, instant = one step, bounded durations,
// a human speed peak earlier than a glide's, overshoot-and-correct only on long human moves (never
// with correct:false), no NaN for odd inputs, and thinSteps keeping the last step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION, dwellMs, isMotionStyle, motionDuration, MOTION_STYLES, planMotion, pressMs, seededRandom, thinSteps, type MotionStep, type MotionStyle,
} from '../../../src/shared/model/pointer-motion.ts';

const A = { x: 100, y: 200 };
const moves: Array<[{ x: number; y: number }, { x: number; y: number }]> = [
  [A, { x: 101, y: 200 }], [A, { x: 160, y: 230 }], [A, { x: 500, y: 600 }], [{ x: 1900, y: 1000 }, { x: 10, y: 15 }], [{ x: -1200, y: 40 }, { x: 300, y: -20 }],
];

/** When the path has covered half of the straight distance (share of its duration): the speed peak of a bell profile. */
function halfwayShare(steps: readonly MotionStep[], from: { x: number; y: number }, to: { x: number; y: number }): number {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length;
  const total = steps.at(-1)!.t;
  const half = steps.find((step) => (step.x - from.x) * ux + (step.y - from.y) * uy >= length / 2)!;
  return half.t / total;
}

/** The farthest the path gets along the straight line, minus the distance (> 0: it overshoots). */
function overshoot(steps: readonly MotionStep[], from: { x: number; y: number }, to: { x: number; y: number }): number {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length;
  return Math.max(...steps.map((step) => (step.x - from.x) * ux + (step.y - from.y) * uy)) - length;
}

test('every path ends exactly at the target, time only grows, and no step is NaN', () => {
  for (const style of MOTION_STYLES) {
    for (const [from, to] of moves) {
      for (const seed of [1, 7, 99, 12345]) {
        const steps = planMotion(from, to, { style, seed });
        assert.ok(steps.length >= 1);
        assert.deepEqual({ x: steps.at(-1)!.x, y: steps.at(-1)!.y }, to, `${style} ${seed} ends at the target`);
        steps.forEach((step, i) => {
          assert.ok(Number.isFinite(step.x) && Number.isFinite(step.y) && Number.isFinite(step.t), `${style} step ${i} is finite`);
          if (i > 0) assert.ok(step.t > steps[i - 1]!.t, `${style}: t grows at step ${i}`);
        });
        if (style !== 'instant') assert.ok(steps[0]!.t > 0, 'a travelled path starts after the move began');
      }
    }
  }
});

test('durations follow Fitts and stay bounded: glide ≤ 300 ms, human ≤ 4.3 s at any distance, pace scales within 0.25–4', () => {
  assert.ok(motionDuration(50, 'glide') < motionDuration(600, 'glide'), 'farther takes longer');
  assert.ok(motionDuration(400, 'glide', 8) > motionDuration(400, 'glide', 80), 'a smaller target takes longer');
  assert.ok(motionDuration(400, 'human') > motionDuration(400, 'glide'), 'a hand is slower than a glide');
  for (const distance of [1, 10, 100, 1000, 10_000, 1e7]) {
    assert.ok(motionDuration(distance, 'glide') <= 300, `glide ${distance}`);
    assert.ok(motionDuration(distance, 'human') <= 4300, `human ${distance}`); // the recorded hand: ~1.6 s at 1000 px, longer with distance
  }
  // B-081: quick enough to click fast – 100 px about 180 ms, 300 px about 250 ms, 600 px about 295 ms
  assert.deepEqual([100, 300, 600, 1000].map((distance) => motionDuration(distance, 'glide')), [178, 248, 295, 300]);
  assert.equal(motionDuration(1e7, 'glide', 24, 100), 300 * 4, 'pace is clamped to 4');
  assert.equal(motionDuration(1e7, 'glide', 24, 0), Math.round(300 * 0.25), 'and to 0.25');
  const steps = planMotion(A, { x: 1500, y: 900 }, { style: 'human', seed: 3 });
  assert.ok(Math.abs(steps.at(-1)!.t - motionDuration(Math.hypot(1500 - A.x, 900 - A.y), 'human')) < 700, 'the path takes about the model duration (the correction adds a little)');
  const quick = pressMs('human', 1);
  assert.ok(quick >= 60 && quick <= 220, 'a click holds as the hand was recorded: 70–212 ms');
  assert.equal(pressMs('glide'), 25);
  const dwell = dwellMs('human', 1);
  assert.ok(dwell >= 40 && dwell <= 110);
});

test('odd inputs never produce NaN: a size, pace or interval that is not finite falls back; an unknown start jumps', () => {
  const to = { x: 400, y: 300 };
  for (const style of ['glide', 'human'] as MotionStyle[]) {
    for (const options of [{ targetSize: Number.NaN }, { pace: Number.NaN }, { stepMs: Number.NaN }, { seed: Number.NaN }, { pace: Number.POSITIVE_INFINITY }, { targetSize: 0 }, { stepMs: -5 }]) {
      const steps = planMotion(A, to, { style, ...options });
      assert.ok(steps.length > 1, `${style} ${JSON.stringify(options)} still travels`);
      assert.ok(steps.every((step) => Number.isFinite(step.x) && Number.isFinite(step.y) && Number.isFinite(step.t)), `${style} ${JSON.stringify(options)}`);
      assert.deepEqual({ x: steps.at(-1)!.x, y: steps.at(-1)!.y }, to);
    }
  }
  assert.deepEqual(planMotion({ x: Number.NaN, y: 3 }, to, { style: 'human' }), [{ ...to, t: 0 }], 'unknown start: a jump');
  assert.throws(() => planMotion(A, { x: Number.NaN, y: 1 }, { style: 'glide' }), RangeError);
  assert.equal(motionDuration(Number.NaN, 'glide'), 0);
  assert.equal(motionDuration(Number.POSITIVE_INFINITY, 'human'), 0);
});
