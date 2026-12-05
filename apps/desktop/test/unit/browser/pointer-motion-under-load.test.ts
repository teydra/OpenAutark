// The agent browser's pointer under load (Mika's measurement of the public 0.3.29, hosted Windows with 4 busy processes on
// 2 CPUs: 107-221 moves per click took 7.4-15.2 s instead of the planned 0.9-2.8 s, with gaps of 0.42-0.75 s).
// Through the public moveTo with a fake page, real timers and made-up coordinates only. The load is synthetic: every reply of
// the page takes 40-70 ms, the event loop is also blocked for a few ms after each reply (so timers wake late), and two replies
// stall for 150 ms. The way is fixed (Math.random is pinned: 132 steps, planned 1059 ms), so the numbers do not depend on chance.
// What this proves: the approach stays near its plan (at most 3 s) and no gap between two sent moves grows beyond 0.25 s.
// What it does not prove: real Chromium input latency, a real CPU shortage, or any other machine's absolute times.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveTo } from '../../../src/runtime/browser/motion.ts';

const REPLY_MS = [40, 70, 55, 45, 65];
const STALLS = new Set([25, 70]); // the 25th and 70th reply take 150 ms on top
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function loadedPage() {
  const sent: { x: number; y: number; at: number }[] = [];
  let inFlight = false;
  const page = {
    viewportSize: () => ({ width: 1000, height: 800 }),
    mouse: {
      move: async (x: number, y: number) => {
        assert.equal(inFlight, false, 'no second move while one is unanswered');
        inFlight = true;
        sent.push({ x, y, at: performance.now() });
        await wait(REPLY_MS[sent.length % REPLY_MS.length]! + (STALLS.has(sent.length) ? 150 : 0));
        const until = performance.now() + 6; // the busy machine: the loop is blocked, so the next timer wakes late
        while (performance.now() < until) { /* spin */ }
        inFlight = false;
      },
    },
  };
  const element = { scrollIntoViewIfNeeded: async () => undefined, boundingBox: async () => ({ x: 700, y: 500, width: 80, height: 40 }) };
  return { sent, page: page as never, element: element as never };
}

test('under load the approach stays within 3 s and no gap between two moves passes 0.25 s', async (t) => {
  t.mock.method(Math, 'random', () => 0.5);
  const load = loadedPage();
  const result = await moveTo(load.page, load.element, 'human');
  assert.ok(result);
  const sent = load.sent;
  assert.ok(sent.length >= 3, `moves were sent (${sent.length})`);
  const approach = sent.at(-1)!.at - sent[0]!.at;
  const gaps = sent.slice(1).map((move, i) => move.at - sent[i]!.at);
  const widest = Math.max(...gaps);
  t.diagnostic(`moves sent ${sent.length}, approach ${Math.round(approach)} ms, widest gap ${Math.round(widest)} ms`);
  assert.deepEqual([sent.at(-1)!.x, sent.at(-1)!.y], [result.x, result.y], 'the exact destination is the last move');
  assert.equal(result.path.length, sent.length, 'the returned path is what was sent');
  assert.ok(approach <= 3000, `approach ${Math.round(approach)} ms with ${sent.length} moves sent (plan: 1059 ms, 132 steps)`);
  assert.ok(widest <= 250, `widest gap ${Math.round(widest)} ms`);
});
