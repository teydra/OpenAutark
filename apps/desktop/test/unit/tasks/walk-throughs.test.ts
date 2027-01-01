// The two walk-throughs of the tasks plan (docs/plans/tasks.md §2.8, §2.9; rebuild tasks P2 + P3, 30.11.2026): a task never
// enters a chat – it stands at once, its owner's turn runs in the task's room, its parts are handed on with no 1:1 and no
// card, whoever waits hears it on the task, and the person hears the end once. Nothing of the job is written into any
// chat: every line stands in a task's room – one log per task (P4): a part's turn, lines and asks are in its top task's
// room, no part has a room of its own. P5: a line that names nobody goes to the person's assistant and stands as the task's
// first log line (A); a chip that names someone sends it to them (B). Quiet progress: tasks/quiet-progress.test.ts.
// 04.12.2026: an ask says what it is about and stands as its asker's line in the task's room (A3); a give carries doneWhen (A4).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { WakeReason } from '../../../src/shared/model/runs.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { taskInRoom } from '../../../src/runtime/tasks/thread.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { agent } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';
import { runToday } from '../tools/today.ts';

function world() {
  const h = setup();
  const before = new Set(h.db.all<{ id: string }>('SELECT id FROM conversations').map((row) => row.id));
  /** Every line written outside a task's room – a chat line, a card, a status line in a chat. */
  const outside = () => h.db.all<{ chat: string; kind: string; body: string }>(
    'SELECT m.conversation_id AS chat, m.kind, m.body FROM messages m WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = m.conversation_id)');
  /** Conversations made since the start that are no task's room – a work room, a 1:1. */
  const newChats = () => h.db.all<{ id: string }>('SELECT id FROM conversations').map((row) => row.id).filter((id) => !before.has(id) && !h.tasks.get(id));
  /** `agentId`'s one queued wake on `taskId`, as the dispatcher would start it. */
  const wakeOn = (agentId: string, taskId: string) => {
    const rows = h.wakeRows().filter((row) => row.agent_id === agentId && row.task_id === taskId);
    assert.equal(rows.length, 1, `${agentId} has one wake on ${taskId}`);
    return rows[0];
  };
  /** The turn that wake starts: its plan (the chat it runs in) and the tool context of that turn. */
  const turn = async (agentId: string, taskId: string) => {
    const wake = wakeOn(agentId, taskId);
    h.db.run('DELETE FROM wakes WHERE agent_id = ? AND task_id = ?', [agentId, taskId]);
    const plan = await planTurn(h.services, h.request({ runId: `run_${agentId}`, agentId, conversationId: wake.conversation_id ?? undefined, taskId, reason: wake.reason as WakeReason, notes: wake.note ? [{ text: wake.note, at: 0 }] : [] }));
    assert.ok(plan, `${agentId}'s turn on ${taskId} runs`);
    const ctx: ToolContext = {
      agent: h.org.get(agentId)!, runId: `run_${agentId}`, mode: 'general', taskId, services: h.services as RuntimeServices,
      signal: new AbortController().signal, status: () => {}, ...(plan.conversationId ? { conversationId: plan.conversationId } : {}),
    };
    return { plan, wake, ctx };
  };
  const run = async (ctx: ToolContext, name: string, args: Record<string, unknown>) => {
    const out = await runToday(taskTools, name, args as Record<string, unknown>, ctx);
    const text = String((out.content[0] as { text?: string }).text);
    assert.equal(out.isError, undefined, text);
    return JSON.parse(text) as { taskId: string; status: string };
  };
  const notices = (taskId: string, kind: string) => h.notified.filter((note) => note.taskId === taskId && note.kind === kind);
  return { ...h, outside, newChats, wakeOn, turn, run, notices };
}

const SHOT: Attachment = { fileId: 'a'.repeat(64), name: 'supplier.png', mime: 'image/png', size: 2048 };

test('walk-through A (§2.8): a quick to-do from the phone bubble – it stands at once, the assistant works in its room, the person hears when it is theirs and once at the end; nothing ever appears in a chat', async () => {
  const h = world();
  h.org.add(agent('ag_mia', 'Mia', { template: 'secretary', role: 'Assistant' }));
  // 1–3: the bubble sends what the Tasks field sends – the one door (tasks.addLine) with the words, the screenshot, its
  // client id and its origin, no target: the person's assistant gets it (P5, the default receiver).
  const words = 'Order the 40 mm screws, and check whether another shop has them cheaper.';
  const send = () => addLine(h.services, { text: words, clientId: 'bubble-58', attachments: [SHOT], from: 'phone' }, HUMAN_ID);
  const [task] = (await send()).tasks;
  assert.equal((await send()).tasks[0].id, task.id, 'a resend from the outbox answers the first task');
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')?.n, 1);
  assert.equal(task.assigneeId, 'ag_mia', 'the assistant is the default receiver');
  assert.deepEqual(task.files, [SHOT], 'the screenshot stands with the task');
  const firstLines = h.chats.messages(task.id, { limit: 50 }).filter((line) => line.kind === 'text');
  assert.deepEqual(firstLines.map((line) => [line.authorId, line.body, line.attachments.map((file) => file.name)]), [[HUMAN_ID, words, ['supplier.png']]], 'its first log line: the person\'s words with the screenshot, once');
  assert.equal(task.conversationId, undefined, 'in no chat');
  assert.equal(task.messageId, undefined, 'no card anywhere');
  assert.equal(task.origin?.source, 'phone', 'the bubble names itself (P7): the phone is the task\'s origin');
  // 4: Mia's wake is on the task – no chat – and her turn runs in the task's room.
  assert.equal(h.wakeOn('ag_mia', task.id).conversation_id, null);
  const first = await h.turn('ag_mia', task.id);
  assert.equal(first.plan.conversationId, task.id, 'the turn runs in the task\'s room');
  assert.equal(h.chats.lead(task.id), 'ag_mia', 'its owner leads the room');
  assert.ok(!h.chats.list({ includeHidden: true }).some((chat) => chat.id === task.id), 'the room is in no chat list');
  const compare = await h.run(first.ctx, 'tasks.add', { title: 'Compare prices for 40 mm screws' });
  const order = await h.run(first.ctx, 'tasks.add', { title: 'Order the 40 mm screws', for: 'person', after: [compare.taskId] });
  assert.equal(h.tasks.get(task.id)!.kind, 'quest', 'split into parts');
  assert.deepEqual(h.tasks.get(task.id)!.steps.map((part) => part.id), [compare.taskId, order.taskId]);
  assert.equal(h.tasks.get(order.taskId)!.status, 'waiting', 'the person\'s part comes after Mia\'s');
  assert.equal(h.tasks.get(compare.taskId)!.origin?.source, 'phone', 'a part comes from where its task came from');
  // 5: Mia's result makes the person's part due – they hear it once, on the task.
  const notedBefore = h.notified.length;
  await h.run(first.ctx, 'tasks.update', { id: compare.taskId, status: 'done', result: 'Cheapest at Schraubenland: 4.20 € per 100.' });
  assert.equal(h.tasks.get(order.taskId)!.status, 'open', 'the person\'s part is due: Needs you');
  const due = h.notified.slice(notedBefore).filter((note) => note.taskId === order.taskId);
  assert.equal(due.length, 1, 'one notice');
  assert.match(String(due[0].body), /Schraubenland/, 'with what came out before it');
  assert.equal(due[0].conversationId, undefined, 'it opens the task, no chat');
  // 6: the person orders and taps Done – the last part wakes the task's owner, who closes it; the person hears the end once.
  h.tasks.finish(order.taskId, { status: 'done', summary: 'Ordered' }, HUMAN_ID);
  const child = h.wakeOn('ag_mia', task.id);
  assert.equal(child.conversation_id, null);
  assert.match(String(child.note), /^Every to-do of "Order the 40 mm screws/);
  const last = await h.turn('ag_mia', task.id);
  assert.equal(last.plan.conversationId, task.id);
  await h.run(last.ctx, 'tasks.update', { status: 'done', result: 'Ordered at Schraubenland.' });
  assert.equal(h.notices(task.id, 'done').length, 1, 'the end, once');
  assert.deepEqual(h.outside(), [], 'nothing of it was ever written into a chat');
  assert.deepEqual(h.newChats(), [], 'no 1:1, no work room');
});

test('phone bubble: two separate sends with the same words are two tasks, a late retry is not a third; only the first has a screenshot', async () => {
  const h = world();
  h.org.add(agent('ag_mia', 'Mia', { template: 'secretary', role: 'Assistant' }));
  const send = async (clientId: string, attachments: Attachment[]) =>
    (await addLine(h.services, { text: 'Check the layout', clientId, attachments, from: 'phone' }, HUMAN_ID)).tasks[0];
  const first = await send('bubble-a', [SHOT]);
  const next = await send('bubble-b', []);
  assert.notEqual(first.id, next.id);
  assert.equal((await send('bubble-a', [SHOT])).id, first.id);
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')?.n, 2);
  for (const [id, files] of [[first.id, [SHOT]], [next.id, []]] as const) {
    const lines = h.chats.messages(id, { limit: 50 }).filter((line) => line.kind === 'text');
    assert.deepEqual(lines.map((line) => line.attachments), [files]);
    assert.deepEqual(h.tasks.get(id)!.files ?? [], files);
    h.wakeOn('ag_mia', id);
  }
});

test('walk-through B (§2.9): a bigger job to the manager, split into parts – no chat, no 1:1 between agents, every wake on the task, one notice at the end', async () => {
  const h = world();
  for (const [id, name, role] of [['ag_max', 'Max', 'Manager'], ['ag_ida', 'Ida', 'DevOps'], ['ag_leo', 'Leo', 'Build'], ['ag_tom2', 'Tom', 'QA']]) h.org.add(agent(id, name, { role }));
  // 1: typed into the field, then "Give to… › Max" on the task.
  const [typed] = (await addLine(h.services, { text: 'Get Windows code signing done: buy a certificate, sign the build, test the installer on a clean VM.', clientId: 'field-204' }, HUMAN_ID)).tasks;
  const task = await h.tasks.give(typed.id, 'ag_max', HUMAN_ID);
  assert.equal(task.assigneeId, 'ag_max');
  // 2: Max plans and makes three parts in the task's room.
  const max = await h.turn('ag_max', task.id);
  assert.equal(max.plan.conversationId, task.id);
  const pick = await h.run(max.ctx, 'tasks.add', { title: 'Pick and buy the certificate', for: 'person', notes: 'Windows warns on every unsigned installer; I buy the certificate you pick and sign with it.', ask: { type: 'choice', question: 'Which certificate?', options: ['A: Sectigo OV', 'B: DigiCert EV'] } });
  const sign = await h.run(max.ctx, 'tasks.add', { title: 'Sign the build', for: 'ag_ida', doneWhen: 'The Windows build is signed with the new certificate.', after: [pick.taskId] });
  const test = await h.run(max.ctx, 'tasks.add', { title: 'Test the installer on a clean VM', for: 'ag_tom2', doneWhen: 'The signed installer runs on a clean Windows 11 VM.', after: [sign.taskId] });
  assert.deepEqual(h.newChats(), [], 'no chat, no 1:1 between Max and Ida');
  assert.equal(h.notices(pick.taskId, 'todo').length, 1, 'the person hears the ask once: Needs you');
  // 3: the person picks B; the part ends and Ida is woken on hers – on the task, in no chat.
  h.db.run('DELETE FROM wakes');
  h.tasks.answer({ taskId: pick.taskId, answer: { value: 'B: DigiCert EV' }, by: HUMAN_ID });
  assert.equal(h.tasks.get(pick.taskId)!.status, 'done');
  assert.equal(h.wakeOn('ag_ida', sign.taskId).conversation_id, null);
  // 4: Ida works in the task's room (one log, P4); she needs a value from the person: an ask, Needs you again, one notice; the answer reaches her on her part.
  const ida = await h.turn('ag_ida', sign.taskId);
  assert.equal(ida.plan.conversationId, task.id, 'a part\'s turn runs in its task\'s room');
  assert.ok(h.chats.members(task.id).some((member) => member.memberId === 'ag_ida' && member.role !== 'lead'), 'Ida is in it; Max leads it');
  assert.equal(h.chats.lead(task.id), 'ag_max');
  const host = await h.run(ida.ctx, 'tasks.add', { title: 'Which build server signs?', for: 'person', notes: 'I sign the build on the server you name; the signing tool runs there.', ask: { type: 'form', fields: [{ name: 'host', label: 'Build server' }] } });
  assert.equal(h.tasks.get(host.taskId)!.parentId, task.id, 'the ask goes into the task');
  assert.equal(h.notices(host.taskId, 'todo').length, 1);
  h.tasks.answer({ taskId: host.taskId, answer: { values: { host: 'build-02' } }, by: HUMAN_ID });
  // A3 rule 1 (04.12.2026): her ask is her line in the person's to-do, the person's answer their line there – it wakes her as a line does.
  assert.ok(h.chats.messages(host.taskId, { limit: 200 }).some((line) => line.kind === 'answer' && line.authorId === HUMAN_ID && /build-02/.test(line.body)), 'the answer stands in the to-do\'s own room');
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_ida' && row.reason === 'message' && row.conversation_id === host.taskId && row.task_id === sign.taskId), 'the answer reaches the asker, on her own part');
  // A line typed there later reaches her on her own part too; the to-do's own room took nobody out of the quest's.
  assert.equal(taskInRoom(h.services, host.taskId, 'ag_ida'), sign.taskId);
  assert.equal(taskInRoom(h.services, pick.taskId, 'ag_max'), task.id);
  for (const id of [HUMAN_ID, 'ag_max', 'ag_ida']) assert.ok(h.chats.members(task.id).some((member) => member.memberId === id), `${id} is in the quest's room`);
  // 5: Ida hands her part to Leo – he is woken on it; nobody gets a 1:1.
  h.db.run('DELETE FROM wakes');
  await h.run(ida.ctx, 'tasks.update', { id: sign.taskId, for: 'ag_leo' });
  assert.equal(h.wakeOn('ag_leo', sign.taskId).conversation_id, null);
  assert.deepEqual(h.newChats(), [], 'no 1:1 between Ida and Leo');
  // 6: Leo signs, Tom tests with evidence; the last part wakes Max, who closes the task; the person hears the end once.
  const leo = await h.turn('ag_leo', sign.taskId);
  await h.run(leo.ctx, 'tasks.update', { status: 'done', result: 'Signed with the EV certificate.' });
  const tom = await h.turn('ag_tom2', test.taskId);
  assert.equal(tom.plan.conversationId, task.id);
  await h.run(tom.ctx, 'tasks.update', { status: 'done', result: 'Installs and starts on a clean Windows 11 VM.', evidence: [{ kind: 'check', label: 'Clean VM install' }] });
  const ready = h.wakeRows().filter((row) => row.agent_id === 'ag_max' && row.task_id === task.id && /Every to-do of/.test(String(row.note))); // joined with the earlier word of Leo's part
  assert.equal(ready.length, 1, 'the last part wakes the task\'s owner');
  assert.equal(ready[0].conversation_id, null);
  const close = await h.turn('ag_max', task.id);
  assert.equal(close.plan.conversationId, task.id);
  await h.run(close.ctx, 'tasks.update', { status: 'done', result: 'Windows builds are signed and tested.' });
  assert.equal(h.notices(task.id, 'done').length, 1, 'one notice: Done');
  // 7: the person typed in one field and read the progress only in the task; nothing went into a chat – one log: every line
  // of the job, its agents' parts too, stands in the task's room; only the to-dos for the person have a room of their own.
  assert.deepEqual(h.outside(), []);
  assert.deepEqual(h.newChats(), []);
  assert.deepEqual(h.db.all<{ chat: string }>('SELECT DISTINCT conversation_id AS chat FROM messages').map((row) => row.chat).sort(), [task.id, pick.taskId, host.taskId].sort());
  for (const part of [sign, test]) assert.equal(h.chats.get(part.taskId), undefined, 'an agent\'s part has no room of its own');
  assert.ok(h.chats.messages(task.id, { limit: 200 }).some((line) => line.taskId === sign.taskId && /Ida → Leo/.test(line.body)), 'a part\'s event names the part, in the task\'s room');
});
