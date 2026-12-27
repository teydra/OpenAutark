// Restricted meetings (settings.meeting='restricted'): only the invited get in, see them or learn what was said – not the
// company, not another CEO, not the first CEO of a later CEO's meeting, not an agent outside. Company rooms stay open.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from '../people/rig.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { personMayJoin } from '../../../src/runtime/calls/live/calls-chat.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { closedBy, meetingUrlOf } from '../../../src/runtime/calls/outside/rights.ts';
import { keepEveryoneIn } from '../../../src/runtime/chat/everyone.ts';
import { phoneChats } from '../../../src/runtime/devices/sync/phone-chats.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { Peer } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { toldLatelySection } from '../../../src/runtime/context/prompt-volatile.ts';
import { writingNowSection } from '../../../src/runtime/context/writing-now.ts';
import { NOT_FROM_MEETING, runReach, shutMeeting } from '../../../src/runtime/knowledge/acl.ts';
import { turnsBetween } from '../../../src/runtime/knowledge/tagger.ts';
import { keepLine, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { collectDigestInput } from '../../../src/runtime/router/digest-input.ts';
import { LINE_ELSEWHERE } from '../../../src/shared/model/kept-line.ts';
import { ORIGINS, chatOrigin } from '../../../src/shared/model/origin.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const WORD = 'harbour';

/** Anna and Ben are employees, Carla a later CEO. */
async function setup() {
  const r = peopleRig();
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  const carla = await r.join('Carla Roos');
  await r.owner.call('people.save', { id: carla.person.id, managerId: 'human' });
  await r.owner.call<Person>('people.save', { id: carla.person.id, role: 'ceo' });
  const ceo = new TestClient(r.server, { ...(r.service.authenticate(carla.token) as Extract<ClientScope, { kind: 'person' }>), secure: true });
  const services = r.services as RuntimeServices;
  const agent = (agentId: string) => new TestClient(r.server, { kind: 'owner', agentId });
  const listed = async (client: TestClient) => (await client.call<ConversationSummary[]>('chats.list', { includeHidden: true })).map((chat) => chat.id);
  const found = async (client: TestClient) => (await client.call<{ message: Message }[]>('chats.search', { text: WORD })).map((hit) => hit.message.conversationId);
  const holds = (id: string, member: string) => services.chats.members(id).some((one) => one.memberId === member && one.leftAt === undefined);
  return { r, anna, ben, carla, ceo, services, agent, listed, found, holds };
}

/** The rig's agents live in a fake org; whose run a teammate may read comes from the table. */
function teamRows(services: RuntimeServices) {
  for (const [id, manager] of [['ag_manager', null], ['ag_research', 'ag_manager']]) services.db.run("INSERT INTO agents (id, name, avatar, manager_id, created_by, created_at, updated_at) VALUES (?, ?, '{}', ?, 'human', 0, 0)", [id, id, manager]);
}

/** Nothing of the chat reaches this client: not listed, not by id, no lines, no search hit, no line written. */
async function shut(f: Awaited<ReturnType<typeof setup>>, client: TestClient, id: string, who: string) {
  assert.ok(!(await f.listed(client)).includes(id), `${who}: not listed`);
  await assert.rejects(client.call('chats.get', { id }), `${who}: not by id`);
  await assert.rejects(client.call('messages.list', { conversationId: id }), `${who}: no lines`);
  assert.ok(!(await f.found(client)).includes(id), `${who}: no search hit`);
  await assert.rejects(client.call('messages.send', { conversationId: id, body: 'let me in' }), `${who}: cannot write`);
}

test('an invite-only meeting is closed to everyone who is not invited', async () => {
  const f = await setup();
  const { r, anna, ben, carla, ceo, services } = f;
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id], firstMessage: `the ${WORD} plan` });
  const stored = services.chats.get(id)!;
  assert.equal(stored.settings.meeting, 'restricted');
  assert.equal(stored.settings.room, undefined, 'never a company room');

  await shut(f, ben.client, id, 'an employee');
  await shut(f, ceo, id, 'a later CEO');
  assert.ok(!(await f.listed(f.agent('ag_manager'))).includes(id), 'an agent outside does not list it');
  const events = new OwnEvents(() => services);
  const hidden = (agentId: string) => events.hides({ kind: 'owner', agentId }, 'chats', 'conversation.upserted', stored);
  assert.equal(hidden('ag_manager'), true, 'nor hears of it');
  assert.equal(hidden('ag_research'), false);
  assert.ok(personMayJoin(services, id, ben.person.id), 'no call for an employee outside');
  assert.ok(personMayJoin(services, id, carla.person.id), 'nor for a later CEO outside');

  assert.equal(personMayJoin(services, id, anna.person.id), undefined);
  assert.equal(personMayJoin(services, id), undefined, 'the CEO who made it');
  assert.ok((await f.listed(anna.client)).includes(id));
  assert.ok((await f.found(anna.client)).includes(id));
  const second = r.device(anna.person.id, 'Anna Berg tablet').client;
  assert.ok((await f.listed(second)).includes(id), 'the second device of an invited person');
  assert.equal((await anna.client.call<ConversationSummary>('chats.get', { id })).settings.meeting, 'restricted', 'the mark reaches her view');
});

test('only a person in the meeting brings others in', async () => {
  const f = await setup();
  const { r, anna, ben, services } = f;
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id] });

  await assert.rejects(f.agent('ag_research').call('chats.members', { id, add: [ben.person.id] }), /invited/i, 'a member agent over the app’s own call');
  await assert.rejects(f.agent('ag_manager').call('chats.members', { id, add: ['ag_manager'] }), 'an agent outside cannot add itself');
  assert.throws(() => services.chats.setMembers(id, { add: ['ag_manager'] }, 'ag_research'), /invited/i, 'a member agent where members are written');
  await assert.rejects(anna.client.call('chats.members', { id, add: [ben.person.id] }), 'as in every chat, the one who started it changes its members');
  assert.ok(!f.holds(id, ben.person.id) && !f.holds(id, 'ag_manager'));

  await r.owner.call('chats.members', { id, add: [ben.person.id] });
  assert.ok((await f.listed(ben.client)).includes(id), 'invited by a person, he is in');
  await r.owner.call('chats.members', { id, remove: [ben.person.id] });
  await shut(f, ben.client, id, 'a removed member');
});

test('who can join is fixed: no open guests, no switch to a company room, and a title is needed', async () => {
  const f = await setup();
  const { r } = f;
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'] });
  await assert.rejects(r.owner.call('chats.update', { id, settings: { guests: 'direct' } }));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { room: true } }));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { meeting: null } }));
  await assert.rejects(f.agent('ag_research').call('chats.update', { id, settings: { guests: 'ask' } }), 'an agent does not open it to guests');
  await assert.rejects(r.owner.call('chats.create', { access: 'restricted', agentIds: ['ag_research'] }), /title/);
  await assert.rejects(r.owner.call('chats.create', { title: 'Both', access: 'restricted', room: true }), /not both/);
  assert.equal(f.services.chats.get(id)!.settings.meeting, 'restricted');
});

test('an employee can open a meeting alone, and company rooms stay open to all', async () => {
  const f = await setup();
  const { r, anna, ben, ceo, services } = f;
  const own = await anna.client.call<ConversationSummary>('chats.create', { title: 'Mine', access: 'restricted' });
  assert.ok((await f.listed(anna.client)).includes(own.id));
  await shut(f, ben.client, own.id, 'another employee');
  await shut(f, ceo, own.id, 'a later CEO');
  await shut(f, r.owner, own.id, 'the first CEO before user numbers are ready');
  const events = new OwnEvents(() => services);
  assert.equal(events.hides({ kind: 'owner', person: true }, 'chats', 'conversation.upserted', own), true);

  const room = await r.owner.call<ConversationSummary>('chats.create', { title: 'Lobby', access: 'company' });
  assert.equal(services.chats.get(room.id)!.settings.room, true);
  assert.equal(services.chats.get(room.id)!.settings.meeting, undefined);
  assert.equal(personMayJoin(services, room.id, ben.person.id), undefined);
  assert.equal(personMayJoin(services, room.id, f.carla.person.id), undefined);
  // The page's form names no agent: an employee's company room is made all the same.
  const yard = await anna.client.call<ConversationSummary>('chats.create', { title: 'Yard', agentIds: [], room: true });
  assert.equal(services.chats.get(yard.id)!.settings.room, true);
});

test('with two CEOs neither sees the other one’s meeting', async () => {
  const f = await setup();
  const { r, anna, carla, ceo, services } = f;
  const second: UserEntry = { n: 2, kind: 'human', name: 'Carla', role: 'ceo', ref: carla.person.id, status: 'active' };
  const numbers = new FakeNumbers(r.bus, { user: 1, device: 1 });
  for (const entry of [FIRST, second]) numbers.know({ list: 'users', entry });
  for (const n of [1, 2]) numbers.know({ list: 'devices', entry: { n, user: n, kind: 'pc', name: `PC ${n}`, key: `key_${n}`, commOnly: false, addedAt: 0 } });
  services.numbers = numbers;

  const hers = await ceo.call<ConversationSummary>('chats.create', { title: 'Hers', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id], firstMessage: `her ${WORD}` });
  await shut(f, r.owner, hers.id, 'the first CEO');
  assert.ok(personMayJoin(services, hers.id), 'no call for the first CEO');
  assert.ok((await f.listed(ceo)).includes(hers.id));
  assert.equal(personMayJoin(services, hers.id, carla.person.id), undefined);
  assert.ok((await f.listed(anna.client)).includes(hers.id));
  await ceo.call('chats.members', { id: hers.id, add: ['owner'] });
  assert.ok((await f.listed(r.owner)).includes(hers.id), 'invited by her, the first CEO is in');

  const mine = await r.owner.call<ConversationSummary>('chats.create', { title: 'Mine', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id], firstMessage: `my ${WORD}` });
  await shut(f, ceo, mine.id, 'the later CEO');
  assert.ok((await f.listed(r.owner)).includes(mine.id));
  assert.ok((await f.found(r.owner)).includes(mine.id));
});

test('the outside link of an invite-only meeting is closed to agents who are not in it', () => {
  const outsideLink = 'https://meet.google.com/abc-defg-hij';
  const chat = { id: 'c1', settings: { meeting: 'restricted' as const, outsideLink }, members: [{ memberId: 'ag_in' }, { memberId: 'ag_left', leftAt: 1 }] };
  const url = meetingUrlOf(outsideLink)!;
  assert.equal(closedBy([chat], url, 'ag_in'), undefined);
  assert.equal(closedBy([chat], url, 'ag_out'), chat);
  assert.equal(closedBy([chat], url, 'ag_left'), chat);
});

test('a new company meeting holds every person, so each one lists it – also who joins later', async () => {
  const f = await setup();
  const { r, anna, ben, carla, holds } = f;
  const off = keepEveryoneIn(f.services);
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'All hands', access: 'company', agentIds: [] });
  for (const person of [anna, ben, carla]) assert.ok(holds(id, person.person.id), person.person.name);
  assert.ok((await f.listed(anna.client)).includes(id), 'an employee lists it');
  assert.ok((await f.listed(f.ceo)).includes(id), 'a later CEO lists it');
  const late = await r.join('Dora Lind');
  assert.ok(holds(id, late.person.id), 'who joins later');
  off();
});

test('with one CEO too, a meeting the CEO is not invited to stays shut, also on the CEO’s phone', async () => {
  const f = await setup();
  const { r, anna, services } = f;
  const numbers = new FakeNumbers(r.bus, { user: 1, device: 1 });
  numbers.know({ list: 'users', entry: FIRST });
  numbers.know({ list: 'devices', entry: { n: 1, user: 1, kind: 'pc', name: 'PC', key: 'key_1', commOnly: false, addedAt: 0 } });
  services.numbers = numbers;

  const { id } = await anna.client.call<ConversationSummary>('chats.create', { title: 'Hers', access: 'restricted', firstMessage: `her ${WORD}` });
  await shut(f, r.owner, id, 'the CEO');
  assert.ok(personMayJoin(services, id), 'no call for the CEO');
  assert.equal(new OwnEvents(() => services).theirsFor({ kind: 'owner', page: true })?.(id), true, 'nor any event');
  const working: AgentActivity[] = [{ agentId: 'ag_research', runId: 'run_1', note: 'reads', startedAt: 1, conversationId: id, chats: [id] }];
  assert.deepEqual(new OwnEvents(() => services).work({ kind: 'owner', page: true }, { active: working }).active, [{ agentId: 'ag_research', runId: 'run_1', note: '', startedAt: 1 }], 'nor where the agent works');
  const phone = { user: FIRST, device: { n: 2, user: 1, kind: 'phone', name: 'Phone', key: 'key_2', commOnly: true, addedAt: 0 } } as unknown as Peer;
  const wire = { k: 'messages', id: 'm1', by: 'x', s: { conversation_id: id } } as unknown as Parameters<NonNullable<ReturnType<typeof phoneChats>>['give']>[0];
  const given = phoneChats(services, phone);
  assert.ok(given, 'the phone has something left out');
  assert.equal(given.give(wire), undefined, 'none of its lines');
  assert.ok((await f.listed(anna.client)).includes(id));
});

test('what happens in an invite-only meeting stays out of other agents’ prompts, the runs they find and what gets summed up', async () => {
  const f = await setup();
  const { r, anna, services } = f;
  teamRows(services);
  const make = (access: 'restricted' | 'company') => r.owner.call<ConversationSummary>('chats.create', { title: `${access} ${WORD}`, access, agentIds: ['ag_research'], people: [anna.person.id] });
  const closed = await make('restricted'), open = await make('company');
  for (const { id } of [closed, open]) services.chats.send({ conversationId: id, authorId: 'ag_research', authorKind: 'agent', body: `${WORD} said here` });

  const told = toldLatelySection(services, 'ag_manager');
  assert.ok(told.includes(open.id) && !told.includes(closed.id), told);
  const runs = [closed, open].map(({ id }) => ({ agentId: 'ag_research', conversationId: id, startedAt: services.clock.now() })) as unknown as AgentActivity[];
  const writing = writingNowSection(services as unknown as Parameters<typeof writingNowSection>[0], 'ag_manager', runs);
  assert.ok(writing.includes(open.id) && !writing.includes(closed.id), writing);

  const run = (conversation_id: string) => ({ agent_id: 'ag_research', conversation_id, task_id: null, split_id: null });
  assert.ok(runReach(services.db, 'ag_manager')(run(open.id)), 'a teammate finds the run of a company meeting');
  assert.equal(runReach(services.db, 'ag_manager')(run(closed.id)), undefined, 'never of an invite-only one');
  assert.equal(runReach(services.db, 'ag_research')(run(closed.id)), 'mine');
  [closed, open].forEach(({ id }, n) => services.db.run("INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at, ended_at, model) VALUES (?, 'ag_research', ?, 'message', 'done', 1, 2, 'm')", [`run_${n}`, id]));
  assert.deepEqual(services.db.all<{ id: string }>(`SELECT id FROM runs WHERE ${NOT_FROM_MEETING}`).map((row) => row.id), ['run_1'], 'its turns are not summed up into notes');
  assert.deepEqual([shutMeeting(services.db, closed.id), shutMeeting(services.db, closed.id, 'ag_research'), shutMeeting(services.db, open.id)], [true, false, false]);
});

test('a to-do made in an invite-only meeting carries none of its words to others, nor does a to-do made in its room', async () => {
  const f = await setup();
  const { r, anna, services } = f;
  teamRows(services);
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id] });
  const said = services.chats.send({ conversationId: id, authorId: anna.person.id, authorKind: 'human', body: `the ${WORD} plan` });
  const todo = (title: string, conversationId: string) => services.tasks.create({ title, conversationId, assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_research' });

  const task = todo(`${WORD} task`, id);
  assert.equal(keepLine(services, task.id, said), false, 'the line is not copied out');
  const room = threadOf(services, task.id).id;
  const lines = services.chats.messages(room, { limit: 20 }).map((line) => (line.kind === 'status' ? line.meta.status?.text : line.body));
  assert.ok(lines.includes(LINE_ELSEWHERE) && !lines.join(' ').includes(WORD), lines.join(' | '));
  // one with a person in its room (told lately reads only such chats), one made on a wake of its own kind
  const inner = services.tasks.create({ title: `${WORD} inner`, conversationId: room, assigneeKind: 'human', assigneeId: anna.person.id, createdBy: 'ag_research' });
  const innerRoom = threadOf(services, inner.id).id;
  const quiet = services.tasks.create({ title: `${WORD} quiet`, conversationId: id, origin: ORIGINS.quiet, assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_research' });
  assert.equal(shutMeeting(services.db, threadOf(services, quiet.id).id, 'ag_manager'), true, 'a quiet pickup keeps the meeting');

  for (const chat of [id, room, innerRoom]) {
    assert.equal(shutMeeting(services.db, chat, 'ag_manager'), true, chat);
    assert.equal(shutMeeting(services.db, chat, 'ag_research'), false, chat);
    services.chats.send({ conversationId: chat, authorId: 'ag_research', authorKind: 'agent', body: `${WORD} noted` });
  }
  const run = (runId: string, conversationId: string | null, taskId: string | null) =>
    services.db.run("INSERT INTO runs (id, agent_id, conversation_id, task_id, trigger, status, started_at, ended_at, model) VALUES (?, 'ag_research', ?, ?, 'message', 'done', 1, 2, 'm')", [runId, conversationId, taskId]);
  run('run_room', room, null);
  run('run_inner', innerRoom, inner.id);
  run('run_task', null, task.id);
  run('run_open', null, null);
  assert.deepEqual(turnsBetween(services.db, 'ag_research', 0, 10).map((turn) => turn.id), ['run_open']);
  assert.equal(runReach(services.db, 'ag_manager')({ agent_id: 'ag_research', conversation_id: innerRoom, task_id: null, split_id: null }), undefined);

  const told = toldLatelySection(services, 'ag_manager');
  assert.ok(![id, room, innerRoom].some((chat) => told.includes(chat)), told);
  const digest = collectDigestInput(services, 0, services.clock.now() + 1, '');
  assert.ok(!JSON.stringify(digest ?? {}).includes(WORD), JSON.stringify(digest));
});

test('a to-do typed in the room of a meeting’s to-do, raised as a security request or made by a split’s part is part of the meeting', async () => {
  const f = await setup();
  const { r, anna, services } = f;
  const { id } = await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'], people: [anna.person.id] });
  const mine = { assigneeKind: 'agent' as const, assigneeId: 'ag_research', createdBy: 'ag_research' };
  const task = services.tasks.create({ title: 'Plan', conversationId: id, ...mine });
  const typed = services.tasks.create({ title: 'Typed', origin: chatOrigin(task.id), ...mine }); // as tasks/line.ts writes it
  const asked = services.tasks.create({ title: 'Allow it?', assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { source: 'security', label: 'Security request' } }, { askedIn: id });
  const ctx = { agent: services.org!.get('ag_research')!, runId: 'run_part', mode: 'manager', services, signal: new AbortController().signal, status: () => {}, split: { parentConversationId: id } } as unknown as ToolContext;
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title: 'From a part' } as never, ctx);
  const part = JSON.parse(String((out.content[0] as { text?: string }).text)).taskId as string;
  for (const made of [typed.id, asked.id, part]) assert.equal(shutMeeting(services.db, made, 'ag_manager'), true, made);
});
