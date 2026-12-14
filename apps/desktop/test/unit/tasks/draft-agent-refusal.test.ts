// A line in the draft state (tasks/draft.ts) is the person's own words, not work: no agent reads it, changes it, ends it, makes
// a room for it or puts a quest around it – the one check is TaskService.get / require (service.ts), and only the person's own
// handlers (and the sync's emit) ask for drafts. Review MUST 6 of PR #710 made real: each assertion is one way an agent got at it.
// Owns: these assertions only. Never: how a draft is written (draft-line.test.ts) or synced (devices/sync-draft-line.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { writeDraft } from '../../../src/runtime/tasks/draft.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { register as taskCenter } from '../../../src/runtime/rpc/handlers/task-center.ts';
import { settle as flush, TestClient } from '../rpc/s1-helpers.ts';
import { pid } from './draft-id.ts';
import { peopleRig } from '../people/rig.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/index.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { FakeNumbers, OWNER, link, makePc, Net, settle } from '../devices/sync-net.ts';

const WORDS = 'Call the tax office about the late letter';
const gone = (error: { code?: string }) => error.code === 'not_found';

type PersonScope = Extract<ClientScope, { kind: 'person' }>;

async function rig(t: { after: (fn: () => void) => void }) {
  const r = peopleRig({ modules: [taskCenter] });
  t.after(r.cleanup);
  const services = r.services as RuntimeServices;
  services.runs = { item: () => undefined } as never;
  const draft = (clientId: string, by = HUMAN_ID) => writeDraft(services, { clientId, taskId: pid(clientId), text: WORDS, seq: 1 }, by).id;
  const id = draft('dr1');
  const chat = r.chats.create({ agentIds: ['ag_research'], createdBy: HUMAN_ID });
  const ctx: ToolContext = { agent: services.org.get('ag_research')!, runId: 'run_1', conversationId: chat.id, mode: 'general', services, signal: new AbortController().signal, status: () => {} };
  const tool = (name: string, args: Record<string, unknown>) => taskTools.find((entry) => entry.name === name)!.run(args as never, ctx);
  const agentWf = new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' }); // an agent's wf (owner scope of an agent, not the person)
  const token = new TestClient(r.server, { kind: 'owner' }); // runtime.json's token: owner scope without the person

  const phone = new TestClient(r.server, { kind: 'device', deviceId: 'dev_phone' });
  return { ...r, services, id, draft, ctx, tool, agentWf, token, phone, chat, row: () => r.tasks.get(id, { drafts: true })! };
}

test('the service: a draft is "not found" for get and every write unless the caller asks for drafts', async (t) => {
  const r = await rig(t);
  assert.equal(r.tasks.get(r.id), undefined, 'get answers nothing for a draft');
  assert.equal(r.tasks.get(r.id, { drafts: true })?.status, 'draft', 'the person\'s own handlers and the sync ask for it');
  const before = r.row().rev;
  assert.throws(() => r.tasks.update(r.id, { title: 'mine now' }, 'ag_research'), gone);
  assert.throws(() => r.tasks.finish(r.id, { status: 'done', summary: 'done' }, 'ag_research'), gone);
  assert.throws(() => r.tasks.remove(r.id, 'ag_research'), gone);
  assert.throws(() => r.tasks.pause(r.id, 'ag_research'), gone);
  assert.throws(() => r.tasks.undo(r.id, 'ag_research'), gone);
  await assert.rejects(r.tasks.give(r.id, 'ag_research', 'ag_research'), gone);
  assert.equal(r.row().rev, before, 'the row did not move');
  assert.equal(r.row().status, 'draft');
  assert.equal(r.tasks.list({}).some((task) => task.id === r.id), false, 'no status: the lists leave it out');
});

test('agent tools: tasks.list {id}, tasks.update, tasks.remind and tasks.add {quest, after} name no draft – "no quest or to-do"', async (t) => {
  const r = await rig(t);
  const missing = /No quest or to-do/;
  await assert.rejects(r.tool('tasks.list', { id: r.id }), missing);
  await assert.rejects(r.tool('tasks.update', { id: r.id, title: 'mine now' }), missing);
  await assert.rejects(r.tool('tasks.update', { id: r.id, status: 'done', summary: 'done' }), missing);
  await assert.rejects(r.tool('tasks.remind', { about: r.id, text: 'look again', at: 'in 2h' }), missing);
  await assert.rejects(r.tool('tasks.add', { title: 'part of it', quest: r.id }), missing);
  await assert.rejects(r.tool('tasks.add', { title: 'after it', after: [r.id] }), missing);
  assert.equal(r.row().title, WORDS);
  assert.equal(r.row().status, 'draft');
  const found = (await r.tool('tasks.list', { who: 'all', search: 'tax office' })).content.map((part) => (part as { text?: string }).text).join('\n');
  assert.ok(!found.includes(r.id) && !found.includes('tax office'), 'a search finds no draft');
});

test('agent calls over the RPC (wf, token): tasks.get, update, give, finish, delete refuse a draft; tasks.list {status:[draft]} lists none', async (t) => {
  const r = await rig(t);
  const other = r.tasks.create({ title: 'a real task', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: HUMAN_ID });
  for (const [name, client] of [['wf', r.agentWf], ['token', r.token]] as const) {
    const refuse = (method: string, params: unknown) => assert.rejects(client.call(method, params), gone, `${name} ${method}`);
    await refuse('tasks.get', { id: r.id });
    await refuse('tasks.update', { id: r.id, patch: { title: 'mine now' } });
    await refuse('tasks.give', { id: r.id, to: 'ag_research' });
    await refuse('tasks.finish', { id: r.id, status: 'done', note: 'done' });
    await refuse('tasks.delete', { id: r.id });
    assert.deepEqual(await client.call('tasks.list', { status: ['draft'] }), [], `${name}: status draft lists nothing (and is never "no status")`);
    assert.deepEqual((await client.call<TaskView[]>('tasks.list', { status: ['draft', 'open'] })).map((task) => task.id), [other.id], `${name}: the open task only`);
    assert.ok(!(await client.call<TaskView[]>('tasks.list', {})).some((task) => task.id === r.id));
  }
  assert.equal(r.row().status, 'draft');
  assert.equal(r.row().rev, 0, 'untouched');
});

test('chats.thread makes no room for a draft – for an agent, the person and a colleague – and threadOf says not_found', async (t) => {
  const r = await rig(t);
  const anna = await r.join('Anna');
  const own = r.draft('dr-anna', anna.person.id);
  const rooms = () => r.db.all<{ id: string }>('SELECT id FROM conversations WHERE id IN (?, ?)', [r.id, own]);
  await assert.rejects(r.agentWf.call('chats.thread', { taskId: r.id }), gone);
  await assert.rejects(r.token.call('chats.thread', { taskId: r.id }), gone);
  await assert.rejects(r.owner.call('chats.thread', { taskId: r.id }), gone, 'a draft has no room, also for the person');
  await assert.rejects(anna.client.call('chats.thread', { taskId: own }), gone, 'also her own');
  assert.throws(() => threadOf(r.services as never, r.id), gone);
  assert.throws(() => threadOf(r.services as never, own, 'ag_research'), gone);
  assert.deepEqual(rooms(), [], 'no conversation row was made');
});

test('the person: tasks.get, tasks.list {status:[draft]} and tasks.delete work on a draft – on the desktop session and on the phone', async (t) => {
  const r = await rig(t);
  let n = 0;
  for (const client of [r.owner, r.phone]) {
    const id = r.draft(`dr-person-${n++}`);
    assert.equal((await client.call<TaskView>('tasks.get', { id })).status, 'draft');
    assert.ok((await client.call<TaskView[]>('tasks.list', { status: ['draft'] })).some((task) => task.id === id));
    assert.ok(!(await client.call<TaskView[]>('tasks.list', {})).some((task) => task.id === id), 'no status: still hidden');
    assert.deepEqual(await client.call('tasks.delete', { id }), { ok: true });
    assert.equal(r.tasks.get(id, { drafts: true }), undefined, 'the row is gone');
  }
});

test('a person of the organisation reads only their own draft – another colleague and a CEO never do', async (t) => {
  const r = await rig(t);
  const anna = await r.join('Anna');
  const ben = await r.join('Ben');
  const boss = await r.join('Boss');
  await r.owner.call('people.save', { id: boss.person.id, role: 'ceo' });
  const ceo = new TestClient(r.server, { ...(r.service.authenticate(boss.token) as PersonScope), secure: true });
  const own = (await anna.client.call<AddLineResult>('tasks.addLine', { draft: true, clientId: 'anna-1', taskId: pid('anna1'), text: 'my private note', from: 'phone' })).tasks[0];
  assert.equal(own.status, 'draft');
  assert.equal((await anna.client.call<TaskView>('tasks.get', { id: own.id })).id, own.id, 'her own');
  assert.deepEqual((await anna.client.call<TaskView[]>('tasks.list', { status: ['draft'] })).map((task) => task.id), [own.id]);
  assert.deepEqual((await anna.client.call<TaskView[]>('tasks.list', {})).map((task) => task.id), [], 'no status: hidden for her too');
  for (const other of [ben.client, ceo]) {
    await assert.rejects(other.call('tasks.get', { id: own.id }), gone);
    await assert.rejects(other.call('tasks.get', { id: r.id }), gone, 'the owner\'s draft');
    assert.deepEqual(await other.call('tasks.list', { status: ['draft'] }), [], 'neither hers nor the owner\'s');
  }
  await assert.rejects(anna.client.call('tasks.update', { id: own.id, patch: { title: 'x' } }), gone, 'a colleague\'s update never takes a draft either');
  assert.equal(r.tasks.get(own.id, { drafts: true })?.title, 'my private note');
});

test('the sync still shows a synced draft: the receiving PC emits task.upserted for it (tables.ts asks for drafts)', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();
  const id = (await addLine(a.h.services as Parameters<typeof addLine>[0], { draft: true, clientId: 'd1', taskId: pid('d1'), text: 'half a thought' }, 'human')).tasks[0].id;
  await settle();
  assert.equal(b.h.tasks.get(id), undefined, 'an agent on that PC reads nothing of it');
  assert.equal(b.h.tasks.get(id, { drafts: true })?.status, 'draft');
  assert.ok(b.h.of('task.upserted').some((task) => task.id === id && task.status === 'draft'), 'the Tasks card hears it');
});

test('only a person can write or send a draft line through the owner door', async (t) => {
  const r = await rig(t);
  for (const client of [r.agentWf, r.token]) {
    const line = { taskId: r.id, clientId: 'dr1', text: 'Not my words' };
    for (const params of [{ ...line, draft: true }, line, { taskId: r.id, clientId: 'dr1' }]) {
      await assert.rejects(client.call('tasks.addLine', params), { code: 'forbidden' });
    }
  }
  assert.equal(r.row().rev, 0);
  const sent = await r.phone.call<AddLineResult>('tasks.addLine', { clientId: 'dr1', taskId: r.id, text: WORDS });
  assert.equal(sent.tasks[0].status, 'open');
});

test('owner and paired phone never read or delete a colleague’s draft', async (t) => {
  const r = await rig(t);
  const writer = await r.join('Writer');
  const id = r.draft('other', writer.person.id);
  for (const client of [r.owner, r.phone]) {
    await assert.rejects(client.call('tasks.get', { id }), gone);
    assert.deepEqual((await client.call<TaskView[]>('tasks.list', { status: ['draft'] })).map(task => task.id), [r.id]);
    await assert.rejects(client.call('tasks.delete', { id }), gone);
    await assert.rejects(client.call('tasks.addLine', { clientId: 'other', taskId: id, text: 'Wrong' }), { code: 'conflict' });
  }
  assert.equal((await writer.client.call<TaskView>('tasks.get', { id })).status, 'draft');
});

test('both event paths show drafts only to the writer, sent work still reaches other subscribers', async (t) => {
  const r = await rig(t);
  const writer = await r.join('Writer');
  const boss = await r.join('Director');
  await r.owner.call('people.save', { id: boss.person.id, role: 'ceo' });
  const ceo = new TestClient(r.server, { ...(r.service.authenticate(boss.token) as PersonScope), secure: true });
  const clients = [r.owner, r.phone, r.token, r.agentWf, writer.client, ceo];
  for (const client of clients) await client.call('events.subscribe', { topics: ['tasks'] });
  const first = r.draft('first');
  const second = r.draft('second', writer.person.id);
  await flush();
  const ids = (client: TestClient) => client.events('task.upserted').map(event => (event.data as TaskView).id);
  assert.deepEqual(clients.map(ids), [[first], [first], [], [], [second], []]);
  await r.owner.call('tasks.delete', { id: r.id });
  await flush();
  assert.deepEqual(clients.map(client => client.events('task.removed').length), [1, 1, 0, 0, 0, 0]);
  await r.owner.call('tasks.addLine', { clientId: 'first', taskId: first, text: 'Shared now' });
  for (const client of [r.token, r.agentWf]) assert.deepEqual([...new Set(ids(client))], [first]);
});

test('a different CEO’s linked phone has company access, not this device user’s draft identity', async t => {
  const r = await rig(t);
  const numbers = new FakeNumbers(r.bus, { user: OWNER.n, device: 1 });
  numbers.know({ list: 'users', entry: OWNER });
  numbers.know({ list: 'users', entry: { ...OWNER, n: 2, ref: 'per_director' } });
  const deviceId = 'dev_otherphone';
  const key = 'phone_test_key';
  numbers.know({ list: 'devices', entry: { n: 2, user: 2, kind: 'phone', key, name: 'Other', addedAt: 1, commOnly: false } });
  new DevicesRepo(r.db).upsert({ id: deviceId, kind: 'phone', name: 'Other', role: 'client', self: false,
    publicKey: key, fingerprint: 'test', addresses: [], caps: {}, status: 'online', pairedAt: 1 });
  const scope = phoneScope({ db: r.db, numbers: () => numbers }, deviceId)!;
  assert.equal(scope.kind, 'device');
  const phone = new TestClient(r.server, scope);
  await phone.call('events.subscribe', { topics: ['tasks'] });
  await assert.rejects(phone.call('tasks.get', { id: r.id }), gone);
  await assert.rejects(phone.call('tasks.addLine', { clientId: 'dr1', taskId: r.id }), { code: 'forbidden' });
  r.draft('still-writing');
  await flush();
  assert.equal(phone.events('task.upserted').length, 0);
  await r.owner.call('tasks.addLine', { clientId: 'dr1', taskId: r.id });
  assert.equal((await phone.call<TaskView>('tasks.get', { id: r.id })).status, 'open');
});
