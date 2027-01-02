// Declining and removing to-dos (F06): todos.decline cancels the to-do with the result
// {summary 'Declined: …', answer {declined, reason}}, posts the person's line "I can't do this: <reason>" (B-076,
// no "Cancelled" line beside it) and wakes the author as for a typed line – once, also when sent twice. todos.remove deletes only to-dos the person
// added. A To-do-only phone may do both. Also: what counts as a decline answer.
// Owns: these assertions only. Never: real engines, timers or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declineOf } from '../../../src/runtime/tasks/decline.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { agent } from '../chat/harness.ts';
import { TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

function askFixture(t: { after: (fn: () => void) => void }) {
  const f = rpcFixture({ table: createHandlerTable() }); // the whole table: the person's line is tasks.addLine (task-center.ts)
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const ask = (block: string) => {
    const body = `For you – I need these before the course recording on Friday:\n\`\`\`ui\n${block}\n\`\`\``; // A3 (04.12.2026): what the ask is about
    const message = f.chats.postAgentMessage(chat.id, 'ag_ava', `run_${Math.random().toString(36).slice(2)}`, { body, state: 'final' });
    const blocks = uiBlocksOf(body);
    const [todo] = f.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index));
    return { message, todo };
  };
  const receipts = (taskId: string) => f.chats.messages(chat.id).filter((item) => item.kind === 'answer' && item.taskId === taskId);
  const answerWakes = () => f.wakeRows().filter((wake) => wake.agent_id === 'ag_ava' && (wake.reason === 'message' || wake.reason === 'answer'));
  return { f, chat, ask, receipts, answerWakes, phone: new TestClient(f.server, TODO_ONLY) };
}

test('todos.decline: cancelled with the reason, the person\'s line "I can\'t do this: …", the author woken – once', async (t) => {
  const { f, chat, ask, receipts, answerWakes, phone } = askFixture(t);
  const { message, todo } = ask('{"important":true,"type":"record","mode":"audio","instructions":"Read the welcome aloud, please.","script":"Welcome to the course"}');
  f.db.run('DELETE FROM wakes');

  const view = await phone.call<TaskView>('todos.decline', { id: todo.id, reason: '  I prefer an AI voice  ', clientId: 'dec-1' });
  assert.equal(view.status, 'dropped');
  assert.deepEqual(view.result, {
    summary: 'Declined: I prefer an AI voice', evidence: [{ kind: 'note', label: 'Declined: I prefer an AI voice' }],
    verification: 'reported_by_human', answer: { declined: true, reason: 'I prefer an AI voice' },
  });
  assert.ok(!f.tasks.todos().some((item) => item.id === todo.id), 'it left the For-you list');
  const [receipt] = receipts(todo.id);
  assert.equal(receipt.body, "I can't do this: I prefer an AI voice");
  assert.equal(receipt.replyTo, message.id);
  assert.equal(receipt.authorId, HUMAN_ID);
  assert.ok(!f.chats.messages(chat.id).some((item) => item.kind === 'status' && item.taskId === todo.id), 'no "Cancelled: …" line beside it');
  const wakes = answerWakes();
  assert.deepEqual(wakes.map((wake) => [wake.reason, wake.conversation_id, wake.task_id, wake.note]), [['message', chat.id, null, null]], 'as for a typed line');

  // Sent again (a retry, or another device): the same to-do, no second receipt or wake.
  const again = await phone.call<TaskView>('todos.decline', { id: todo.id, reason: 'Other words', clientId: 'dec-2' });
  assert.equal(again.result?.summary, 'Declined: I prefer an AI voice');
  assert.equal(receipts(todo.id).length, 1);
  assert.equal(answerWakes().length, 1);
});
