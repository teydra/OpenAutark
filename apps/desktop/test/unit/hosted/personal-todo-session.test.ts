// Timing and failure tests over a real HostedLink and encrypted channel. The responding end
// controls each reply. The actual hosted pairing and member reader run in personal-todos.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSecure } from '../../../src/runtime/devices/channel.ts';
import { isCall, type CallFrame } from '../../../src/shared/link/index.ts';
import { HostedLink } from '../../../src/ui/hosted/link.ts';
import { personalTodoSession } from '../../../src/ui/hosted/personal-todo-session.ts';
import { createPersonalTodoProjection } from '../../../src/ui/lib/personal-todo-projection.ts';
import { TODO_LIMIT } from '../../../src/ui/lib/load.ts';
import { pcIdentity, phoneDial, phoneKey, tunnelPair, until } from './rig.ts';

const member = { kind: 'person', person: { id: 'per_sampleone' }, allowedMethods: ['todos.list'] };

async function channelPair(t: TestContext) {
  const pc = await pcIdentity();
  const key = await phoneKey();
  const pair = await tunnelPair();
  const accepted = acceptSecure(pair.runtime, pc, (pub) => Buffer.from(pub).equals(key.pub) ? 'dev_sample' : undefined);
  const channel = await phoneDial(pair.hosted, key, 'dev_sample', pc.publicKey);
  const desk = await accepted;
  const connection = {
    get channel() { return channel.closed ? undefined : channel; },
    awaitChannel: async () => assert.fail('A scoped read must never wait for another channel.'),
  };
  const link = new HostedLink(connection);
  link.attach(channel);
  channel.onClose(() => link.lost());
  t.after(() => channel.close());
  const credential = new AbortController();
  const reads = personalTodoSession({ get channel() { return connection.channel; }, link }, credential.signal);
  const handle = reads.acquire()!;
  assert.ok(handle);
  const sent: CallFrame[] = [];
  desk.onMessage((frame) => { if (isCall(frame)) sent.push(frame); });
  async function next(method: string) {
    const frame = await until(() => sent.shift(), Boolean, method, 1000);
    assert.equal(frame!.method, method);
    return frame!;
  }
  async function answer(method: string, result: unknown) {
    const frame = await next(method);
    await desk.send({ id: frame.id, result });
    return frame.params;
  }
  return { reads, handle, credential, channel, desk, next, answer, sent };
}

test('invalid, non-person and unadvertised sessions never reach the list', async (t) => {
  const { handle, answer, sent } = await channelPair(t);
  const list = createPersonalTodoProjection(() => {});
  for (const info of [null, { ...member, kind: 'device' }, { ...member, kind: 'owner' },
    { ...member, person: { id: 'human' } }, { ...member, allowedMethods: [] }]) {
    const pending = list.load(handle);
    await answer('session.info', info);
    await pending;
    assert.deepEqual(list.rows(), []);
    assert.deepEqual(sent, []);
  }
  await assert.rejects(handle.call('tasks.list' as never), /Unexpected read/);
});

test('server refusal after session.info leaves no previous rows', async (t) => {
  const { handle, answer, desk, next } = await channelPair(t);
  const list = createPersonalTodoProjection(() => {});
  const load = list.load(handle);
  await answer('session.info', member);
  assert.deepEqual(await answer('todos.list', [{ title: 'Paper sail' }]), { limit: TODO_LIMIT });
  await load;
  assert.equal(list.rows().length, 1);
  const again = list.load(handle);
  assert.deepEqual(list.rows(), []);
  await answer('session.info', member);
  const frame = await next('todos.list');
  await desk.send({ id: frame.id, error: { code: 'forbidden', message: 'Access ended.' } });
  await again;
  assert.deepEqual(list.rows(), []);
});

test('a disconnect while session.info is resolving prevents the follow-up read', async (t) => {
  const { channel, handle, reads, answer, sent } = await channelPair(t);
  const list = createPersonalTodoProjection(() => {});
  const loading = list.load(handle);
  channel.onMessage(() => channel.close()); // same frame, after HostedLink has taken the answer
  await answer('session.info', member);
  await loading;
  assert.deepEqual(sent, []);
  assert.equal(reads.acquire(), null);
  await assert.rejects(handle.call('todos.list'), /session ended/);
  assert.deepEqual(list.rows(), []);
});

test('previous login cannot publish or send again, even for the same person and matching RPC ids', async (t) => {
  const before = await channelPair(t);
  const after = await channelPair(t);
  const renders: string[][] = [];
  const list = createPersonalTodoProjection(() => { renders.push(list.rows().map((row) => row.title)); });
  const first = list.load(before.handle);
  await before.answer('session.info', member);
  const old = await before.next('todos.list');
  const pending = before.handle.call('session.info');
  const info = await before.next('session.info');
  const queued = Promise.resolve().then(() => before.handle.call('todos.list'));
  before.credential.abort(); // leave the channel alive to force real late replies
  await Promise.all([assert.rejects(pending, /session ended/), assert.rejects(queued, /session ended/), first]);
  assert.equal(before.reads.acquire(), null);
  const second = list.load(after.handle);
  await after.answer('session.info', member);
  const fresh = await after.next('todos.list');
  assert.equal(old.id, fresh.id);
  await after.desk.send({ id: fresh.id, result: [{ title: 'Current' }] });
  await second;
  const heard: unknown[] = [];
  before.channel.onMessage((frame) => heard.push(frame));
  await before.desk.send({ id: old.id, result: [{ title: 'Stale' }] });
  await before.desk.send({ id: info.id, result: member });
  await until(() => heard.length, (n) => n === 2, 'late replies');
  assert.deepEqual(before.sent, []);
  assert.deepEqual(renders.flat(), ['Current']);
  after.credential.abort();
  assert.deepEqual(renders.at(-1), [], 'synchronous clear');
});

for (const [account, replacement] of [
  ['different-account', { ...member, person: { id: 'per_bbbbbbbbbb' } }],
  ['same-account', member],
] as const) {
  for (const timing of ['pending identity', 'visible rows']) {
    test(`a queued load from a revoked login preserves ${timing} after ${account} replacement`, async (t) => {
      const before = await channelPair(t);
      const after = await channelPair(t);
      let renders = 0;
      const list = createPersonalTodoProjection(() => { renders++; });
      const first = list.load(before.handle);
      await before.answer('session.info', member);
      await before.answer('todos.list', [{ title: 'Old' }]);
      await first;

      const queued = async () => {
        const count = renders;
        await list.load(before.handle);
        assert.equal(renders, count, 'obsolete work must not trigger a render');
      };
      before.credential.abort();
      const loading = list.load(after.handle);
      const info = await after.next('session.info');
      if (timing === 'pending identity') await queued();
      await after.desk.send({ id: info.id, result: replacement });
      await after.answer('todos.list', [{ title: 'Current' }]);
      await loading;
      if (timing === 'visible rows') await queued();
      assert.deepEqual(list.rows().map((row) => row.title), ['Current']);
      assert.deepEqual(before.sent, []);
      assert.deepEqual(after.sent, []);
    });
  }
}

test('loading null clears visible rows immediately on sign-out', async (t) => {
  const { handle, answer } = await channelPair(t);
  const list = createPersonalTodoProjection(() => {});
  const loading = list.load(handle);
  await answer('session.info', member);
  await answer('todos.list', [{ title: 'Current' }]);
  await loading;
  assert.equal(list.rows().length, 1);
  const signedOut = list.load(null);
  assert.deepEqual(list.rows(), []);
  await signedOut;
});

test('two loads on one channel can finish in reverse order', async (t) => {
  const { handle, answer, next, desk } = await channelPair(t);
  const list = createPersonalTodoProjection(() => {});
  const old = list.load(handle);
  await answer('session.info', member);
  const call = await next('todos.list');
  const current = list.load(handle);
  await answer('session.info', member);
  await answer('todos.list', [{ title: 'New' }]);
  await current;
  await desk.send({ id: call.id, result: [{ title: 'Old' }] });
  await old;
  assert.deepEqual(list.rows().map((row) => row.title), ['New']);
});
