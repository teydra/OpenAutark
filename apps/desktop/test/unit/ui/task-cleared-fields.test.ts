// A newer copy of a task replaces the older one: what an update cleared (its quest, its date, its wait) is absent in the new
// copy and must be gone on the window's one task map (src/ui/lib/task-map.ts) – for the PC's views and for a phone's rows.
// Owns: these assertions. Never: a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { dropTask, putTask, taskViews } from '../../../src/ui/lib/task-map.ts';

const AT = Date.UTC(2026, 11, 16, 9, 0);
const row = (id: string, extra: Partial<TaskView> = {}): TaskView => ({
  id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human', priority: 0, ledger: {},
  sort: 0, rev: 1, createdAt: AT, updatedAt: AT, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
});
const timed: Partial<TaskView> = { parentId: 'task_quest', at: AT, status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'a yes', since: AT } };

test('a detached step loses its quest, its date and its wait', (t) => {
  t.after(() => { dropTask('task_quest'); dropTask('task_step'); });
  putTask(row('task_quest', { kind: 'quest' }));
  putTask(row('task_step', timed));
  assert.deepEqual(taskViews.value.get('task_quest')?.progress, { done: 0, total: 1 });

  putTask(row('task_step', { rev: 2 }));
  const step = taskViews.value.get('task_step')!;
  assert.deepEqual([step.parentId, step.at, step.waitingOn], [undefined, undefined, undefined]);
  assert.deepEqual(taskViews.value.get('task_quest')?.progress, { done: 0, total: 0 }, 'the quest no longer counts it');
});

test('a step a parent carries drops cleared fields too and keeps what only the view knows', (t) => {
  t.after(() => { dropTask('task_quest'); dropTask('task_step'); });
  putTask(row('task_step', { ...timed, conversationTitle: 'Launch chat', running: true }));
  const { steps: _steps, progress: _progress, conversationTitle: _title, running: _running, ...plain } = row('task_step', { rev: 2, parentId: 'task_quest' });
  putTask(row('task_quest', { kind: 'quest', steps: [plain] }));
  const step = taskViews.value.get('task_step')!;
  assert.deepEqual([step.at, step.waitingOn], [undefined, undefined]);
  assert.deepEqual([step.conversationTitle, step.running], ['Launch chat', true]);
});
