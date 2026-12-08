// A person's first task answered where they look (07.12.2026, Sara's first-task test on 0.3.35: a task typed on the Tasks
// page ended "Done" in 26 s, its checklist only in the run log). The person's words stand in the task's room without a
// delivery (tasks/quick.ts firstLine), so no addressed mark named them (chat/addressed.ts) and the safety net kept the
// closing words internal – unless the agent happened to write a <chat> block itself (the soup task of the same test did).
// agents/turn-finish.ts personChat now reads it from the task row and the line (taskRequest): the request of the person who
// made or gave the task is its current agent owner's own – no stored mark, so an owner change and a turn on another PC
// (lines arrive there by sync, undelivered) hold too. Other lines stay as they were.
// Owns: these assertions only. Never: real engines, a model, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn, personChat } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { addressedSeqs, markAddressed } from '../../../src/runtime/chat/addressed.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import type { TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';

const ASK = 'Mach mir bitte eine Checkliste für morgen früh in der Bäckerei, mit drei Punkten.';
const LIST = 'Checkliste für morgen früh:\n\n1. Öfen vorheizen\n2. Teig aus der Kühlung\n3. Kasse vorbereiten';

function rig() {
  const h = setup();
  /** Ends `agentId`'s turn in the task's room with closing words `text` and no <chat> block; `during`: what its tools did. */
  const turn = async (agentId: string, taskId: string, text: string, options: { runId?: string; reason?: TurnRequest['reason']; during?: () => void } = {}) => {
    const request = h.request({ runId: options.runId ?? 'run_1', agentId, conversationId: taskId, taskId, reason: options.reason ?? 'task', control: { lastSeq: 0, steeredSeq: 0 } });
    const plan = (await planTurn(h.services, request))!;
    options.during?.();
    const seen = h.chats.messages(taskId, { limit: 50 }).at(-1)?.seq ?? 0;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: seen }, request, h.attempt({ text, stop: 'done' }));
  };
  const lines = (taskId: string, authorId?: string) => h.chats.messages(taskId, { limit: 50 }).filter((message) => message.kind === 'text' && (!authorId || message.authorId === authorId));
  return { ...h, turn, lines };
}

test('the failing case: a Tasks-page task closed quietly – the closing words stand as one visible line in its room, the request once', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: ASK }, HUMAN_ID); // the router places it with the only agent, Tom
  assert.equal(h.tasks.get(task.id)!.assigneeId, h.tom.id);
  const asked = h.lines(task.id, HUMAN_ID);
  assert.deepEqual(asked.map((message) => message.body), [ASK], 'the request is stored once');
  assert.equal(addressedSeqs(h.services, h.tom.id, task.id).size, 0, 'no stored mark: the rule is read at the turn\'s end');
  // what Opus did on 0.3.35: the checklist only as closing words, the task closed quiet in that turn, its result pointing at "the chat"
  await h.turn(h.tom.id, task.id, LIST, { during: () => h.tasks.finish(task.id, { status: 'done', summary: 'Checkliste im Chat geschickt.', quiet: true }, h.tom.id) });
  assert.equal(h.tasks.get(task.id)!.status, 'done');
  assert.deepEqual(h.lines(task.id, h.tom.id).map((message) => [message.body, message.silent]), [[LIST, false]], 'one visible line of the owner with the closing words');
  assert.deepEqual(h.lines(task.id, HUMAN_ID).map((message) => message.body), [ASK], 'still once');
  // the UI draws no second bubble of the same words (TaskStart): the stored line holds them
  assert.equal(startOf(h.tasks.get(task.id)!, task.id, h.chats.messages(task.id, { limit: 50 })), null);
  assert.notEqual(startOf(h.tasks.get(task.id)!, task.id), null, 'a room without that line still starts with the task');
});

test('a task made from an agent\'s message holds no line of the person – its quote is their request, answered in the room', async () => {
  const h = rig();
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  const chat = h.chats.create({ title: 'Bakery', agentIds: [ida.id], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: ida.id, body: ASK });
  const [task] = (await addLine(h.services, { text: '', clientId: 'q1', from: { message: line.id } }, HUMAN_ID)).tasks;
  if (h.tasks.get(task.id)!.assigneeId !== h.tom.id) await h.tasks.give(task.id, h.tom.id, HUMAN_ID); // the router's pick may be the writer: "Give to…"
  assert.deepEqual(h.lines(task.id), [], 'nothing stands under the person\'s name');
  await h.turn(h.tom.id, task.id, LIST);
  assert.deepEqual(h.lines(task.id, h.tom.id).map((message) => [message.body, message.silent]), [[LIST, false]]);
});

test('a task made from the owner\'s own message: the quote is not its own line there – the person\'s request is still unread and answered', async () => {
  const h = rig();
  const chat = h.chats.create({ title: 'Bakery', agentIds: [h.tom.id], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: h.tom.id, body: ASK });
  const [task] = (await addLine(h.services, { text: '', clientId: 'q1', from: { message: line.id } }, HUMAN_ID)).tasks;
  assert.equal(h.tasks.get(task.id)!.assigneeId, h.tom.id);
  await h.turn(h.tom.id, task.id, LIST);
  assert.deepEqual(h.lines(task.id, h.tom.id).map((message) => [message.body, message.silent]), [[LIST, false]]);
});

test('a status line takes no answer: the router\'s "→ Tom" line after the quoted request never outranks the person\'s newer line elsewhere', async () => {
  const h = rig();
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  const chat = h.chats.create({ title: 'Bakery', agentIds: [ida.id], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: ida.id, body: ASK });
  const [task] = (await addLine(h.services, { text: '', clientId: 'q1', from: { message: line.id } }, HUMAN_ID)).tasks;
  if (h.tasks.get(task.id)!.assigneeId !== h.tom.id) await h.tasks.give(task.id, h.tom.id, HUMAN_ID);
  h.clock.advance(1000);
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Where is the key?', deliver: false });
  markAddressed(h.services, asked, [h.tom.id]);
  h.clock.advance(1000);
  const routed = h.chats.status(task.id, { type: 'note', text: 'You → Tom', details: { taskId: task.id } }, { taskId: task.id });
  // marks are kept by seq: one on the status line's seq must not make it a line that awaits an answer
  markAddressed(h.services, { conversationId: task.id, seq: routed.seq, authorKind: 'human', authorId: HUMAN_ID }, [h.tom.id]);
  const plan = { agent: h.tom, conversationId: task.id, memberCursor: 0 };
  const control = { lastSeq: 0, steeredSeq: 0 };
  assert.equal(personChat(h.services, plan, { control, notes: [] }, routed.seq), task.id, 'the quote alone is a request');
  assert.equal(personChat(h.services, plan, { control: { ...control, others: new Map([[h.chat.id, { seq: asked.seq }]]) }, notes: [] }, routed.seq), h.chat.id);
});

test('owner change: after Tom hands the person\'s task to Ida, Ida owes the answer in its room; Tom\'s closing words there stay in his run log', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: ASK }, HUMAN_ID); // Tom, the only agent so far
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  await h.tasks.give(task.id, ida.id, h.tom.id);
  await h.turn(h.tom.id, task.id, 'Gave it to Ida.', { reason: 'message' });
  assert.deepEqual(h.lines(task.id, h.tom.id), [], 'no longer its owner: not his to answer');
  await h.turn(ida.id, task.id, LIST, { runId: 'run_2' });
  assert.deepEqual(h.lines(task.id, ida.id).map((message) => message.body), [LIST]);
  // the person's own to-do given to an agent after its words stand: the same rule, whichever came first
  const own = rig();
  const { task: todo } = await quickCreate(own.services, { text: ASK, at: Date.parse('2026-12-09T07:00:00Z') }, HUMAN_ID); // a time: the person's own
  await own.tasks.give(todo.id, own.tom.id, HUMAN_ID);
  await own.turn(own.tom.id, todo.id, LIST);
  assert.deepEqual(own.lines(todo.id, own.tom.id).map((message) => message.body), [LIST]);
});

test('a turn on another PC: the request arrived by sync, undelivered, with no local mark – the answer still stands in the room', async () => {
  const h = rig();
  const task = h.tasks.create({ title: ASK, notes: '', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  const room = threadOf(h.services, task.id, h.tom.id).id;
  h.chats.send({ conversationId: room, body: ASK, authorId: HUMAN_ID, authorKind: 'human', taskId: task.id, deliver: false }); // as sync writes it
  assert.equal(addressedSeqs(h.services, h.tom.id, room).size, 0);
  await h.turn(h.tom.id, task.id, LIST);
  assert.deepEqual(h.lines(task.id, h.tom.id).map((message) => message.body), [LIST]);
  // a person's line of another task, or an agent's line, in the same room is no request of this one
  const other = rig();
  const t2 = other.tasks.create({ title: 'Other', notes: '', assigneeKind: 'agent', assigneeId: other.tom.id, createdBy: HUMAN_ID });
  const room2 = threadOf(other.services, t2.id, other.tom.id).id;
  other.chats.send({ conversationId: room2, body: 'Not this task.', authorId: HUMAN_ID, authorKind: 'human', taskId: 'tk_elsewhere', deliver: false });
  await other.turn(other.tom.id, t2.id, LIST);
  assert.deepEqual(other.lines(t2.id, other.tom.id), [], 'no request of this task: the closing words stay internal');
});
