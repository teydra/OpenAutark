// The held strokes of the recorded hand (drag and swipe): seeded paths, exact end points, pace, a drop that is never left.
// Owns: these checks. Never: input, a page or the helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planDrag, planSwipe, type HoldOptions } from '../../../src/shared/model/hold-human.ts';
import type { Pt, Step } from '../../../src/shared/model/pointer-human.ts';

const from = { x: 21, y: 70 }, to = { x: 560, y: 265 };
const drag = (options: HoldOptions) => planDrag(from, to, options);
const swipe = (options: HoldOptions) => planSwipe(from, { x: 3, y: 4 }, 450, options);

function verify(path: readonly Step[], endpoint: Pt) {
  assert.ok(path.length > 0);
  let previous = -1;
  for (const { x, y, t } of path) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(Number.isInteger(t) && t > previous, 'timestamps must be strictly increasing integer ms');
    previous = t;
  }
  assert.deepEqual(path.at(-1), { ...endpoint, t: previous });
}

const cases: [string, (options: HoldOptions) => Step[], Pt][] = [['drag', drag, to], ['swipe', swipe, { x: 291, y: 430 }]];
for (const [name, plan, expected] of cases) {
  test(name + ': seeded path and exact endpoint', () => {
    const path = plan({ seed: 18 });
    assert.deepEqual(path, plan({ seed: 18 }));
    assert.notDeepEqual(path, plan({ seed: 23 }));
    verify(path, expected);
    if (name === 'swipe') assert.deepEqual(path, planSwipe(from, [3, 4], 450, { seed: 18 }));
  });

  test(name + ': pace rescales the whole duration and changes sampling count', () => {
    const reference = plan({ seed: 18, stepMs: 8 });
    const fast = plan({ seed: 18, stepMs: 8, pace: .5 });
    assert.ok(Math.abs(reference.at(-1)!.t * .5 - fast.at(-1)!.t) <= 1);
    assert.ok(fast.length < reference.length);
    verify(fast, expected);
  });

  test(name + ': nonfinite options fall back; coarse sampling is still ordered', () => {
    assert.deepEqual(plan({ pace: NaN, stepMs: Infinity, targetSize: NaN, seed: Infinity }), plan({}));
    verify(plan({ stepMs: 9999, pace: .25 }), expected);
  });
}

test('drag: stationary pickup, progress never reverses or overshoots, and the drop is retained after entry', () => {
  const targetRect = { x: to.x - 17, y: to.y - 8, width: 18, height: 13 };
  const inside = (p: Pt) => p.x >= 543 && p.x <= 561 && p.y >= 257 && p.y <= 270;
  const progress = (p: Pt) => (p.x - from.x) * (to.x - from.x) + (p.y - from.y) * (to.y - from.y);
  for (let seed = 1; seed <= 20; seed++) {
    const path = drag({ seed, targetRect });
    verify(path, to);
    assert.deepEqual(path[0], { ...from, t: path[0]!.t });
    assert.ok(path[0]!.t > 0);
    let entered = false, prev = 0;
    for (const p of path) {
      assert.ok(progress(p) + 1e-7 >= prev && progress(p) <= progress(to) + 1e-7);
      prev = progress(p);
      if (entered) assert.ok(inside(p), 'path must not leave the drop rectangle');
      entered ||= inside(p);
    }
  }
  assert.throws(() => drag({ targetRect: { ...targetRect, width: 1 } }), RangeError);
});

test('zero, sub-pixel and very short travel', () => {
  assert.deepEqual(planDrag(from, from), [{ ...from, t: 0 }]);
  assert.deepEqual(planSwipe(from, { x: 0, y: 0 }, 0), [{ ...from, t: 0 }]);
  assert.deepEqual(planSwipe(from, { x: 1, y: 0 }, .25), [{ x: 21.25, y: 70, t: 0 }]);
  verify(planDrag(from, { x: 22, y: 70 }, { stepMs: 0, pace: .25 }), { x: 22, y: 70 });
  verify(planSwipe(from, { x: 1, y: 0 }, 1, { stepMs: 0, pace: .25 }), { x: 22, y: 70 });
});

test('drag known endpoint jumps from unknown start; swipe cannot infer an endpoint from invalid input', () => {
  assert.deepEqual(planDrag({ x: NaN, y: 0 }, to), [{ ...to, t: 0 }]);
  assert.throws(() => planDrag(from, { x: NaN, y: 0 }), RangeError);
  assert.throws(() => planSwipe({ x: NaN, y: 0 }, { x: 1, y: 0 }, 50), RangeError);
  assert.throws(() => planSwipe(from, { x: 1, y: 0 }, NaN), RangeError);
  assert.throws(() => planSwipe(from, { x: NaN, y: 0 }, 50), RangeError);
  assert.throws(() => planSwipe(from, { x: 0, y: 0 }, 50), RangeError);
});

test('swipe retains measured terminal travel over its final 40 ms', () => {
  const paths = Array.from({ length: 16 }, (_, seed) => swipe({ seed }));
  assert.ok(paths.some((path) => {
    const last = path.at(-1)!, prior = path.find((p) => p.t === last.t - 40);
    assert.ok(prior, 'explicit release-window anchor');
    return Math.hypot(last.x - prior.x, last.y - prior.y) > 1;
  }));
});
