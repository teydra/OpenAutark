// remote/shown.ts: a list that got lost on the way is sent again – with the next change, and when an Accept of the older row is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShownRequests, type ShownDeps } from '../../../src/runtime/remote/shown.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

test('a lost list goes out again with the next change, and to the device whose Accept was of an older row', async () => {
  const calls: unknown[] = [];
  const handlers = new Map<string, (params: unknown, from: string) => Promise<unknown>>();
  let lost = true;
  const shown = new ShownRequests({
    mesh: {
      register: (method: string, handler: (params: unknown, from: string) => Promise<unknown>) => { handlers.set(method, handler); },
      call: async (_device: string, method: string, params: unknown) => { calls.push([method, params]); if (lost) throw new Error('timeout'); },
      list: () => [{ id: 'pc-b', kind: 'pc', status: 'online' }],
    },
    bus: { on: () => () => undefined }, now: () => 1, timers: { set: () => 0, clear: () => undefined },
    own: () => [], mayShow: () => true, changed: () => undefined, log: { warn: () => undefined },
    decide: () => { throw new WorkforceError('conflict', 'Who joins has changed.'); },
  } as unknown as ShownDeps);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  shown.send();
  await settle();
  assert.equal(calls.length, 1);
  lost = false;
  shown.send();
  await settle();
  assert.equal(calls.length, 2, 'the same list again: the first never arrived');
  shown.send();
  await settle();
  assert.equal(calls.length, 2, 'it has this one');
  const decide = [...handlers].find(([method]) => /decide/i.test(method))![1];
  await assert.rejects(() => decide({ id: 'rr_0123456789abcdef', accept: true, as: 'new:Old' }, 'pc-b'), /has changed/);
  await settle();
  assert.equal(calls.length, 3, 'the refused device gets the list as it is now');
  shown.stop();
});
