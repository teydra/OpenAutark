// Einfach-Runde 2, point 14 (30.11.2026; owner: "one map of tasks by id and nothing else stored"): the window holds each task
// once (src/ui/lib/task-map.ts). The walk-through of VORSCHLAEGE.md: an agent finishes step 2 of an open quest – the Tasks list
// (taskIndex, the open work, Done today), the quest's detail (its steps and progress) and the task's bubble in a chat (the same
// view by id) show one state at once, an older copy of the step that a parent still carries never wins, and a reload, the
// finished window and a removal go through the same map.
// Owns: these assertions. Never: a real runtime (rpc.call is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task, TaskView } from '../../../src/shared/model/tasks.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { dropTask, finishedTasks, putTask, replaceTasks, setFinishedWindow, taskViews, tasks, todos } from '../../../src/ui/lib/task-map.ts';
import { childrenOf } from '../../../src/ui/tasks/page-model.ts';

const calls: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string) => { calls.push(method); throw new Error('no call expected'); };
const { taskIndex } = await import('../../../src/ui/tasks/page-data.ts');
const { fetchTask } = await import('../../../src/ui/tasks/task-cache.ts');

const DAY = Date.UTC(2026, 10, 30, 0, 0);
const row = (id: string, extra: Partial<TaskView> = {}): TaskView => ({
  id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human', requester: 'human', priority: 0, ledger: {},
  sort: 0, rev: 1, createdAt: DAY + 1, updatedAt: DAY + 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
});
const step = (n: number, extra: Partial<Task> = {}): Task => row(`task_step${n}`, { parentId: 'task_quest', sort: n, ...extra });
const quest = (steps: Task[], extra: Partial<TaskView> = {}) => row('task_quest', { kind: 'quest', title: 'Launch', steps, ...extra });

test('an agent finishes step 2 of an open quest: the list, the detail and the chat show the same state at once', async () => {
  setFinishedWindow(DAY);
  // the snapshot (store.loadAll): the open quest with its three to-dos nested, and the person's own to-do
  replaceTasks([[quest([step(1), step(2), step(3)])], [row('task_mine', { assigneeKind: 'human', assigneeId: undefined })]], true);
  assert.deepEqual(childrenOf(taskIndex.value).get('task_quest')?.map((task) => task.id), ['task_step1', 'task_step2', 'task_step3'], 'steps by parentId, in their order');
  assert.deepEqual(todos.value.map((task) => task.id), ['task_mine']);

  // the agent's finish arrives as the step's own event (the runtime does not send the quest again)
  putTask(row('task_step2', { parentId: 'task_quest', sort: 2, status: 'done', rev: 2, completedAt: DAY + 50, updatedAt: DAY + 50 }));
  const detail = taskViews.value.get('task_quest')!;
  assert.deepEqual(detail.progress, { done: 1, total: 3 }, 'the quest\'s detail counts it');
  assert.equal(detail.steps[1].status, 'done', 'its checklist shows it done');
  assert.equal(taskIndex.value.get('task_step2')?.status, 'done', 'the Tasks list reads the same row');
  assert.equal(taskViews.value.get('task_step2'), taskIndex.value.get('task_step2'), 'the chat\'s bubble (useTask by id) and the list hold one object, not a copy');
  assert.equal(await fetchTask('task_step2'), taskViews.value.get('task_step2'), 'a detail opened now needs no call');
  assert.deepEqual(calls, []);
  assert.deepEqual(tasks.value.map((task) => task.id).sort(), ['task_mine', 'task_quest', 'task_step1', 'task_step3'], 'out of the open work');
  assert.deepEqual(finishedTasks.value.map((task) => task.id), ['task_step2'], 'into Done today');

  // the quest comes again with an older copy of its steps (e.g. a rename): the step's newer row stays
  putTask(quest([step(1), step(2), step(3)], { title: 'Launch v2', rev: 2 }));
  assert.equal(taskViews.value.get('task_quest')?.title, 'Launch v2');
  assert.equal(taskViews.value.get('task_step2')?.status, 'done', 'an older copy never wins');
  assert.deepEqual(taskViews.value.get('task_quest')?.progress, { done: 1, total: 3 });
});

test('a removal, a reload and a new day go through the same map', () => {
  dropTask('task_step3');
  assert.deepEqual(taskViews.value.get('task_quest')?.steps.map((task) => task.id), ['task_step1', 'task_step2'], 'gone from the quest too');
  assert.equal(taskIndex.value.has('task_step3'), false);

  putTask(row('task_old', { status: 'done', completedAt: DAY - 5, updatedAt: DAY - 5 })); // an older task a chat opened
  // a reconnect: step 1 was finished meanwhile (the snapshot's quest says so), the person's to-do is gone
  replaceTasks([[quest([step(1, { status: 'done', rev: 3, completedAt: DAY + 60 }), step(2, { status: 'done', rev: 2, completedAt: DAY + 50 })], { rev: 3 })], [],
    [row('task_step1', { parentId: 'task_quest', sort: 1, status: 'done', rev: 3, completedAt: DAY + 60 })]], true);
  assert.deepEqual(todos.value, [], 'a to-do the snapshot no longer has is gone');
  assert.deepEqual(taskViews.value.get('task_quest')?.progress, { done: 2, total: 2 });
  assert.equal(taskViews.value.get('task_old')?.status, 'done', 'a task no list covers stays (its view refreshes it when shown)');

  setFinishedWindow(DAY + 86_400_000); // the next day
  assert.equal(taskViews.value.has('task_old'), false, 'what finished before the new day goes');
  assert.equal(taskViews.value.get('task_step1')?.status, 'done', 'a done step of an open quest stays with it');
  assert.deepEqual(finishedTasks.value, [], 'Done today starts empty');
  replaceTasks([], false);
});
