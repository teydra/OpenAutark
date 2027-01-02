// The task watch in the person's window and on a paired phone. Stopping one never stops a task or touches a sibling.
// Owns: these RPC assertions. Never: real accounts, files watched on the PC or outside traffic.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TaskView, WatchSource } from '../../../src/shared/model/tasks.ts';
import { HOOK_PATH, newHookToken } from '../../../src/runtime/waits/on/hook.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from './s1-helpers.ts';

function setup(t: { after(fn: () => void): void }) {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const make = (on: WatchSource) => {
    const since = f.clock.now();
    const { id } = f.tasks.create({ title: 'Changes', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human',
      at: since + 600_000, watch: { since, on } });
    return { id, rev: f.tasks.get(id)!.rev, since };
  };
  return { ...f, make, owner: new TestClient(f.server, OWNER), phone: new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', secure: true }) };
}

test('stop only this watch, not its task, schedule, turn or sibling', async (t) => {
  const f = setup(t);
  const a = f.make({ folder: '/reports' });
  const b = f.make({ mail: { subject: 'Report' } });
  const waits = new Waits(f.services as never);
  const watching = () => (['folder', 'mail'] as const).flatMap((kind) => waits.watching(kind).map((wait) => wait.taskId));
  assert.deepEqual(watching(), [a.id, b.id]);
  const before = f.tasks.get(a.id)!;
  const stopped = await f.phone.call<TaskView>('tasks.stopWatch', a);
  assert.equal(stopped.ledger.watch, undefined);
  assert.equal(stopped.status, before.status);
  assert.equal(stopped.at, before.at);
  assert.equal(stopped.assigneeId, before.assigneeId);
  assert.deepEqual(f.dispatcher.interrupts, []);
  assert.deepEqual(watching(), [b.id]);
  assert.equal((await f.owner.request('tasks.stopWatch', a)).error?.code, 'conflict');
});

test('only the person or a secure paired device can ask for the local hook address and remove its watch', async (t) => {
  const f = setup(t);
  const ref = f.make({ hook: newHookToken() });
  for (const scope of [PHONE, { kind: 'owner' } as const]) {
    const other = new TestClient(f.server, scope);
    for (const method of ['tasks.watchUrl', 'tasks.stopWatch']) assert.ok((await other.request(method, ref)).error);
  }
  for (const client of [f.owner, f.phone]) {
    const { url } = await client.call<{ url: string }>('tasks.watchUrl', ref);
    const parsed = new URL(url);
    assert.equal(parsed.hostname, '127.0.0.1');
    assert.equal(HOOK_PATH.exec(parsed.pathname)?.[1], ref.id);
  }
  await f.owner.call('tasks.stopWatch', ref);
  assert.ok((await f.phone.request('tasks.watchUrl', ref)).error);
});

test('stale controls cannot stop or reveal a replacement, even on the same task', async (t) => {
  const f = setup(t);
  const ref = f.make({ page: 'https://example.org/' });
  assert.equal((await f.owner.request('tasks.watchUrl', ref)).error?.code, 'bad_request');
  const next = f.tasks.update(ref.id, { watch: { since: ref.since + 1, on: { hook: newHookToken() } } }, 'ag_ava');
  for (const method of ['tasks.stopWatch', 'tasks.watchUrl']) {
    for (const stale of [{ ...ref, rev: next.rev }, { ...ref, since: ref.since + 1 }]) {
      assert.equal((await f.owner.request(method, stale)).error?.code, 'conflict');
    }
    assert.equal((await f.owner.request(method, { id: ref.id })).error?.code, 'bad_request');
  }
  assert.ok(f.tasks.get(ref.id)?.ledger.watch);
});
