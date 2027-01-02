// B-055 Q8: named cursors over a live view (ui/workspace/pointer-overlay.ts) – the surface of a
// chat's browser and of an agent's own, which pointers a view draws (its surface's, live, never the
// person's own), a page point mapped onto the letterboxed picture, a move replayed along the motion
// model's path (shared/model/pointer-motion.ts planMotion) with the AI cursor's lean, an agent's jump drawn as a glide
// from where its cursor is (B-081), and the person's own pointer throttled to about 8 reports a second (the newest position wins).
// Owns: these assertions. Never: a DOM, a runtime or a real timer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planMotion } from '../../../src/shared/model/pointer-motion.ts';
import { POINTER_TTL_MS, type PointerPoint } from '../../../src/shared/model/pointers.ts';
import { createPointerReporter, drawnAt, drawnPath, pagePointInView, pathMs, positionAt, shownPointers, viewSurface } from '../../../src/ui/workspace/pointer-overlay.ts';

const at = (actor: PointerPoint['actor'], x: number, y: number, when: number, surface = 'chat:c1/t1'): PointerPoint => ({ surface, actor, x, y, at: when });

test('a page point lies on the letterboxed picture (CSS px of the page → px in the view)', () => {
  const frame = { width: 1280, height: 800 };
  const view = { left: 100, top: 50, width: 700, height: 500 };
  // the picture box is the view; contain: 700 × 437.5, 31.25 px bars above and below
  assert.deepEqual(pagePointInView(0, 0, frame, view, view), { left: 0, top: 31.25 });
  assert.deepEqual(pagePointInView(1280, 800, frame, view, view), { left: 700, top: 468.75 });
  assert.deepEqual(pagePointInView(640, 400, frame, { left: 150, top: 60, width: 320, height: 200 }, view), { left: 210, top: 110 }, 'a smaller picture inside the view');
  assert.equal(pagePointInView(1, 1, { width: 0, height: 0 }, view, view), undefined);
});

test("the person's pointer: the first move at once, then at most one report per 125 ms, the newest wins", () => {
  let now = 0;
  const sent: Array<{ x: number; y: number }> = [];
  const clock: { timer: { run: () => void; at: number } | null } = { timer: null };
  const reporter = createPointerReporter({
    send: (point) => sent.push(point), now: () => now,
    set: (run, ms) => { clock.timer = { run, at: now + ms }; return clock.timer; }, clear: () => { clock.timer = null; },
  });
  reporter.move({ x: 1, y: 1 });
  assert.deepEqual(sent, [{ x: 1, y: 1 }]);
  now = 20; reporter.move({ x: 2, y: 2 });
  now = 60; reporter.move({ x: 3, y: 3 });
  assert.equal(sent.length, 1, 'held back');
  assert.equal(clock.timer?.at, 125, 'one trailing timer');
  now = 125; clock.timer?.run();
  assert.deepEqual(sent.at(-1), { x: 3, y: 3 }, 'the newest position');
  now = 400; reporter.move({ x: 4, y: 4 });
  assert.deepEqual(sent.at(-1), { x: 4, y: 4 }, 'after a pause: at once again');
  now = 410; reporter.move({ x: 5, y: 5 });
  reporter.stop();
  assert.equal(clock.timer, null, 'stopped: nothing pending');
  assert.equal(sent.length, 3);
  // about 8 a second at most over a steady stream of moves
  const many: number[] = [];
  let clockNow = 0;
  const queued: { run: (() => void) | null; due: number } = { run: null, due: 0 };
  const steady = createPointerReporter({ send: () => many.push(clockNow), now: () => clockNow, set: (run, ms) => { queued.run = run; queued.due = clockNow + ms; return 1; }, clear: () => { queued.run = null; } });
  for (clockNow = 0; clockNow <= 1000; clockNow += 10) {
    const run = queued.run;
    if (run && clockNow >= queued.due) { queued.run = null; run(); }
    steady.move({ x: clockNow, y: 0 });
  }
  assert.ok(many.length <= 9, `${many.length} reports in one second`);
});
