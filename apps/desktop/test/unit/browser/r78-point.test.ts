// Round 78 C+D: a point at a step is inside the measured rectangle (right and bottom edges excluded), and the person's
// takeover during that measuring stops the click before it is sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../../../src/runtime/browser/batch.ts';
import type { PageLike } from '../../../src/runtime/browser/page.ts';

async function point(offset: { x: number; y: number }, takeOver = false) {
  let stopped = false;
  let clicks = 0;
  const element = {
    boundingBox: async () => { stopped = takeOver; return { x: 0, y: 0, width: 40, height: 30 }; },
    click: async () => { clicks++; },
  };
  const page = { isClosed: () => false, locator: () => element, waitForLoadState: async () => undefined } as unknown as PageLike;
  const result = await runSteps(page, [{ action: 'click', target: { ref: 'e1' }, offset }], {
    tab: 't1', timeoutMs: 1000, motion: 'instant', file: (path) => path, stop: () => (stopped ? 'The person took over.' : undefined),
  });
  return { clicks, done: result.done, failure: result.failure };
}

test('a point on the right or bottom edge is outside; the last inner pixel and the top-left edge are inside', async () => {
  for (const offset of [{ x: 40, y: 10 }, { x: 10, y: 30 }]) {
    const out = await point(offset);
    assert.deepEqual({ clicks: out.clicks, done: out.done }, { clicks: 0, done: 0 });
    assert.match(out.failure ?? '', /is outside the element \(40×30\)/);
  }
  for (const offset of [{ x: 39, y: 29 }, { x: 0, y: 0 }]) {
    const inside = await point(offset);
    assert.deepEqual({ clicks: inside.clicks, done: inside.done, failure: inside.failure }, { clicks: 1, done: 1, failure: undefined });
  }
});

test('the person taking over while the point is measured stops the click and is not counted', async () => {
  const out = await point({ x: 10, y: 10 }, true);
  assert.deepEqual({ clicks: out.clicks, done: out.done }, { clicks: 0, done: 0 });
  assert.match(out.failure ?? '', /The person took over\./);
});
