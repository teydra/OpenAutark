import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playMovePath } from '../../../src/runtime/browser/motion.ts';

const path = [10, 20, 30, 40, 50].map((t) => ({ x: t, y: t / 2, t }));

function simulate(replies: number[], stalls: number[]) {
  let clock = 0;
  let active = false;
  const calls: number[] = [];
  return {
    calls,
    result: playMovePath(path, async (x) => {
      assert.equal(active, false, 'no second move in flight');
      active = true;
      calls.push(x);
      await Promise.resolve();
      clock += replies.shift() ?? 0;
      active = false;
    }, async (ms) => { clock += ms + (stalls.shift() ?? 0); }, () => clock),
  };
}

test('with prompt replies every planned sample is sent on time', async () => {
  const mock = simulate([2, 2, 2, 2, 2], []);
  assert.deepEqual(await mock.result, path);
  assert.deepEqual(mock.calls, [10, 20, 30, 40, 50]);
});

test('one stalled Playwright reply does not queue up all intervening moves', async () => {
  const mock = simulate([25_000], []);
  assert.deepEqual(mock.calls, []);
  assert.deepEqual(await mock.result, [path[0], { ...path[4], t: 25_010 }]);
  assert.deepEqual(mock.calls, [10, 50]);
});

test('if the timer itself wakes up late, dispatch the current sample, not the one it waited for', async () => {
  const mock = simulate([], [24]);
  assert.deepEqual(await mock.result, [{ ...path[2], t: 34 }, path[3], path[4]]);
  assert.deepEqual(mock.calls, [30, 40, 50]);
});
