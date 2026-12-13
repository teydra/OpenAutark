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
import { renderList } from './personal-todo-view.ts';
import { pcIdentity, phoneDial, phoneKey, tunnelPair, until } from './rig.ts';

const member = { kind: 'person', person: { id: 'per_sampleone' }, allowedMethods: ['todos.list'] };

const writable = { ...member, allowedMethods: ['todos.list', 'tasks.finish'] };
const todo = (title: string, id = 'task_sailboat') => ({
  id, title, kind: 'todo', assigneeKind: 'human', status: 'open', steps: [], ledger: {},
});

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
  assert.deepEqual(await answer('todos.list', [todo('Paper sail')]), { limit: TODO_LIMIT });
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
  await after.desk.send({ id: fresh.id, result: [todo('Current')] });
  await second;
  const heard: unknown[] = [];
  before.channel.onMessage((frame) => heard.push(frame));
  await before.desk.send({ id: old.id, result: [todo('Stale')] });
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
      await before.answer('todos.list', [todo('Old')]);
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
      await after.answer('todos.list', [todo('Current')]);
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
  await answer('todos.list', [todo('Current')]);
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
  await answer('todos.list', [todo('New')]);
  await current;
  await desk.send({ id: call.id, result: [todo('Old')] });
  await old;
  assert.deepEqual(list.rows().map((row) => row.title), ['New']);
});

async function show(page: ReturnType<typeof renderList>, channel: Awaited<ReturnType<typeof channelPair>>,
  rows: unknown[], info = writable) {
  const load = page.view.load(channel.handle);
  await channel.answer('session.info', info);
  await channel.answer('todos.list', rows);
  await load;
}

test('only plain open personal rows render, with short labels and no unadvertised completion', async (t) => {
  const channel = await channelPair(t);
  const page = renderList();
  const hidden = todo('Hidden');
  const excluded = [
    { status: 'done' }, { status: 'waiting' }, { status: 'dropped' }, { kind: 'quest' },
    { assigneeKind: 'team' }, { assigneeKind: 'agent' }, { assigneeId: 'per_sampletwo' },
    { parentId: 'task_windmill' }, { steps: [hidden] }, { ledger: { plan: ['Fold'] } },
    { ledger: { checklist: [{ text: 'Fold' }] } }, { ledger: { item: { of: 'task_windmill', id: 'p1' } } },
    { widget: { type: 'checklist' } }, { widget: { type: 'form' } }, { at: Date.now() + 3 * 86_400_000 },
    { id: '' }, { title: '  ' },
  ];
  await show(page, channel, [
    ...excluded.map((change) => ({ ...hidden, ...change })),
    { ...todo('  Fold\n  ' + 'x'.repeat(100)), notes: 'Never displayed' },
  ], member);
  assert.deepEqual(page.shown(), ['Fold ' + 'x'.repeat(74) + '…']);
  assert.ok(page.control().box.disabled);
  await page.control().check();
  await page.view.finish(page.view.rows()[0]);
  await assert.rejects(channel.handle.call('tasks.finish' as never), /Unexpected read/);
  const barrier = channel.handle.call('session.info');
  await channel.answer('session.info', member);
  await barrier;
});

test('one check sends only done on the reading channel and removes just that row after confirmation', async (t) => {
  const channel = await channelPair(t);
  const page = renderList();
  const first = todo('Fold the sail');
  await show(page, channel, [first, first, todo('Paint the mast', 'task_paintpot')]);
  const { box, check } = page.control();
  assert.equal(box.disabled, false);
  assert.equal(box.checked, false);
  const row = page.view.rows()[0];
  await page.view.finish({ ...row, id: 'task_unlisted' });
  const pending = check();
  assert.ok(box.disabled);
  await check();
  await page.view.finish(row);
  assert.deepEqual(page.shown(), ['Fold the sail', 'Paint the mast']);
  assert.deepEqual(await channel.answer('tasks.finish', { ...first, status: 'done' }), { id: first.id, status: 'done' });
  await pending;
  assert.deepEqual(page.shown(), ['Paint the mast']);
  await page.view.finish(row);
  const barrier = channel.handle.call('session.info');
  await channel.answer('session.info', writable);
  await barrier;
});

test('refusal and mismatched confirmations restore the checkbox for retry', async (t) => {
  const channel = await channelPair(t);
  const page = renderList();
  const task = todo('Paint the mast');
  await show(page, channel, [task]);
  const { box, error, check } = page.control();
  for (const reply of [
    { error: { code: 'forbidden', message: 'Hidden server detail' } },
    { result: { ...task, id: 'task_unlisted', status: 'done' } },
    { result: task },
  ]) {
    const pending = check();
    const frame = await channel.next('tasks.finish');
    await channel.desk.send({ id: frame.id, ...reply });
    await pending;
    assert.deepEqual(page.shown(), [task.title]);
    assert.equal(box.disabled, false);
    assert.equal(box.checked, false);
    assert.match(error.textContent, /Try again/);
    assert.doesNotMatch(error.textContent, /Hidden/);
  }
  const retry = check();
  assert.equal(error.textContent, '');
  await channel.answer('tasks.finish', { ...task, status: 'done' });
  await retry;
  assert.deepEqual(page.shown(), []);
});

test('a late refusal cannot reset the next check on a reloaded list', async (t) => {
  const channel = await channelPair(t);
  const page = renderList();
  const task = todo('Fold the sail');
  await show(page, channel, [task]);
  const old = page.control().check();
  const call = await channel.next('tasks.finish');
  await show(page, channel, [task]);
  const { check, box, error } = page.control();
  const current = check();
  await channel.desk.send({ id: call.id, error: { code: 'forbidden', message: 'Refused' } });
  await old;
  assert.ok(box.disabled);
  assert.equal(error.textContent, '');
  await channel.answer('tasks.finish', { ...task, status: 'done' });
  await current;
  assert.deepEqual(page.shown(), []);
});

for (const same of [true, false]) {
  test('late completion cannot change a replacement login ' + (same ? 'for the same person' : 'for another person'), async (t) => {
    const before = await channelPair(t);
    const after = await channelPair(t);
    const page = renderList();
    const task = todo('Old sail');
    await show(page, before, [task]);
    const old = page.view.rows()[0];
    const pending = page.control().check();
    const call = await before.next('tasks.finish');
    before.credential.abort();
    assert.deepEqual(page.shown(), []);
    await show(page, after, [todo('New sail')], same ? writable : { ...writable, person: { id: 'per_sampletwo' } });
    await page.view.finish(old);
    let heard = false;
    before.channel.onMessage(() => { heard = true; });
    await before.desk.send({ id: call.id, result: { ...task, status: 'done' } });
    await Promise.all([pending, until(() => heard, Boolean, 'late completion')]);
    assert.deepEqual(page.shown(), ['New sail']);
    assert.equal(page.control().box.disabled, false);
    assert.equal(page.control().error.textContent, '');
    assert.deepEqual(after.sent, []);
    assert.deepEqual(before.sent, []);
  });
}
