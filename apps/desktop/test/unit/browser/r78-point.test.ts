// Round 78 D: the person's takeover while the point of a step is measured stops the click before it is sent.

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

test('the person taking over while the point is measured stops the click and is not counted', async () => {
  const out = await point({ x: 10, y: 10 }, true);
  assert.deepEqual({ clicks: out.clicks, done: out.done }, { clicks: 0, done: 0 });
  assert.match(out.failure ?? '', /The person took over\./);
});
