// Contract of the human pointer model and its wiring: duration from the person's fitted Fitts line, the path contract
// (t grows whole ms, last step exactly on the target, same seed same path), pace, robustness, the pace defaults per way
// and the computer helper's drag request.
// Owns: these checks. Never: Electron, the helpers or a real desktop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planMotion } from '../../../src/shared/model/pointer-motion.ts';
import { dragPath } from '../../../src/runtime/computer/motion.ts';
const from = { x: 100, y: 100 };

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
