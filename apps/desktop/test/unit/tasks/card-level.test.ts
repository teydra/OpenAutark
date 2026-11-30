// A task given in a chat posts no card there (rebuild tasks P2, 30.11.2026 – a task never enters a chat; it replaces the
// silent/loud card of KI-Runde 17.11.2026): the chat gets no line, counts nothing unread, moves no row and notifies nobody;
// the chat is the task's origin and gives it its space. Whoever owns it hears of it on the task – a person by a notice
// that opens the task, an agent by a wake on it.
// Owns: these assertions only. Never: engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';

test('a task started in a chat posts no card: nothing unread, no notice from the chat; the chat is its origin', () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const direct = findOrCreateDirect(h.services, 'human', 'ag_ava', { createdBy: 'human' });
  const own = h.tasks.create({ conversationId: direct, title: 'Sort the backlog', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  assert.deepEqual(h.chats.messages(direct), [], 'no card, no line');
  assert.equal(h.chats.summary(direct).unread, 0);
  assert.deepEqual([own.conversationId, own.messageId, own.origin?.source], [undefined, undefined, `chat:${direct}`]);

  const todo = h.tasks.create({ conversationId: direct, title: 'Sign the contract', assigneeKind: 'human', createdBy: 'ag_ava' });
  assert.deepEqual(h.chats.messages(direct), [], 'a to-do for the person posts none either');
  const notice = h.notified.find((note) => note.taskId === todo.id);
  assert.equal(notice?.kind, 'todo', 'the person hears of it once');
  assert.equal(notice?.conversationId, undefined, 'the notice opens the task, not the chat');
});

test('the person handing an agent work in a group moves no row there; the task takes the group\'s space', () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const space = 'sp_brand001';
  h.db.run(`INSERT INTO spaces (id, name, kind, created_at) VALUES (?, 'Brand', 'brand', 0)`, [space]);
  const group = h.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Mobile apps', spaceId: space });
  h.clock.advance(1000);
  h.chats.send({ conversationId: group.id, authorId: 'human', authorKind: 'human', body: 'Morgen' });
  const spoke = h.chats.get(group.id)!.lastMessageAt ?? 0;
  h.clock.advance(1000);
  const given = h.tasks.create({ conversationId: group.id, title: 'Cut the trailer', assigneeId: 'ag_ava', createdBy: 'human' });
  assert.equal(h.chats.get(group.id)!.lastMessageAt, spoke, 'the chat does not move');
  assert.equal(h.chats.messages(group.id).length, 1, 'only the person\'s own line');
  assert.equal(given.spaceId, space, 'its space is its own now – taken from the chat it came from');
  assert.equal(given.origin?.label, 'Chat "Ava · Mobile apps"', 'named as the person sees it');
  assert.deepEqual(h.wakeRows().filter((row) => row.task_id === given.id).map((row) => [row.agent_id, row.conversation_id]), [['ag_ava', null]], 'its owner is woken on the task');
});
