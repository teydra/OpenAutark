// B-054 return path (src/runtime/tasks/human.ts answer, answer-receipt.ts, decline.ts): a to-do with no
// chat and no message is answered and declined like any other – the answer is stored on its row, no
// line is posted anywhere and the author agent is woken on its task with no chat (never a hidden
// one), the person's line in its note. A line the person typed (tasks/quick.ts) has no chat either, nor does a to-do only
// started in a chat (rebuild tasks P2). A to-do from an ask block in a chat keeps the person's line there (B-076: and its
// author is woken as for a typed line).
// 04.12.2026 (A3 rule 1): an agent's ask with no line answers into its task's room, as a line there; only the person's own
// to-do stays chat-free.
// Owns: these assertions only. Never: real timers or model calls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager', createdAt: 1 }));
  const messages = () => h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n;
  return { ...h, messages };
}

const confirm = { type: 'confirm', instructions: 'Approve the newsletter text' } as const;

test('an agent\'s ask with no line (from before 04.12.2026): the answer is stored on the row and is the person\'s line in the to-do\'s own room', () => {
  const h = setup();
  const parent = h.tasks.create({ title: 'Send the newsletter', assigneeId: 'ag_mara', createdBy: 'ag_mara' });
  const todo = h.tasks.create({ title: 'Approve the text', assigneeKind: 'human', widget: confirm, createdBy: 'ag_mara', parentId: parent.id });
  assert.equal(todo.conversationId, undefined);
  assert.equal(todo.messageId, undefined);
  const answered = h.tasks.answer({ taskId: todo.id, answer: { confirmed: true }, by: HUMAN_ID });
  assert.equal(answered?.status, 'done');
  assert.deepEqual(h.tasks.get(todo.id)?.result?.answer, { confirmed: true }, 'the answer stays on the to-do');
  const lines = h.chats.messages(todo.id, { limit: 20 }).filter((message) => message.kind === 'answer');
  assert.deepEqual(lines.map((message) => [message.authorId, message.taskId, message.body]), [[HUMAN_ID, todo.id, 'Done']], 'a part\'s ask: its own room, not its quest\'s');
  const wakes = h.wakeRows().filter((row) => row.agent_id === 'ag_mara' && (row.reason === 'answer' || row.reason === 'message'));
  assert.deepEqual(wakes.map((row) => [row.reason, row.conversation_id, row.task_id, row.note]), [['message', todo.id, parent.id, null]], 'woken as for a typed line there, on its own work: the parent task');
  assert.equal(h.tasks.answer({ taskId: todo.id, answer: { confirmed: true }, by: HUMAN_ID })?.id, todo.id, 'a double answer is harmless');
  assert.equal(h.chats.messages(todo.id, { limit: 20 }).filter((message) => message.kind === 'answer').length, 1);
});

test('declining an agent\'s ask with no line cancels it; the person\'s line "I can\'t do this: …" stands in its room and wakes its author', () => {
  const h = setup();
  const todo = h.tasks.create({ title: 'Call the venue', assigneeKind: 'human', widget: confirm, createdBy: 'ag_mara' });
  const declined = h.tasks.answer({ taskId: todo.id, answer: { declined: true, reason: 'No time' }, by: HUMAN_ID, decline: true });
  assert.equal(declined?.status, 'dropped');
  const lines = h.chats.messages(todo.id, { limit: 20 }).filter((message) => message.kind === 'answer');
  assert.deepEqual(lines.map((message) => [message.authorId, message.body]), [[HUMAN_ID, 'I can\'t do this: No time']]);
  const wakes = h.wakeRows().filter((row) => row.agent_id === 'ag_mara' && (row.reason === 'answer' || row.reason === 'message'));
  assert.deepEqual(wakes.map((row) => [row.reason, row.conversation_id]), [['message', todo.id]]);
});

test('B-054: the person\'s own chat-free to-do is answered on its row – no line anywhere, nobody to wake', () => {
  const h = setup();
  const todo = h.tasks.create({ title: 'Approve the text', assigneeKind: 'human', widget: confirm, createdBy: HUMAN_ID });
  const before = h.messages();
  assert.equal(h.tasks.answer({ taskId: todo.id, answer: { confirmed: true }, by: HUMAN_ID })?.status, 'done');
  assert.deepEqual(h.tasks.get(todo.id)?.result?.answer, { confirmed: true });
  assert.equal(h.messages(), before, 'no receipt posted anywhere');
  assert.deepEqual(h.wakeRows().filter((row) => row.reason === 'answer' || row.reason === 'message'), []);
});

test('a typed line (quickCreate) has no chat; a to-do from an ask in a chat still gets its receipt there; one only started there has none', async () => {
  const h = setup();
  const { task: typed } = await quickCreate(h.services, { text: 'Call the dentist', at: Date.parse('2026-12-09T09:00:00Z') }, HUMAN_ID); // a time: the person's own
  assert.equal(typed.conversationId, undefined);
  assert.deepEqual(typed.origin, { source: 'todo-list', label: 'To-do area' });
  const { task: given } = await quickCreate(h.services, { text: 'Book the dentist' }, HUMAN_ID); // rebuild tasks P5: the default receiver's task
  assert.equal(given.conversationId, undefined);
  assert.deepEqual(given.origin, { source: 'intake', label: 'Quick task' });

  const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_mara'], createdBy: HUMAN_ID });
  const said = h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Please approve the post.' });
  const todo = h.tasks.create({ conversationId: chat.id, title: 'Approve the post', assigneeKind: 'human', widget: confirm, createdBy: 'ag_mara' }, { anchor: said });
  h.tasks.answer({ taskId: todo.id, answer: { confirmed: true }, by: HUMAN_ID });
  assert.ok(h.chats.messages(chat.id, { limit: 20 }).some((message) => message.kind === 'answer' && message.taskId === todo.id && message.body === 'Done'), 'the person\'s line is in the chat');
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_mara' && (row.reason === 'answer' || row.reason === 'message')).map((row) => [row.reason, row.conversation_id, row.note]), [['message', chat.id, null]], 'woken as for a typed line');
  h.db.run('DELETE FROM wakes');
  const lines = h.chats.messages(chat.id, { limit: 50 }).length;
  const started = h.tasks.create({ conversationId: chat.id, title: 'Approve the banner', assigneeKind: 'human', widget: confirm, createdBy: 'ag_mara' });
  h.tasks.answer({ taskId: started.id, answer: { confirmed: true }, by: HUMAN_ID });
  assert.equal(h.chats.messages(chat.id, { limit: 50 }).length, lines, 'started in the chat, it lives in none: no receipt there');
  assert.ok(h.chats.messages(started.id, { limit: 20 }).some((message) => message.kind === 'answer' && message.body === 'Done'), 'its answer stands in its own room (A3 rule 1)');
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_mara').map((row) => [row.reason, row.conversation_id]), [['message', started.id]]);
});
