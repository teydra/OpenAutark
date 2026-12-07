import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveTo } from '../../../src/runtime/browser/motion.ts';

// Through the public moveTo, with a fake page: made-up coordinates only. Real timers, so the stall is real (about half a second).
function fakes(firstReplyMs: number) {
  const moves: { x: number; y: number }[] = [];
  const page = {
    viewportSize: () => ({ width: 1000, height: 800 }),
    mouse: {
      move: async (x: number, y: number) => {
        moves.push({ x, y });
        if (moves.length === 1 && firstReplyMs > 0) await new Promise((resolve) => setTimeout(resolve, firstReplyMs));
      },
    },
  };
  const element = {
    scrollIntoViewIfNeeded: async () => undefined,
    boundingBox: async () => ({ x: 700, y: 500, width: 80, height: 40 }),
  };
  return { moves, page: page as never, element: element as never };
}

test('a stalled first reply does not make the page replay the whole past path (no backlog of stale moves)', async () => {
  const control = fakes(0);
  const planned = await moveTo(control.page, control.element, 'glide');
  assert.ok(planned && control.moves.length > 5, `without a stall every sample is sent (${control.moves.length})`);

  const stalled = fakes(600);
  const result = await moveTo(stalled.page, stalled.element, 'glide');
  assert.ok(result);
  assert.deepEqual(stalled.moves.at(-1), { x: result.x, y: result.y }, 'the exact destination is always sent');
  assert.ok(stalled.moves.length <= 3, `after a 600 ms stall the stale samples are skipped, not replayed: ${stalled.moves.length} moves sent`);
  assert.equal(result.path.length, stalled.moves.length, 'the returned path is what was sent, so the viewer does not replay the stall');
});
