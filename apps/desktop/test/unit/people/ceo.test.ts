// F13 (owner 15.11.2026: "zwei CEOs … über den Managern"): a person with the role 'ceo' works like the owner – every
// company chat from its start, every agent and space, the company's tasks, hiring and editing agents, adding and removing
// members – but never the owner's own 1:1s, plan accounts, keys, secrets or Settings; a member stays as before, every
// device of a CEO carries the role in its scope, and nothing changes for the owner.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { peopleRig, settle } from './rig.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { agent } from '../chat/harness.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register as notes } from '../../../src/runtime/rpc/handlers/notes.ts';
import { allowedScope } from '../../../src/runtime/rpc/table.ts';
import { companyChat, isCeo, readsTask } from '../../../src/runtime/people/access.ts';
import { keepLine, threadEvent, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { chatSection } from '../../../src/shared/text/chat-sections.ts';
import { LINE_ELSEWHERE } from '../../../src/shared/model/kept-line.ts';
import { personRights } from '../../../src/runtime/people/events.ts';
import { PersonTokens } from '../../../src/runtime/people/tokens.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { identityValues } from '../../../src/runtime/context/prompt-stable.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';

type PersonScope = Extract<ClientScope, { kind: 'person' }>;

/** The rig with Anna made CEO by the owner (a fresh connection, as after the reconnect) and Ben a member. */
async function withCeo() {
  const r = peopleRig({ modules: [notes] });
  const anna = await r.join('Anna Berg', { title: 'Co-founder' });
  const ben = await r.join('Ben Vogt');
  await r.owner.call('people.save', { id: anna.person.id, managerId: 'human' });
  const saved = await r.owner.call<Person>('people.save', { id: anna.person.id, role: 'ceo' });
  const scope = r.service.authenticate(anna.token) as PersonScope;
  const ceo = new TestClient(r.server, { ...scope, secure: true });
  return { r, anna, ben, saved, scope, ceo };
}

test('a readable agent conversation does not advertise an unreadable task or its title', async (t) => {
  const { r, anna, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const origin = r.chats.create({ agentIds: ['ag_manager'], createdBy: 'human', title: '' });
  const task = await r.tasks.createTo({ conversationId: origin.id, title: 'Private errand', createdBy: 'ag_manager' }, 'ag_research');
  const { id } = threadOf(r.services, task.id, 'ag_manager');
  for (const authorId of ['ag_manager', 'ag_research']) r.chats.send({ conversationId: id, authorId, body: 'orchid' });
  assert.equal(companyChat(r.db, id), true);
  assert.equal(readsTask(r.db, anna.person.id, task), false);
  const own = await r.owner.call<ConversationSummary>('chats.get', { id });
  assert.deepEqual([own.shared, own.displayTitle], [true, task.title]);
  const seen = await ceo.call<ConversationSummary>('chats.get', { id });
  assert.deepEqual([seen.shared, seen.displayTitle], [undefined, undefined]);
  const rows = await ceo.call<ConversationSummary[]>('chats.list', { includeHidden: true, rooms: true });
  assert.equal(rows.some((chat) => chat.id === id), false);
  assert.deepEqual(await ceo.call('chats.search', { text: 'orchid', sidebar: true }), []);
  const inside = await ceo.call<{ conversationTitle: string }[]>('chats.search', { text: 'orchid', conversationId: id });
  assert.deepEqual(inside.map((hit) => hit.conversationTitle), ['', '']);
});

test('a CEO who opens a room of agents only looks in: no member, still theirs, and a quote from a chat she does not read keeps its words; her line joins her', async (t) => {
  const { r, anna, ben, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const mine = r.chats.create({ agentIds: ['ag_manager'], createdBy: 'human', title: '' });
  const said = r.chats.send({ conversationId: mine.id, authorId: 'human', body: 'Only between us: the red one' });
  const task = r.tasks.create({ title: 'Paint the van', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  threadOf(r.services, task.id, 'ag_manager');
  // As an older version kept it, before another CEO counted as a reader of the room: whole.
  const quote = { conversationId: mine.id, messageId: said.id, seq: said.seq, authorId: said.authorId, at: said.createdAt };
  threadEvent(r.services, task.id, { type: 'note', text: said.body, details: { taskId: task.id, quote } });
  const inRoom = () => r.chats.members(task.id).filter((one) => one.kind === 'human' && !one.leftAt).map((one) => one.memberId);
  const opened = await ceo.call<ConversationSummary>('chats.thread', { taskId: task.id });
  assert.equal(opened.id, task.id);
  assert.deepEqual(inRoom(), []);
  assert.equal(chatSection(await r.owner.call<ConversationSummary>('chats.get', { id: task.id })), 'team');
  const lines = await ceo.call<Message[]>('messages.list', { conversationId: task.id });
  assert.equal(JSON.stringify(lines).includes('the red one'), false);
  // What is kept after her look gives only its link too, also once the owner is in the room.
  const later = r.chats.send({ conversationId: mine.id, authorId: 'human', body: 'Only between us: the red one, by Friday' });
  assert.equal(keepLine(r.services, task.id, later), false);
  const part = r.tasks.create({ title: 'Buy the paint', parentId: task.id, assigneeKind: 'agent', assigneeId: 'ag_manager', createdBy: 'human' });
  assert.equal(keepLine(r.services, part.id, later), false);
  assert.deepEqual(inRoom(), ['human']);
  assert.equal(companyChat(r.db, task.id), true);
  assert.equal(JSON.stringify(await ceo.call('messages.list', { conversationId: task.id })).includes('the red one'), false);
  await ceo.call('messages.send', { conversationId: task.id, body: 'Take the blue one' });
  assert.deepEqual(inRoom().sort(), ['human', anna.person.id].sort());
  // She writes without having opened it: a line an older version kept whole gives way before she is in.
  const other = r.tasks.create({ title: 'Sell the van', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  threadOf(r.services, other.id, 'ag_manager');
  threadEvent(r.services, other.id, { type: 'note', text: said.body, details: { taskId: other.id, quote } });
  await ceo.call('messages.send', { conversationId: other.id, body: 'Not below ten' });
  assert.equal(JSON.stringify(await ceo.call('messages.list', { conversationId: other.id })).includes('the red one'), false);
  const work = r.tasks.create({ title: 'Wash the van', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: ben.person.id });
  await ben.client.call('chats.thread', { taskId: work.id });
  assert.deepEqual(r.chats.members(work.id).filter((one) => one.kind === 'human').map((one) => one.memberId), [ben.person.id], 'a member still joins their own task');
});

for (const [how, change] of [['a second agent joins', { add: ['ag_manager'] }], ['the owner leaves', { remove: ['human'] }]] as const) {
  test(`the owner's room with one agent opens to a CEO when ${how}: his words kept there from his own chat do not`, async (t) => {
    const { r, ceo } = await withCeo();
    t.after(() => r.cleanup());
    const mine = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: '' });
    const said = r.chats.send({ conversationId: mine.id, authorId: 'human', body: 'Only between us: the red one' });
    const task = r.tasks.create({ title: 'Paint the van', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'human' });
    assert.equal(keepLine(r.services, task.id, said), true, 'nobody else reads the room: whole');
    assert.equal(companyChat(r.db, task.id), false);
    await r.owner.call('chats.members', { id: task.id, ...change });
    assert.equal(companyChat(r.db, task.id), true, 'the rig: now every CEO reads it');
    const seen = JSON.stringify(await ceo.call('messages.list', { conversationId: task.id }));
    assert.equal(seen.includes('the red one'), false);
    assert.ok(seen.includes(LINE_ELSEWHERE), 'its link stays');
  });
}

const CEO_ONLY = ['agents.archive', 'agents.create', 'agents.instructions', 'agents.newPortrait', 'agents.restore', 'agents.templates', 'agents.update', 'agents.voices',
  'people.remove', 'people.removeDevice', 'people.revoke', 'people.save'];

test('the owner makes a person CEO: top of the org, every space, and their device scope carries the role', async (t) => {
  const { r, anna, ben, saved, scope } = await withCeo();
  t.after(() => r.cleanup());
  assert.equal(saved.role, 'ceo');
  assert.equal(saved.managerId, undefined, 'a new CEO sits at the top (she reported to the owner before)');
  assert.deepEqual(saved.scopes, { spaces: 'all', startChats: true, assignAgents: true });
  assert.equal(scope.role, 'ceo');
  assert.equal((r.service.authenticate(ben.token) as PersonScope).role, 'member', 'a member stays a member');
  assert.equal(r.service.require('human').role, 'ceo', "the owner's own row is CEO");
  assert.notEqual(personRights({ ...saved, role: 'member' }), personRights(saved), 'the role is part of the rights key: her open app reconnects');
  assert.equal(anna.person.role, 'member', 'a new person is a member');
  // A phone paired for her later (pwa/service.ts pairPhone issues a person token) gets the CEO scope too.
  const phone = new PersonTokens(r.db, r.clock).issue(anna.person.id, "Anna's phone");
  assert.equal((r.service.authenticate(phone.token) as PersonScope).role, 'ceo');
  // Demoted again: the role goes, the next token check says member.
  await r.owner.call('people.save', { id: anna.person.id, role: 'member' });
  assert.equal((r.service.authenticate(phone.token) as PersonScope).role, 'member');
  assert.equal(isCeo(r.db, anna.person.id), false);
});

test('a CEO made a member with the role alone has what they had as a member, never a CEO\'s rights', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const { id } = (await r.join('Anna Berg')).person;
  const save = (patch: Record<string, unknown>) => r.owner.call<Person>('people.save', { id, ...patch });
  const scopes = { spaces: ['sp_company'], startChats: false, assignAgents: false };
  await save({ scopes, managerId: 'ag_manager' });
  await save({ role: 'ceo', managerId: null });
  const member = await save({ role: 'member' });
  assert.equal(member.role, 'member');
  assert.deepEqual(member.scopes, scopes);
  assert.equal(member.managerId, 'ag_manager');
  // What was said in the same step, or while she was a CEO, holds.
  await save({ role: 'ceo', managerId: null });
  assert.equal((await save({ role: 'member', managerId: null })).managerId, undefined);
  await save({ managerId: 'ag_manager' });
  await save({ role: 'ceo', managerId: 'ag_research' });
  assert.equal((await save({ role: 'member' })).managerId, 'ag_research');
  // A space or manager gone since is left out, and does not stand in the way.
  await save({ managerId: 'ag_manager' });
  await save({ role: 'ceo', managerId: null });
  r.org.spaceList = r.org.spaceList.filter((space) => space.id !== 'sp_company');
  r.org.update('ag_manager', { archivedAt: 1 } as never);
  const left = await save({ role: 'member' });
  assert.deepEqual(left.scopes, { ...scopes, spaces: [] });
  assert.equal(left.managerId, undefined);
});

test('a CEO from the start, made a member, has what a new person gets', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const fresh = await r.owner.call<Person>('people.save', { name: 'Ben Vogt' });
  const cara = await r.owner.call<Person>('people.save', { name: 'Cara Diaz', role: 'ceo' });
  assert.deepEqual((await r.owner.call<Person>('people.save', { id: cara.id, role: 'member' })).scopes, fresh.scopes);
});

test('session.info: a CEO gets exactly the CEO methods more than a member – never accounts, keys, secrets or Settings', async (t) => {
  const { r, ceo, ben } = await withCeo();
  t.after(() => r.cleanup());
  const info = await ceo.call<{ allowedMethods: string[]; person: { role: string } }>('session.info');
  const member = await ben.client.call<{ allowedMethods: string[]; person: { role: string } }>('session.info');
  assert.equal(info.person.role, 'ceo');
  assert.equal(member.person.role, 'member');
  assert.deepEqual(info.allowedMethods.filter((method) => !member.allowedMethods.includes(method)).sort(), CEO_ONLY);
  await assert.rejects(ben.client.call('people.save', { name: 'Eve' }), /not allowed/, 'a member stays as today');
  await assert.rejects(ben.client.call('agents.create', { name: 'Eve' }), /not allowed/);
  // The whole table: a CEO's scope reaches person variants only – no plan accounts, keys, secrets, Settings or changes to devices.
  const table = createHandlerTable();
  const ceoScope: PersonScope = { kind: 'person', personId: 'per_aaaaaaaa', deviceId: 'd', tokenId: 't', secure: true, role: 'ceo' };
  for (const method of ['accounts.list', 'accounts.add', 'accounts.login', 'secrets.list', 'secrets.save', 'secrets.export', 'secrets.capture',
    'settings.get', 'settings.update', 'remote.state', 'remote.decide', 'devices.rename', 'pwa.state', 'models.setPolicy', 'feedback.inboxList']) {
    const entry = table.get(method);
    if (!entry) continue; // a method this build does not have
    if (method === 'settings.get') { assert.ok(allowedScope(entry.rule, ceoScope), 'settings.get answers defaults with their name (personSettings)'); continue; }
    assert.equal(allowedScope(entry.rule, ceoScope), false, method);
  }
  for (const method of CEO_ONLY) {
    assert.ok(allowedScope(table.get(method)!.rule, ceoScope), method);
    assert.equal(allowedScope(table.get(method)!.rule, { ...ceoScope, role: 'member' }), false, `${method}: member`);
    assert.equal(allowedScope(table.get(method)!.rule, { kind: 'device', deviceId: 'phone', secure: true }),
      table.needOf(method) !== undefined, `${method}: the owner's phone calls what the owner calls (Einfach-Runde 2)`);
  }
  const settings = await ceo.call<{ profile: { name: string } }>('settings.get');
  assert.equal(settings.profile.name, 'Anna Berg', "never the owner's setup");
});

test("a person's app has the company's name and logo and their own picture, and nothing else of the owner's setup", async (t) => {
  const { r, ceo, ben } = await withCeo();
  t.after(() => r.cleanup());
  type Read = { profile: Record<string, unknown> };
  assert.equal((await ben.client.call<Read>('settings.get')).profile.company, '', 'a company without a name has none here either');
  const logo = await r.services.files!.put(new Uint8Array([1, 2, 3]), 'logo.png', 'image/png');
  const other = await r.services.files!.put(new Uint8Array([4, 5, 6]), 'owner.png', 'image/png');
  await r.owner.call('settings.update', { profile: { name: 'Olga Owner', company: 'Northlight Studio', logoFileId: logo.id, avatarFileId: other.id, notes: 'short lines' } });
  await r.owner.call('people.save', { id: ben.person.id, avatar: { kind: 'image', value: 'b'.repeat(64) } });
  const { profile } = await ben.client.call<Read>('settings.get');
  assert.deepEqual([profile.name, profile.company, profile.logoFileId, profile.avatarFileId, profile.notes], ['Ben Vogt', 'Northlight Studio', logo.id, 'b'.repeat(64), '']);
  const hers = (await ceo.call<Read>('settings.get')).profile;
  assert.deepEqual([hers.name, hers.company, hers.logoFileId, hers.avatarFileId], ['Anna Berg', 'Northlight Studio', logo.id, undefined], "no picture of her own: never the owner's");
  assert.equal((await ben.client.call<{ id: string }>('files.get', { id: logo.id })).id, logo.id, 'the logo opens for a member');
  await r.owner.call('settings.update', { profile: { logoFileId: null } });
  await assert.rejects(ben.client.call('files.get', { id: logo.id }), /not found/, 'a file that is no logo any more is closed again');
});

test("a CEO reads every company chat from its start – never the owner's 1:1s or people's own chats", async (t) => {
  const { r, anna, ben, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const group = r.chats.create({ agentIds: ['ag_research', 'ag_manager'], createdBy: 'human', title: 'Launch' });
  r.chats.send({ conversationId: group.id, body: 'early plan', authorId: 'human', authorKind: 'human' });
  const room = r.chats.create({ agentIds: ['ag_manager', 'ag_secret'], humans: false, createdBy: 'ag_manager', title: 'Agents room' });
  const ownerDirect = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: '' });
  r.chats.send({ conversationId: ownerDirect.id, body: 'private note', authorId: 'human', authorKind: 'human' });
  const ownerBen = r.chats.create({ agentIds: [], people: [ben.person.id], createdBy: 'human', title: 'Ben and me' });
  const bens = r.chats.create({ agentIds: ['ag_research'], humans: false, people: [ben.person.id], createdBy: ben.person.id, title: "Ben's" });
  const theirs = r.chats.create({ agentIds: [], people: [anna.person.id], createdBy: 'human', title: 'Anna and me' });

  assert.equal(companyChat(r.db, group.id), true);
  assert.equal(companyChat(r.db, room.id), true, 'an agents-only room');
  for (const chat of [ownerDirect, ownerBen, bens, theirs]) assert.equal(companyChat(r.db, chat.id), false, chat.title || 'the owner\'s 1:1');
  const titles = (await ceo.call<ConversationSummary[]>('chats.list')).map((chat) => chat.title).sort();
  assert.deepEqual(titles, ['Agents room', 'Anna and me', 'Launch'], 'company chats and her own – no 1:1 of the owner, no people\'s chat');
  assert.deepEqual((await ben.client.call<ConversationSummary[]>('chats.list')).map((chat) => chat.title).sort(), ['Ben and me', "Ben's"], 'a member: their own only');
  const history = await ceo.call<Message[]>('messages.list', { conversationId: group.id });
  assert.ok(history.some((message) => message.body === 'early plan'), 'from the chat\'s start');
  await assert.rejects(ceo.call('messages.list', { conversationId: ownerDirect.id }), /not found/);
  await assert.rejects(ceo.call('chats.get', { id: bens.id }), /not found/);
  await ceo.call('notes.get', { conversationId: group.id });
  await assert.rejects(ceo.call('notes.get', { conversationId: ownerDirect.id }), /Only people in this chat/);

  // Events: she hears the company chat, never the owner's 1:1.
  await ceo.call('events.subscribe', { topics: ['chats', `chat:${group.id}`, `chat:${ownerDirect.id}`] });
  r.chats.send({ conversationId: group.id, body: 'news for everyone', authorId: 'human', authorKind: 'human' });
  r.chats.send({ conversationId: ownerDirect.id, body: 'still private', authorId: 'human', authorKind: 'human' });
  await settle();
  const heard = ceo.events('message.created').map((frame) => (frame.data as Message).body);
  assert.ok(heard.includes('news for everyone'));
  assert.ok(!heard.includes('still private'));
  assert.ok(!ceo.events('conversation.upserted').some((frame) => (frame.data as ConversationSummary).id === ownerDirect.id));

  // Writing in a company chat she is not in makes her a member first; she changes its members like the owner.
  const sent = await ceo.call<Message>('messages.send', { conversationId: group.id, body: 'I am on it' });
  assert.equal(sent.authorId, 'human', 'her own line, in her view');
  assert.ok(r.chats.members(group.id).some((member) => member.memberId === anna.person.id && !member.leftAt));
  await ceo.call('chats.members', { id: group.id, add: [ben.person.id] });
  assert.ok(r.chats.members(group.id).some((member) => member.memberId === ben.person.id));
  await assert.rejects(ben.client.call('chats.members', { id: group.id, add: ['ag_secret'] }), /Only the one who started this chat/, 'a member still may not');
});

test("a CEO reads and changes the company's work – never the owner's own to-dos or a task of the owner's 1:1", async (t) => {
  const { r, anna, ben, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const group = r.chats.create({ agentIds: ['ag_research', 'ag_manager'], createdBy: 'human', title: 'Launch' });
  const ownerDirect = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: '' });
  const inGroup = await r.tasks.createTo({ conversationId: group.id, title: 'Draft the launch post', createdBy: 'human' }, 'ag_research');
  const inDirect = await r.tasks.createTo({ conversationId: ownerDirect.id, title: 'Private errand', createdBy: 'human' }, 'ag_research');
  const agentsOwn = await r.tasks.createTo({ title: 'Clean the notes', createdBy: 'ag_manager' }, 'ag_manager');
  const ownersTodo = await r.tasks.createTo({ title: 'Sign the contract', createdBy: 'ag_manager' }, 'human');
  assert.equal(readsTask(r.db, anna.person.id, inGroup), true);
  assert.equal(readsTask(r.db, anna.person.id, agentsOwn), true);
  assert.equal(readsTask(r.db, anna.person.id, inDirect), false);
  assert.equal(readsTask(r.db, anna.person.id, ownersTodo), false);
  assert.equal(readsTask(r.db, ben.person.id, inGroup), false, 'a member: only their own');
  const listed = (await ceo.call<TaskView[]>('tasks.list')).map((task) => task.title).sort();
  assert.deepEqual(listed, ['Clean the notes', 'Draft the launch post'], 'the SQL rule is the same rule');
  await assert.rejects(ceo.call('tasks.get', { id: inDirect.id }), /not found/i);
  // Gives work to every agent – the private space's too – and changes work that is not hers.
  const given = await ceo.call<TaskView>('tasks.create', { conversationId: group.id, title: 'Plan the budget', to: 'ag_secret' });
  assert.equal(r.tasks.get(given.id)!.assigneeId, 'ag_secret');
  const renamed = await ceo.call<TaskView>('tasks.update', { id: inGroup.id, patch: { title: 'Draft the launch posts' } });
  assert.equal(renamed.title, 'Draft the launch posts');
  await assert.rejects(ben.client.call('tasks.update', { id: inGroup.id, patch: { title: 'x' } }));
  const done = await ceo.call<TaskView>('tasks.finish', { id: agentsOwn.id, note: 'Not needed' });
  assert.equal(done.status, 'done');
});

test('a CEO hires, edits and archives agents and sees them whole; a person manager is set right after the hire', async (t) => {
  const { r, anna, ben, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const hires: Array<Record<string, unknown>> = [];
  const archived: Array<[string, unknown]> = [];
  Object.assign(r.org, {
    templates: () => [{ key: 'writer', name: 'Writer', role: 'Writer' }],
    create: (input: Record<string, unknown>) => {
      hires.push(input);
      return r.org.add(agent('ag_new', String(input.name), { createdBy: String(input.createdBy), ...(input.managerId ? { managerId: String(input.managerId) } : {}) }));
    },
    archive: (id: string, options: unknown) => { archived.push([id, options]); },
  });
  r.org.update('ag_research', { instructions: '# How I work\nQuietly.' });
  r.org.update('ag_secret', { instructions: '# How I work\nPrivately.' });
  const listed = await ceo.call<Agent[]>('agents.list');
  assert.ok(listed.some((entry) => entry.id === 'ag_research') && listed.every((entry) => !('instructions' in entry)), 'every agent; no list carries a SYSTEM.md');
  assert.match((await ceo.call<{ text: string }>('agents.instructions', { id: 'ag_research' })).text, /Quietly/, 'its setup to edit');
  assert.equal((await ceo.call<{ text: string }>('agents.instructions', { id: 'ag_secret' })).text, '', "the owner's private space's agent without its SYSTEM.md");
  // A SYSTEM.md edited elsewhere: her open agent page hears it and reads the text again; a member's hears nothing.
  for (const client of [ceo, ben.client]) await client.call('events.subscribe', { topics: ['system'] });
  r.bus.emit('agentCore.changed', { agentId: 'ag_research' });
  await settle();
  assert.deepEqual(ceo.events('agentCore.changed').map((frame) => frame.data), [{ agentId: 'ag_research' }]);
  assert.equal(ben.client.events('agentCore.changed').length, 0);
  assert.equal((await ceo.call<unknown[]>('agents.templates')).length, 1);
  const hired = await ceo.call<Agent>('agents.create', { name: 'Nova', managerId: 'human' });
  assert.equal(hires[0].createdBy, anna.person.id, 'hired by her');
  assert.equal(hires[0].managerId, undefined, 'a hire names agents only');
  assert.equal(r.org.get('ag_new')!.managerId, anna.person.id, 'then placed under her');
  assert.equal(hired.managerId, 'human', 'in her view: under her');
  assert.equal(hired.createdBy, 'human');
  const moved = await ceo.call<Agent>('agents.update', { id: 'ag_new', patch: { managerId: 'owner', role: 'Editor' } });
  assert.equal(r.org.get('ag_new')!.managerId, 'human', "'owner' in her view is the owner");
  assert.equal(moved.managerId, 'owner');
  await ceo.call('agents.archive', { id: 'ag_research' });
  assert.deepEqual(archived, [['ag_research', { by: anna.person.id }]]);
});

test("a CEO adds, edits and removes members – never the owner's row, another CEO's or a role", async (t) => {
  const { r, anna, ben, ceo } = await withCeo();
  t.after(() => r.cleanup());
  const people = await ceo.call<Person[]>('people.list');
  assert.ok(people.some((person) => person.id === 'owner' && person.owner), 'the owner as "owner"');
  assert.ok(people.some((person) => person.id === 'human' && person.role === 'ceo'), 'herself as "human"');
  assert.ok(people.find((person) => person.id === ben.person.id)?.devices?.length, 'members whole, devices too');
  const cara = await ceo.call<Person>('people.save', { name: 'Cara Diaz', managerId: 'human' });
  assert.equal(r.service.require(cara.id).managerId, anna.person.id, "'human' in her view is her");
  assert.equal(r.service.audit(cara.id)[0].actor, anna.person.id, 'the audit names her');
  await ceo.call('people.remove', { id: cara.id });
  assert.equal(r.service.get(cara.id), undefined);
  await ceo.call('people.save', { id: ben.person.id, title: 'Designer' });
  assert.equal(r.service.require(ben.person.id).title, 'Designer');
  await assert.rejects(ceo.call('people.save', { id: ben.person.id, role: 'ceo' }), /gives and takes the CEO role/);
  await assert.rejects(ceo.call('people.save', { id: 'owner', title: 'x' }), /changes the CEOs/);
  await assert.rejects(ceo.call('people.save', { id: 'human', title: 'x' }), /changes the CEOs/, 'not her own row either');
  await assert.rejects(ceo.call('people.revoke', { id: 'owner' }), /changes the CEOs/);
  const revoked = await ceo.call<Person>('people.revoke', { id: ben.person.id });
  assert.equal(revoked.status, 'revoked');
  assert.equal(r.service.audit(ben.person.id)[0].actor, anna.person.id);
});

test('the owner is unchanged; identity names the other CEO and agents work for both', async (t) => {
  const { r, anna } = await withCeo();
  t.after(() => r.cleanup());
  const all = await r.owner.call<Person[]>('people.list');
  assert.equal(all.find((person) => person.id === anna.person.id)?.role, 'ceo');
  const values = identityValues(r.services, r.org.get('ag_research')!);
  assert.equal(values.ceos, `Anna Berg (${anna.person.id})`);
  r.org.update('ag_research', { managerId: anna.person.id });
  assert.match(identityValues(r.services, r.org.get('ag_research')!).manager_name, /^Anna Berg \(CEO, per_/);
});

test('a human hire: the owner or a CEO person hires as the person does (no agent creator check)', () => {
  const org = new Org({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  const ava = org.create({ name: 'Ava', createdBy: 'per_aaaaaaaaaa' });
  assert.equal(ava.createdBy, 'per_aaaaaaaaaa');
  assert.equal(ava.managerId, undefined, 'at the top, as an owner hire');
  assert.throws(() => org.create({ name: 'Bo', createdBy: 'ag_missing' }), /not found|no longer/i, 'an agent creator still has to exist');
});
