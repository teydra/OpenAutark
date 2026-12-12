// Pure task/to-do view helpers (src/ui/tasks/model.ts, todo-model.ts, work-model.ts): progress text, owners, "Show
// as…", widget icons.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { progressLabel, progressPercent } from '../../../src/ui/tasks/model.ts';
import { askTargetOf, showAsOptions, widgetIcon } from '../../../src/ui/tasks/todo-model.ts';
import { ownerOf } from '../../../src/ui/tasks/work-model.ts';

const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
let seq = 0;

function task(patch: Partial<TaskView> = {}): TaskView {
  seq++;
  return {
    id: patch.id ?? `task_${seq}`, kind: 'todo', conversationId: 'ch_a', title: `Task ${seq}`, notes: '', status: 'open', assigneeKind: 'team',
    createdBy: 'human', requester: 'human', priority: 0, ledger: {}, sort: seq, rev: 1, createdAt: NOW - 1000 * seq, updatedAt: NOW,
    steps: [], progress: { done: 0, total: 0 }, conversationTitle: 'Alpha', running: false,
    ...patch,
  };
}


test('progress helpers', () => {
  assert.equal(progressLabel({ done: 6, total: 10 }), '6 of 10');
  assert.equal(progressLabel({ done: 0, total: 0 }), '');
  assert.equal(progressPercent({ done: 1, total: 3 }), 33);
  assert.equal(progressPercent({ done: 5, total: 3 }), 100);
  assert.equal(progressPercent({ done: 0, total: 0 }), 0);
});

test('a task owner: an agent, or the team while it has none', () => {
  assert.deepEqual(ownerOf({ assigneeKind: 'agent', assigneeId: 'ag_x' }), { kind: 'agent', id: 'ag_x' });
  assert.deepEqual(ownerOf({ assigneeKind: 'agent' }), { kind: 'team' });
});

test('a to-do answer goes to the task; "Show as" is for human to-dos only', () => {
  const human = task({ assigneeKind: 'human', createdBy: 'ag_1', widget: { type: 'approve', action: 'Pay' } });
  assert.deepEqual(askTargetOf(human), { kind: 'task', taskId: human.id });
  assert.ok(showAsOptions(human).length > 0);
  assert.equal(showAsOptions(task({ assigneeKind: 'agent' })).length, 0);
});

test('widget icons follow the widget type and record mode', () => {
  assert.equal(widgetIcon({ type: 'record', mode: 'video' }), 'camera');
  assert.equal(widgetIcon({ type: 'record', mode: 'audio' }), 'microphone');
  assert.equal(widgetIcon({ type: 'timer', label: 'x' }), 'clock');
  assert.equal(widgetIcon(undefined), 'check-circle');
});

