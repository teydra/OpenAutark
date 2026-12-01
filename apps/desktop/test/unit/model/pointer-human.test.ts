// Contract of the human pointer model and its wiring: duration from the person's fitted Fitts line, the path contract
// (t grows whole ms, last step exactly on the target, same seed same path), pace, robustness, the pace defaults per way
// and the computer helper's drag request.
// Owns: these checks. Never: Electron, the helpers or a real desktop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planMotion, seededRandom, type MotionOptions, type MotionStep } from '../../../src/shared/model/pointer-motion.ts';
import { DEFAULT_PACE, resolvePace } from '../../../src/shared/model/pointer-pace.ts';
import { clickPath, dragPath, flatSteps, wheelPath } from '../../../src/runtime/computer/motion.ts';

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;
const from = { x: 100, y: 100 };
const human = (D: number, W: number, extra: Partial<MotionOptions> = {}) => planMotion(from, { x: 100 + D, y: 100 }, { style: 'human', targetSize: W, ...extra });
const total = (steps: readonly MotionStep[]) => steps.at(-1)!.t;

test('duration follows the recorded hand: ~1.2 s for 300 px to a 24 px target, ~0.55 s for 60 px; a larger target is quicker', () => {
  const seeds = Array.from({ length: 101 }, (_, i) => i + 1);
  const d300 = median(seeds.map((seed) => total(human(300, 24, { seed }))));
  const d60 = median(seeds.map((seed) => total(human(60, 24, { seed }))));
  const d300big = median(seeds.map((seed) => total(human(300, 60, { seed }))));
  assert.ok(d300 > 1000 && d300 < 1450, `300 px / 24 px: ${d300} ms`);
  assert.ok(d60 > 400 && d60 < 750, `60 px / 24 px: ${d60} ms`);
  assert.ok(d300big < d300, 'a bigger target is reached sooner');
});

test('pace multiplies the duration (0.5 = twice as fast) and stays inside 0.25-4', () => {
  const at = (pace: number) => median(Array.from({ length: 41 }, (_, i) => total(human(300, 24, { seed: i + 1, pace }))));
  const one = at(1);
  assert.ok(Math.abs(at(0.5) / one - 0.5) < 0.06, `${at(0.5)} vs ${one}`);
  assert.ok(Math.abs(at(0.7) / one - 0.7) < 0.06);
  assert.ok(at(0.01) >= at(0.25) * 0.98, 'pace below 0.25 is clamped');
  assert.ok(at(100) <= at(4) * 1.02, 'pace above 4 is clamped');
});

test('path contract: whole growing ms, last step exactly on the target, same seed same path, other seed other path', () => {
  const to = { x: 523, y: 241 };
  for (let seed = 1; seed <= 40; seed++) {
    const steps = planMotion(from, to, { style: 'human', targetSize: 30, seed });
    assert.deepEqual({ x: steps.at(-1)!.x, y: steps.at(-1)!.y }, to);
    assert.ok(steps.every((s, i) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isInteger(s.t) && s.t > (steps[i - 1]?.t ?? 0)), `seed ${seed}`);
  }
  const a = planMotion(from, to, { style: 'human', targetSize: 30, seed: 9 });
  assert.deepEqual(a, planMotion(from, to, { style: 'human', targetSize: 30, seed: 9 }));
  assert.notDeepEqual(a, planMotion(from, to, { style: 'human', targetSize: 30, seed: 10 }));
});

test('edge cases: no distance, a tiny move, unknown start, bad pace and size never give NaN; a bad target throws', () => {
  assert.deepEqual(planMotion(from, from, { style: 'human' }), [{ x: 100, y: 100, t: 0 }]);
  const tiny = planMotion(from, { x: 102, y: 100 }, { style: 'human', seed: 3 });
  assert.deepEqual({ x: tiny.at(-1)!.x, y: tiny.at(-1)!.y }, { x: 102, y: 100 });
  assert.ok(total(tiny) < 400, `a 2 px move does not take the aiming intercept: ${total(tiny)} ms`);
  assert.deepEqual(planMotion({ x: NaN, y: 5 }, { x: 9, y: 9 }, { style: 'human' }), [{ x: 9, y: 9, t: 0 }]);
  const odd = planMotion(from, { x: 400, y: 300 }, { style: 'human', pace: NaN, targetSize: -5, stepMs: NaN, seed: NaN });
  assert.ok(odd.every((s) => Number.isFinite(s.x + s.y + s.t)));
  assert.throws(() => planMotion(from, { x: NaN, y: 0 }, { style: 'human' }), RangeError);
});

test('pace defaults: side browser and agent browser 1.0, computer 0.5; a given pace beats the default; junk falls back', () => {
  assert.equal(DEFAULT_PACE['side-browser'], 1);
  assert.equal(DEFAULT_PACE['agent-browser'], 1);
  assert.equal(DEFAULT_PACE.computer, 0.5);
  assert.equal(resolvePace('computer'), 0.5);
  assert.equal(resolvePace('computer', 0.7), 0.7);
  assert.equal(resolvePace.length, 2, 'one pace comes in: the setting – there is no second source');
  for (const junk of ['fast', NaN, 0, -3, Infinity, null]) assert.equal(resolvePace('side-browser', junk), 1, String(junk));
  assert.equal(resolvePace('computer', 0.01), 0.25);
  assert.equal(resolvePace('computer', 99), 4);
});

test('computer use clicks twice as fast as the recorded hand by default, about as quick as 0.3.25; the same call at pace 1 takes longer', (t) => {
  // Both arms draw the same random sequence: unpaired, about 1 run in 18 crossed the bound by chance.
  const random = t.mock.method(Math, 'random');
  const at = (extra: { pace?: number }) => (random.mock.mockImplementation(seededRandom(1)), median(Array.from({ length: 41 }, (_, i) => clickPath({ x: 100, y: 100 + i }, { x: 400, y: 100 + i }, 'human', { targetSize: 24, ...extra }).ms)));
  const byDefault = at({});
  const recorded = at({ pace: 1 });
  // dwell and press (~220 ms) do not scale, so 0.5 gives ~0.58 of pace 1 – the old default 0.7 gave ~0.75
  assert.ok(byDefault < recorded * 0.68, `${byDefault} vs ${recorded}`);
  assert.ok(byDefault > 600 && byDefault < 1100, `a 300 px click by default (0.3.25: ~870 ms): ${byDefault} ms`);
});

test('glide and instant do not change with pace or the new model (same request as before)', () => {
  const glide = clickPath({ x: 10, y: 10 }, { x: 300, y: 200 }, 'glide', { targetSize: 24 });
  assert.deepEqual(glide, clickPath({ x: 10, y: 10 }, { x: 300, y: 200 }, 'glide', { targetSize: 24, pace: 3 }));
  assert.ok(glide.ms < 600);
  const drag = dragPath({ x: 10, y: 10 }, { x: 300, y: 200 }, { x: 600, y: 400 }, 'glide');
  assert.equal(drag.args.downMs, 60);
  assert.equal(drag.args.settleMs, 60);
});

test('human drag request: held part from the recorded hand, helper pauses 0, ends exactly on the drop point, no step past it', () => {
  const planned = dragPath({ x: 50, y: 50 }, { x: 300, y: 200 }, { x: 700, y: 360 }, 'human', { pace: 1, targetSize: 60 });
  assert.equal(planned.args.end, 'drag');
  assert.equal(planned.args.downMs, 0);
  assert.equal(planned.args.settleMs, 0);
  const held = planned.args.drag!;
  assert.equal(held.length % 3, 0);
  assert.deepEqual(held.slice(-3, -1), [700, 360]);
  for (let i = 5; i < held.length; i += 3) assert.ok(held[i]! >= held[i - 3]!, 'wire time never falls');
  const holdMs = held.at(-1)!;
  assert.ok(holdMs > 700 && holdMs < 3500, `press to release ${holdMs} ms`);
  assert.equal(planned.ms, Math.round(planned.path.at(-1)!.t));
  // never beyond the drop point along the drag direction
  const ux = 400, uy = 160, len = Math.hypot(ux, uy);
  for (let i = 0; i < held.length; i += 3) assert.ok(((held[i]! - 300) * ux + (held[i + 1]! - 200) * uy) / len <= len + 1);
  // an explicit duration stretches the held part to that length
  const fixed = dragPath({ x: 50, y: 50 }, { x: 300, y: 200 }, { x: 700, y: 360 }, 'human', { durationMs: 900 });
  assert.equal(fixed.args.drag!.at(-1), 900);
});

test('wheel and flat wire steps keep their contract with a human approach', () => {
  const planned = wheelPath({ x: 10, y: 10 }, { x: 400, y: 300 }, 'human', 0, 3);
  assert.equal(planned.args.end, 'wheel');
  assert.deepEqual(planned.args.steps.slice(-3, -1), [400, 300]);
  const flat = flatSteps(human(800, 24, { seed: 5 }));
  assert.ok(flat.length / 3 <= 600);
});
