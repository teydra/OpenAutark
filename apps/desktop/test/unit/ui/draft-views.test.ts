// A draft line (the Android bubble's text, status 'draft', 12.12.2026) rides in the window's one task map like any row, but is no
// work: no Tasks list, count, search or phone copy holds it – only the "Recording interrupted" card reads it (draftViews).
// Owns: these assertions. Never: a real runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { dropTask, draftViews, heldTasks, putDrafts, putTask, replaceTasks, taskViews, tasks } from '../../../src/ui/lib/task-map.ts';

const row = (id: string, extra: Partial<TaskView> = {}): TaskView => ({
  id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human', priority: 0, ledger: {},
  sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
});
const draft = (id: string, rev = 1) => row(id, { status: 'draft', rev, ledger: { draft: { clientId: `c_${id}`, seq: 1 } } as never });

test('a draft is in the map for the card and in no work list', () => {
  replaceTasks([[row('task_open')]], false);
  putTask(draft('task_d1'));
  assert.deepEqual(draftViews.value.map((task) => task.id), ['task_d1']);
  assert.deepEqual([...taskViews.value.keys()], ['task_open']);
  assert.deepEqual(tasks.value.map((task) => task.id), ['task_open']);
  assert.deepEqual(heldTasks(10).map((task) => task.id), ['task_open'], 'a phone\'s copy of the work leaves it out');
});

test('a reload of the work keeps the drafts; the list of drafts replaces them (a sent or deleted one goes)', () => {
  replaceTasks([[row('task_open')]], false);
  assert.equal(draftViews.value.length, 1);
  putDrafts([draft('task_d2')]);
  assert.deepEqual(draftViews.value.map((task) => task.id), ['task_d2']);
  putTask(row('task_d2', { rev: 2 })); // sent: the same row is the normal line now
  assert.equal(draftViews.value.length, 0);
  assert.ok(taskViews.value.has('task_d2'));
  putTask(draft('task_d3'));
  dropTask('task_d3');
  assert.equal(draftViews.value.length, 0);
});
