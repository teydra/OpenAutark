import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from './rig.ts';
import { TestClient, fakeExtras, s1Table } from '../rpc/s1-helpers.ts';
import { boot } from '../integration/world.ts';
import { agent } from '../chat/harness.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { register as people } from '../../../src/runtime/rpc/handlers/people.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import type { WakeQueue } from '../../../src/runtime/contracts.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';

async function setup(t: TestContext) {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna');
  const direct = await anna.client.call<ConversationSummary>('chats.direct', { memberId: 'ag_research' });
  const calls: Parameters<WakeQueue['wake']>[] = [];
  const wake = r.wakes.wake.bind(r.wakes);
  r.wakes.wake = (...args) => { calls.push(args); return wake(...args); };
  return { ...r, anna, direct, calls };
}

test('fresh authenticated member sends reach only the immediate wake with runtime-only evidence', async (t) => {
  const { anna, direct, calls, chats, of } = await setup(t);
  const input = { conversationId: direct.id, body: 'Please check the release notes.', clientId: 'test-plain-1' };
  const msg = await anna.client.call<Message>('messages.send', input);
  assert.equal(msg.authorId, 'human', 'the caller sees their own view, not the canonical member id');
  assert.equal(chats.message(msg.id)?.authorId, anna.person.id);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], { memberId: anna.person.id, messageId: msg.id, messageSeq: chats.message(msg.id)?.seq });
  for (const value of [msg, chats.message(msg.id), of('message.created').find(m => m.id === msg.id), calls[0][0]]) {
    assert.ok(value);
    assert.ok(!JSON.stringify(value).includes('"memberId"'), 'no evidence field in persisted or public shapes');
  }
  assert.equal((await anna.client.call<Message>('messages.send', input)).id, msg.id);
  assert.equal(calls.length, 1, 'a deduplicated send is not another evidence source');
});

test('group immediate wakes carry evidence, but an unanswered group nudge does not', async (t) => {
  const { anna, calls, chats } = await setup(t);
  const group = chats.create({ agentIds: ['ag_manager', 'ag_research'], people: [anna.person.id], createdBy: 'human' });
  const msg = await anna.client.call<Message>('messages.send', { conversationId: group.id, body: 'Please check the release notes.' });
  assert.ok(calls.some(([wake]) => wake.reason === 'message'));
  assert.ok(calls.some(([wake]) => wake.reason === 'review'));
  for (const [wake, evidence] of calls) {
    assert.deepEqual(evidence, wake.reason === 'message' ? { memberId: anna.person.id, messageId: msg.id, messageSeq: chats.message(msg.id)?.seq } : undefined);
  }
  calls.length = 0;
  await anna.client.call('messages.send', {
    conversationId: group.id, body: 'Please check the dates.', mentions: ['ag_manager', 'ag_research'],
  });
  assert.deepEqual(calls.map(([wake, evidence]) => [wake.agentId, evidence?.memberId]), [
    ['ag_manager', anna.person.id], ['ag_research', anna.person.id],
  ]);
});

test('tokenless and insecure sessions, stored rows, nonplain and live delivery do not carry evidence', async (t) => {
  const { anna, calls, chats, direct, server, delivery, dispatcher } = await setup(t);
  const { tokenId: _token, ...tokenlessScope } = anna.scope;
  const tokenless = new TestClient(server, { ...tokenlessScope, secure: true });
  const insecure = new TestClient(server, { ...anna.scope, secure: false });
  const params = { conversationId: direct.id, body: 'Check the notes.' };
  await tokenless.call('messages.send', params);
  await insecure.call('messages.send', params);
  await anna.client.call('messages.send', { ...params, priority: 'important' });
  await anna.client.call('messages.send', { ...params, silent: true, mentions: ['ag_research'] });
  const fromStore = chats.send({ ...params, authorId: anna.person.id, authorKind: 'human', deliver: false });
  delivery.onMessage(chats.message(fromStore.id)!);
  dispatcher.active.push({ agentId: 'ag_research', runId: 'run_already_live', note: '', startedAt: 0 });
  await anna.client.call('messages.send', params);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(([, evidence]) => evidence === undefined));
});

test('a task thread and a message that answers a waiting task still wake without evidence', async (t) => {
  const { anna, calls, direct, services, tasks } = await setup(t);
  const task = tasks.create({ title: 'Release notes', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: anna.person.id });
  const room = threadOf(services, task.id);
  calls.length = 0;
  await anna.client.call('messages.send', { conversationId: room.id, body: 'Please check the dates.' });
  assert.ok(calls.length);
  assert.ok(calls.every(([wake, evidence]) => wake.taskId === task.id && evidence === undefined));
  tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: anna.person.id, why: 'Which date?' } }, 'ag_research');
  calls.length = 0;
  await anna.client.call('messages.send', { conversationId: direct.id, body: 'The date is May 2.' });
  assert.ok(calls.length);
  assert.ok(calls.every(([wake, evidence]) => wake.taskId === task.id && evidence === undefined));
});

test('named member RPC reaches the real run row, while an uncertified send stays unresolved', async t => {
  for (const secure of [true, false]) {
    await t.test(secure ? 'verified token session' : 'insecure token session', async () => {
      const w = boot({ agents: [agent('ag_reader', 'Reader')], brain: async () => ({ text: '<idle/>' }) });
      const { services, db, clock, bus } = w;
      services.catalog.list = () => { throw new Error('test router does not use catalog'); };
      const settings = services.settings.get.bind(services.settings);
      services.settings.get = () => ({ ...settings(), routing: { ...settings().routing, allowPaidFallback: true } });
      const svc = new PeopleService({ db, clock, bus, log: services.log, settings: services.settings, services: () => services });
      svc.ensureOwner();
      services.people = svc;
      const table = s1Table();
      people(table);
      const extras = fakeExtras();
      const server = new RpcServer({ services: () => services, extras: () => extras, table, log: services.log });
      try {
        const person = svc.save({ name: 'Anna' });
        const issued = svc.tokens.issue(person.id, 'Test browser');
        svc.joinedWith(person.id, { id: issued.deviceId, name: 'Test browser' });
        const scope = svc.authenticate(issued.token);
        assert.equal(scope?.kind, 'person');
        const client = new TestClient(server, { ...scope, secure });
        const chat = w.chats.create({ agentIds: ['ag_reader'], people: [person.id], createdBy: 'human' });
        await client.call('messages.send', { conversationId: chat.id, body: 'Please check the release notes.' });
        w.start();
        await w.settle();
        const runs = w.runs.list('ag_reader', 10);
        assert.equal(runs.length, 1);
        const runId = runs[0]!.id;
        const row = db.get<{ initiator_person_id: string | null }>('SELECT initiator_person_id FROM runs WHERE id = ?', [runId]);
        assert.equal(row?.initiator_person_id, secure ? person.id : null);
        assert.ok(!('initiatorPersonId' in w.runs.get(runId)!));
      } finally {
        w.crash();
        await w.dispatcher.stop();
        server.close();
        db.close();
      }
    });
  }
});
