// Einfach-Runde 2, point 22: what a person of the organisation and a connector get from the methods whose person or
// connector variant folds into the method's one handler (rpc/actor.ts), pinned before the fold where no other test held
// it – a member's own shell (ui.state, system.info, agents.activity), the files of their chats (files.get / files.read),
// a chat's notes, a CEO's agents.restore / people.audit / people.removeDevice, a connector's page of its chat
// (messages.list: settled lines only, at most 100). A change here is a decision about who may see what.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from './rig.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { agent } from '../chat/harness.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { authenticateExternal } from '../../../src/runtime/bridges/external-agents.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register as notes } from '../../../src/runtime/rpc/handlers/notes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { ChatNotes, NotesMeta } from '../../../src/shared/model/notes.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { FileRef, SystemInfo } from '../../../src/shared/model/system.ts';

const b64 = (text: string) => Buffer.from(text).toString('base64');

/** The rig with Anna (a member) in "Launch" and an owner's chat she is not in. */
async function withAnna(modules: Parameters<typeof peopleRig>[0] = {}) {
  const r = peopleRig(modules);
  const anna = await r.join('Anna Berg');
  const shared = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: 'Launch' });
  const other = r.chats.create({ agentIds: ['ag_research', 'ag_secret'], createdBy: 'human', title: 'Owner only' });
  r.clock.advance(1000);
  r.chats.setMembers(shared.id, { add: [anna.person.id] }, 'human');
  r.clock.advance(1000);
  return { r, anna, shared, other };
}

test("a member's own shell: no drafts of the owner, no data folder, the live work of their chats only", async (t) => {
  const { r, anna, shared, other } = await withAnna();
  t.after(() => r.cleanup());
  await r.owner.call('ui.saveDraft', { conversationId: shared.id, text: 'owner draft' });
  assert.deepEqual(await anna.client.call('ui.state'), { drafts: {} });
  assert.equal((await r.owner.call<{ drafts: Record<string, string> }>('ui.state')).drafts[shared.id], 'owner draft');
  const info = await anna.client.call<SystemInfo>('system.info');
  assert.deepEqual([info.dataDir, info.version, info.deviceId], ['', '0.2.0', 'dev_self']);
  assert.equal((await r.owner.call<SystemInfo>('system.info')).dataDir, '/data');
  r.dispatcher.active = [
    { agentId: 'ag_research', runId: 'run_a', conversationId: shared.id, note: 'writing', startedAt: 1 },
    { agentId: 'ag_research', runId: 'run_b', conversationId: other.id, note: 'secret work', startedAt: 2 },
    { agentId: 'ag_secret', runId: 'run_c', conversationId: other.id, note: 'private', startedAt: 3 },
  ];
  const seen = await anna.client.call<AgentActivity[]>('agents.activity');
  assert.deepEqual(seen.map((entry) => entry.runId), ['run_a', 'run_b'], 'never an agent she does not see');
  assert.deepEqual([seen[0].conversationId, seen[0].note], [shared.id, 'writing']);
  assert.deepEqual([seen[1].conversationId, seen[1].note], [undefined, ''], 'work in a chat she does not read: busy, nothing more');
  assert.equal((await r.owner.call<AgentActivity[]>('agents.activity')).length, 3);
});

test('a member reads the files of their chats under the name they know them by – never another file of the PC', async (t) => {
  const { r, anna, shared, other } = await withAnna();
  t.after(() => r.cleanup());
  const plan = await r.owner.call<FileRef>('files.upload', { name: 'plan.txt', mime: 'text/plain', dataBase64: b64('the plan') });
  const salaries = await r.owner.call<FileRef>('files.upload', { name: 'salaries.txt', mime: 'text/plain', dataBase64: b64('salaries') });
  r.chats.send({ conversationId: shared.id, body: 'the plan', authorId: 'human', authorKind: 'human', attachments: [{ fileId: plan.id, name: 'Plan for Anna.txt', mime: plan.mime, size: plan.size }] });
  r.chats.send({ conversationId: other.id, body: 'private', authorId: 'human', authorKind: 'human', attachments: [{ fileId: salaries.id, name: salaries.name, mime: salaries.mime, size: salaries.size }] });
  const got = await anna.client.call<FileRef>('files.get', { id: plan.id });
  assert.deepEqual([got.id, got.name], [plan.id, 'Plan for Anna.txt']);
  assert.equal((await r.owner.call<FileRef>('files.get', { id: plan.id })).name, 'plan.txt');
  assert.deepEqual(await anna.client.call('files.read', { id: plan.id }), { dataBase64: b64('the plan'), mime: 'text/plain' });
  for (const method of ['files.get', 'files.read']) {
    assert.equal((await anna.client.request(method, { id: salaries.id })).error?.code, 'not_found', method);
    assert.equal((await anna.client.request(method, { id: 'nope' })).error?.code, 'bad_request', method);
  }
  assert.deepEqual(await r.owner.call('files.read', { id: salaries.id }), { dataBase64: b64('salaries'), mime: 'text/plain' });
  assert.equal((await anna.client.request('files.read', { id: plan.id, maxBytes: 3 })).error?.code, 'bad_request', 'too large to send here');
});

test("a member reads and writes a chat's notes only in their chats; their own change reads as theirs", async (t) => {
  const { r, anna, shared, other } = await withAnna({ modules: [notes] });
  t.after(() => r.cleanup());
  const saved = await anna.client.call<ChatNotes>('notes.save', { conversationId: shared.id, text: 'Agenda', baseVersion: 0 });
  assert.deepEqual([saved.version, saved.text, saved.updatedBy], [1, 'Agenda', 'human']);
  assert.equal((await r.owner.call<ChatNotes>('notes.get', { conversationId: shared.id })).updatedBy, anna.person.id);
  await r.owner.call('notes.save', { conversationId: shared.id, text: 'Agenda v2' });
  const meta = await anna.client.call<NotesMeta>('notes.meta', { conversationId: shared.id });
  assert.deepEqual([meta.version, meta.size, meta.updatedBy], [2, 9, 'owner']);
  assert.equal((await anna.client.call<ChatNotes>('notes.get', { conversationId: shared.id })).text, 'Agenda v2');
  for (const [method, params] of [['notes.get', {}], ['notes.meta', {}], ['notes.save', { text: 'x' }]] as const) {
    assert.equal((await anna.client.request(method, { conversationId: other.id, ...params })).error?.code, 'forbidden', method);
    assert.equal((await anna.client.request(method, { conversationId: 'ch_gone', ...params })).error?.code, 'forbidden', `${method}: no hint either`);
  }
  assert.equal((await r.owner.request('notes.get', { conversationId: 'ch_gone' })).error?.code, 'not_found');
  assert.equal((await r.owner.call<ChatNotes>('notes.get', { conversationId: other.id })).version, 0, 'nothing written there');
});

test("a CEO restores agents, reads a member's audit and removes a member's device – ids in her view; a member none of it", async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  await r.owner.call('people.save', { id: anna.person.id, role: 'ceo' });
  const ceo = new TestClient(r.server, { ...(r.service.authenticate(anna.token) as Extract<ClientScope, { kind: 'person' }>), secure: true });
  const restored: Array<[string, unknown]> = [];
  Object.assign(r.org, { restore: (id: string, options: unknown) => { restored.push([id, options]); return r.org.require(id); } });
  r.org.update('ag_research', { managerId: anna.person.id } as never);
  const back = await ceo.call<Agent>('agents.restore', { id: 'ag_research' });
  assert.deepEqual(restored, [['ag_research', { by: anna.person.id }]]);
  assert.equal(back.managerId, 'human', 'under her, in her view');
  await r.owner.call('agents.restore', { id: 'ag_research' });
  assert.deepEqual(restored[1], ['ag_research', { by: 'human' }]);
  for (const [method, params] of [['agents.restore', { id: 'ag_research' }], ['people.audit', { id: anna.person.id }], ['people.removeDevice', { id: anna.person.id, deviceId: 'd' }]] as const) {
    assert.match((await ben.client.request(method, params)).error?.message ?? '', /not allowed/, `${method}: a member`);
  }
  const audit = await ceo.call<Array<{ actor: string; action: string }>>('people.audit', { id: ben.person.id });
  assert.ok(audit.length && audit.every((line) => line.actor !== HUMAN_ID), 'the owner never reads as "human" in her view');
  assert.ok(audit.some((line) => line.actor === 'owner'), 'the owner as "owner"');
  const device = r.service.require(ben.person.id).devices![0].id;
  const after = await ceo.call<Person>('people.removeDevice', { id: ben.person.id, deviceId: device });
  assert.equal(after.devices?.length ?? 0, 0);
  assert.equal(r.service.audit(ben.person.id)[0].actor, anna.person.id, 'the audit names her');
});

test("a member's edits never reach the owner's key catalog: their own text keeps its words, the owner's message stays his", async (t) => {
  const { r, anna, shared } = await withAnna();
  t.after(() => r.cleanup());
  const key = 'sk-proj-Ab12Cd34Ef56Gh78Ij90KlMn12Op34Qr56';
  const owners = r.chats.send({ conversationId: shared.id, body: 'the plan', authorId: 'human', authorKind: 'human' });
  const refused = await anna.client.request('messages.edit', { id: owners.id, body: `my key ${key}` });
  assert.equal(refused.error?.code, 'forbidden', "only the owner changes the owner's words");
  assert.equal(r.chats.message(owners.id)!.body, 'the plan');
  const mine = await anna.client.call<Message>('messages.send', { conversationId: shared.id, body: 'draft' });
  const edited = await anna.client.call<Message>('messages.edit', { id: mine.id, body: `my key ${key}` });
  assert.deepEqual([edited.authorId, r.chats.message(mine.id)!.body], ['human', `my key ${key}`], 'a person\'s text is never captured into the owner\'s vault');
});

test("a connector's page of its own chat: settled lines only (never a run's live row), at most 100, 50 by default", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.org.add(agent('ag_ada', 'Ada'));
  const chat = f.chats.create({ title: 'Launch', agentIds: ['ag_ada'], createdBy: HUMAN_ID });
  const made = await new TestClient(f.server, OWNER).call<{ token: string }>('chats.connectExternal', { conversationId: chat.id, name: 'Bot' });
  const client = new TestClient(f.server, authenticateExternal(f.services, made.token)!);
  for (let i = 0; i < 60; i++) f.chats.send({ conversationId: chat.id, body: `line ${i}`, authorId: HUMAN_ID, authorKind: 'human' });
  const live = f.chats.postAgentMessage(chat.id, 'ag_ada', 'run_ada', { body: 'thinking…' });
  f.db.run(`UPDATE messages SET state = 'streaming' WHERE id = ?`, [live.id]); // a run's live row (the service writes it only while a turn streams)
  const page = await client.call<Message[]>('messages.list', { conversationId: chat.id });
  assert.equal(page.length, 50);
  assert.ok(!page.some((message) => message.id === live.id), "a run's live row is not listed");
  assert.equal(page.at(-1)!.body, 'line 59', 'the newest settled lines');
  assert.equal((await client.call<Message[]>('messages.list', { conversationId: chat.id, limit: 100 })).length, 61, 'every settled line (the member line too)');
  assert.equal((await client.request('messages.list', { conversationId: chat.id, limit: 101 })).error?.code, 'bad_request');
  assert.equal((await new TestClient(f.server, OWNER).call<Message[]>('messages.list', { conversationId: chat.id })).length, 60, "the owner's page: 60, the live row too");
});
