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

const calls: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string) => { calls.push(method); throw new Error('no call expected'); };
const { fetchTask } = await import('../../../src/ui/tasks/task-cache.ts');

const DAY = Date.UTC(2026, 10, 30, 0, 0);
const row = (id: string, extra: Partial<TaskView> = {}): TaskView => ({
  id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human', priority: 0, ledger: {},
  sort: 0, rev: 1, createdAt: DAY + 1, updatedAt: DAY + 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
});
const step = (n: number, extra: Partial<Task> = {}): Task => row(`task_step${n}`, { parentId: 'task_quest', sort: n, ...extra });
const quest = (steps: Task[], extra: Partial<TaskView> = {}) => row('task_quest', { kind: 'quest', title: 'Launch', steps, ...extra });

test('an agent finishes step 2 of an open quest: the list, the detail and the chat show the same state at once', async () => {
  setFinishedWindow(DAY);
  // the snapshot (store.loadAll): the open quest with its three to-dos nested, and the person's own to-do
  replaceTasks([[quest([step(1), step(2), step(3)])], [row('task_mine', { assigneeKind: 'human', assigneeId: undefined })]], true);
  assert.deepEqual(taskViews.value.get('task_quest')?.steps.map((task) => task.id), ['task_step1', 'task_step2', 'task_step3'], 'steps by parentId, in their order');
  assert.deepEqual(todos.value.map((task) => task.id), ['task_mine']);

  // the agent's finish arrives as the step's own event (the runtime does not send the quest again)
  putTask(row('task_step2', { parentId: 'task_quest', sort: 2, status: 'done', rev: 2, completedAt: DAY + 50, updatedAt: DAY + 50 }));
  const detail = taskViews.value.get('task_quest')!;
  assert.deepEqual(detail.progress, { done: 1, total: 3 }, 'the quest\'s detail counts it');
  assert.equal(detail.steps[1].status, 'done', 'its checklist shows it done');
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
