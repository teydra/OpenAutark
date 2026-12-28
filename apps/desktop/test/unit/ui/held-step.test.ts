// The held step's card inside the chat that asked (11.12.2026, task 24.1.16 – a tester's older-person run in Secure mode:
// the step waited inside the chat turn and the chat showed nothing; the card offered five choices). The chat finds the
// card by the same open to-do the Tasks page draws (its ledger.askedIn) – one source, answered in one place, gone
// everywhere –, and the card shows Allow once, No, More: the lasting choices stand behind More.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { activity } from '../../../src/ui/lib/store.ts';
import { dropTask, putTask } from '../../../src/ui/lib/task-map.ts';
import { atToastTarget } from '../../../src/ui/lib/store-events.ts';
import { doingText } from '../../../src/ui/chat/live-text.ts';
import { heldIn } from '../../../src/ui/tasks/asks.ts';
import { approvalWidget } from '../../../src/runtime/tasks/approval-todo.ts';
import { secureWords } from '../../../src/shared/text/permission-words.ts';
import { SECURITY_LABELS } from '../../../src/shared/model/security-settings.ts';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';

type Options = { options: Array<{ value: string; label: string; more?: boolean }>; moreLabel?: string };

function view(id: string, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human', priority: 0,
    ledger: {}, sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
  } as TaskView;
}
const request = { agentName: 'Tom', sentence: 'I want to look into the folder “Documents”.', capability: 'read' as const, place: { kind: 'folder' as const, value: '/var/tmp/x/Documents' } };
/** The person's permission ask for a step held in `room` (runtime/tasks/approval-todo.ts openApprovalTodo). */
const ask = (id: string, room: string, extra: Partial<TaskView> = {}) => view(id, {
  assigneeKind: 'human', assigneeId: undefined, createdBy: 'system', widget: approvalWidget(request), ledger: { askedIn: room }, ...extra,
});

test('a chat shows the open permission ask its turn holds – the same to-do; answered, declined or removed, it is gone', () => {
  assert.equal(heldIn('ch_held0001'), undefined, 'nothing held: no card');
  putTask(ask('task_ask00001', 'ch_held0001'));
  assert.equal(heldIn('ch_held0001')?.id, 'task_ask00001', 'the card in the chat is that to-do');
  assert.equal(heldIn('ch_other001'), undefined, 'another chat shows nothing');
  putTask(ask('task_ask00001', 'ch_held0001', { status: 'done', rev: 2 }));
  assert.equal(heldIn('ch_held0001'), undefined, 'answered in Tasks or the notice: gone from the chat too');
  putTask(ask('task_ask00002', 'ch_held0001'));
  putTask(ask('task_ask00002', 'ch_held0001', { status: 'dropped', rev: 2 }));
  assert.equal(heldIn('ch_held0001'), undefined, 'No: gone');
  putTask(ask('task_ask00003', 'ch_held0001'));
  dropTask('task_ask00003');
  assert.equal(heldIn('ch_held0001'), undefined, 'removed (its job ended): gone');
});

test('one card at a time: the oldest ask of the chat first, the next when it is answered; a plain to-do is no card', () => {
  putTask(ask('task_ask00012', 'ch_held0002', { createdAt: 20 }));
  putTask(ask('task_ask00011', 'ch_held0002', { createdAt: 10 }));
  assert.equal(heldIn('ch_held0002')?.id, 'task_ask00011');
  putTask(ask('task_ask00011', 'ch_held0002', { createdAt: 10, status: 'done', rev: 2 }));
  assert.equal(heldIn('ch_held0002')?.id, 'task_ask00012');
  putTask(view('task_plain001', { assigneeKind: 'human', assigneeId: undefined, ledger: { askedIn: 'ch_held0003' } }));
  assert.equal(heldIn('ch_held0003'), undefined, 'the person\'s own to-do without a widget is not an ask');
});

test('the card shows Allow once, No, More: the lasting choices stand behind More', () => {
  const en = approvalWidget(request) as unknown as Options;
  assert.deepEqual(en.options.filter((o) => !o.more).map((o) => o.label), ['Allow once', 'No']);
  assert.deepEqual(en.options.filter((o) => o.more).map((o) => o.label), [`Always: ${SECURITY_LABELS.read}`, 'Always: /var/tmp/x/Documents']);
  assert.equal(en.moreLabel, 'More');
  assert.deepEqual(en.options.map((o) => o.value), ['once', 'setting', 'place', 'decline'], 'the answers keep their values and order');
});

test('the card no longer says where to change the mode (Switch to Trust AI is behind More)', () => {
  assert.equal(secureWords('this PC'), 'Secure mode is on for this PC, so Autark asks you first.');
  assert.equal(secureWords(undefined), 'Secure mode is on for your computer, so Autark asks you first.', 'the only computer: no host name (#640)');
});

test('any choice may put options behind its More: the block keeps the flag', () => {
  const [result] = parseUiFence('{"type":"choice","question":"Which one?","options":["A",{"label":"B","more":true}]}');
  const block = (result as unknown as { block: Options }).block;
  assert.deepEqual(block.options.map((o) => [o.label, o.more === true]), [['A', false], ['B', true]]);
});

test('the notice for a held step stays away from the chat that shows its card, and the live line says it waits', () => {
  putTask(ask('task_ask00021', 'ch_held0004'));
  const push = { taskId: 'task_ask00021' }; // the to-do's own push has no conversationId (give.ts)
  assert.equal(atToastTarget(push, { view: 'chat', id: 'ch_held0004' }), true, 'in the chat that asked: the card is the notice');
  assert.equal(atToastTarget(push, { view: 'chat', id: 'ch_other004' }), false, 'in another chat the notice still shows');
  assert.match(doingText({ step: 'Running echo listed', chats: ['ch_held0004'] }), /^Waits for you/, 'a chat turn held in that chat waits');
  assert.doesNotMatch(doingText({ step: 'Running echo listed', chats: ['ch_other004'] }), /^Waits/, 'in another chat it keeps its step');
});

test('the line of the run an ask names says it waits; its agent\'s other turn and the part beside it keep their step', () => {
  const step = 'Running echo listed';
  putTask(ask('task_ask00031', 'ch_held0005', { ledger: { askedIn: 'ch_held0005', askedFor: 'task_work0031', askedRun: 'run_part1' } }));
  activity.value = [{ agentId: 'ag_tom', runId: 'run_part1', note: '', startedAt: 1 }];
  const split = { id: 'sp_1' };
  assert.match(doingText({ runId: 'run_part1', split, step, taskId: 'task_work0031', chats: ['ch_held0005'] }), /^Waits for you/);
  assert.equal(doingText({ runId: 'run_part2', split, step, taskId: 'task_work0031', chats: ['ch_held0005'] }), step);
  assert.equal(doingText({ runId: 'run_main', step, taskId: 'task_work0031', chats: ['ch_held0005'] }), step, 'the task\'s own turn goes on');
  assert.equal(doingText({ runId: 'run_chat', step, chats: ['ch_held0005'] }), step, 'so does the chat\'s');
  activity.value = [];
  assert.match(doingText({ runId: 'run_main', step, taskId: 'task_work0031' }), /^Waits for you/, 'that run is over: its task waits');
});
