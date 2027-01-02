// The held step's card inside the chat that asked (11.12.2026, task 24.1.16 – a tester's older-person run in Secure mode:
// the step waited inside the chat turn and the chat showed nothing; the card offered five choices). The chat finds the
// card by the same open to-do the Tasks page draws (its ledger.askedIn) – one source, answered in one place, gone
// everywhere –, and the card shows Allow once, No, More: the lasting choices stand behind More.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { dropTask, putTask } from '../../../src/ui/lib/task-map.ts';
import { heldIn } from '../../../src/ui/tasks/asks.ts';
import { approvalWidget } from '../../../src/runtime/tasks/approval-todo.ts';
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
