// Shared rooms (owner 26.12.2026: the agents' work on one feature belongs in one chat he can find; runtime/chat/shared-rooms.ts,
// chat/conversation-repo.ts taskRooms, rpc/handlers/chats.ts chats.list { rooms }): a task's room two or more agents wrote text
// in is marked `shared` and named by its task, in the list and in the event an open window hears; chats.list gives such rooms
// only when asked, the newest first and none archived; a colleague gets only the rooms of tasks they read.
// Owns: these assertions only. Never: real engines, timers or network, or how the window draws them (ui/team-activity.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sharedRooms } from '../../../src/runtime/chat/shared-rooms.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { OWNER, rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';
import { agent } from './harness.ts';

/** A company with Tom and Mara, the owner's window, and `say`: a line in a chat, a minute after the one before. */
function office() {
  const f = rpcFixture({ table: createHandlerTable() });
  f.org.add(agent('ag_tom', 'Tom'));
  f.org.add(agent('ag_mara', 'Mara'));
  const room = (title: string): string => {
    const task = f.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_mara' }); // both agents are in its room
    return threadOf(f.services, task.id, HUMAN_ID).id;
  };
  const say = (conversationId: string, authorId: string, extra: { kind?: 'status' } = {}): void => {
    f.clock.advance(60_000);
    f.chats.send({ conversationId, authorId, body: `A line from ${authorId}`, ...extra });
  };
  return { f, room, say, owner: new TestClient(f.server, OWNER) };
}

const ids = (chats: readonly ConversationSummary[]): string[] => chats.map((chat) => chat.id);

test('a task\'s room is shared once a second agent wrote text in it – not for one agent\'s many or a status line', (t) => {
  const { f, room, say } = office();
  t.after(f.cleanup);
  const id = room('Cut the launch video');
  const shared = () => f.chats.summary(id).shared;
  assert.equal(f.chats.summary(id).task, true);
  assert.equal(shared(), undefined, 'nobody wrote');
  say(id, 'ag_tom');
  say(id, 'ag_tom');
  assert.equal(shared(), undefined, 'one agent alone');
  say(id, 'ag_mara', { kind: 'status' });
  assert.equal(shared(), undefined, 'a status line is no word of hers');
  f.events.length = 0;
  say(id, 'ag_mara');
  assert.equal(shared(), true);
  const heard = f.events.filter((one) => one.event === 'conversation.upserted').map((one) => one.data as ConversationSummary).find((chat) => chat.id === id);
  assert.deepEqual([heard?.task, heard?.shared, heard?.displayTitle], [true, true, 'Cut the launch video'], 'an open window hears it with the line, and can name it');
});

test('a person joining the task takes its room out of Team activity even after two agents wrote in it', (t) => {
  const { f, room, say } = office();
  t.after(f.cleanup);
  const id = room('Finish the launch');
  say(id, 'ag_tom');
  say(id, 'ag_mara');
  assert.equal(f.chats.summary(id).shared, true);
  say(id, HUMAN_ID);
  assert.equal(f.chats.summary(id).shared, undefined);
  assert.deepEqual(sharedRooms(f.db), []);
});

test('a chat that is no task\'s room is never marked, however many agents write in it', (t) => {
  const { f, say } = office();
  t.after(f.cleanup);
  const chat = f.chats.create({ title: 'Planning', agentIds: ['ag_tom', 'ag_mara'], createdBy: 'ag_tom', humans: false });
  say(chat.id, 'ag_tom');
  say(chat.id, 'ag_mara');
  assert.equal(f.chats.summary(chat.id).shared, undefined);
  assert.deepEqual(sharedRooms(f.db), []);
});

test('chats.list { rooms }: the shared rooms behind the chats, newest first, named by their task; without it none', async (t) => {
  const { f, room, say, owner } = office();
  t.after(f.cleanup);
  const chat = f.chats.create({ title: 'Launch', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const [first, second, alone, old] = [room('Cut the launch video'), room('Write the press text'), room('Order the cake'), room('Last year\'s party')];
  for (const id of [old, second, first]) { say(id, 'ag_tom'); say(id, 'ag_mara'); }
  say(alone, 'ag_tom');
  f.chats.archive(old);
  const plain = ids(await owner.call<ConversationSummary[]>('chats.list', { includeHidden: true }));
  assert.ok(plain.includes(chat.id));
  assert.ok(![first, second, alone, old].some((id) => plain.includes(id)), 'every other caller gets the list it had');
  const listed = await owner.call<ConversationSummary[]>('chats.list', { includeHidden: true, rooms: true });
  assert.deepEqual(ids(listed), [...plain, first, second], 'not the room of one agent, not the archived one');
  assert.deepEqual(listed.slice(plain.length).map((one) => [one.displayTitle, one.task, one.shared]), [['Cut the launch video', true, true], ['Write the press text', true, true]]);
  assert.deepEqual(sharedRooms(f.db, 1), [first], 'the limit keeps the newest');
  assert.deepEqual(sharedRooms(f.db, 1, { search: 'press' }), [second], 'the newest matching room, not a filter on the newest one');
  const found = await owner.call<ConversationSummary[]>('chats.list', { includeHidden: true, rooms: true, search: 'mara PRESS' });
  assert.deepEqual(ids(found), [second], 'search uses the displayed task title and agent names');
});

test('a co-CEO’s room limit counts only company chats whose task they may read', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const { id: personId } = await r.owner.call<{ id: string }>('people.save', { name: 'Anna', role: 'ceo' });
  const ceo = r.device(personId, 'Phone').client;
  const origin = r.chats.create({ agentIds: ['ag_manager'], createdBy: HUMAN_ID, title: '' });
  const open = r.tasks.create({ title: 'Launch', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  const hidden = await r.tasks.createTo({ conversationId: origin.id, title: 'Private task', createdBy: 'ag_manager' }, 'ag_research');
  const system = r.tasks.create({ title: 'App only', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  const meeting = r.tasks.create({ title: 'Call', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  for (const task of [open, hidden, system, meeting]) {
    const { id } = threadOf(r.services, task.id, 'ag_manager');
    r.clock.advance(60_000);
    for (const authorId of ['ag_manager', 'ag_research']) r.chats.send({ conversationId: id, authorId, body: 'A line' });
  }
  r.db.run("UPDATE conversations SET settings = json_set(settings, '$.system', 'app') WHERE id = ?", [system.id]);
  r.db.run("UPDATE conversations SET settings = json_set(settings, '$.room', 1) WHERE id = ?", [meeting.id]);
  assert.deepEqual(sharedRooms(r.db), [hidden.id, open.id]);
  assert.deepEqual(sharedRooms(r.db, 1), [hidden.id], 'neither app nor meeting rooms take a slot for the owner');
  assert.deepEqual(sharedRooms(r.db, 1, { personId }), [open.id], 'no inaccessible room takes the only slot');
  const listed = await ceo.call<ConversationSummary[]>('chats.list', { rooms: true });
  assert.deepEqual(ids(listed.filter((chat) => chat.shared)), [open.id]);
});

test('a task owned or made by a person stays with Tasks, and a member gets no unrelated agent room', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const anna = await r.join('Anna');
  const rooms = [anna.person.id, HUMAN_ID].map((createdBy, at) => {
    const task = r.tasks.create({ title: at ? 'Payroll' : 'Record the intro', assigneeKind: 'agent', assigneeId: at ? 'ag_secret' : 'ag_research', createdBy });
    const id = threadOf(r.services, task.id, 'ag_manager').id;
    for (const authorId of ['ag_manager', at ? 'ag_secret' : 'ag_research']) r.chats.send({ conversationId: id, authorId, body: 'A line' });
    return id;
  });
  for (const id of rooms) assert.equal(r.chats.summary(id).shared, undefined);
  const internal = r.tasks.create({ title: 'Review', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  const internalRoom = threadOf(r.services, internal.id, 'ag_manager').id;
  for (const authorId of ['ag_manager', 'ag_research']) r.chats.send({ conversationId: internalRoom, authorId, body: 'A line' });
  assert.deepEqual(sharedRooms(r.db), [internalRoom]);
  const listed = (await anna.client.call<ConversationSummary[]>('chats.list', { includeHidden: true, rooms: true })).filter((chat) => chat.shared);
  assert.deepEqual(listed, []);
});
