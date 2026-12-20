// B-057 S13 – a task's splits stop with its turns: when the person ends a task (cancel, finish, remove – tasks/owners.ts
// stopRuns) or takes it back ("Give to me" – tasks/human.ts makeMine), SplitService.stop({ taskId }) stops exactly
// the groups split by a turn on that task – running parts aborted on their lanes, waiting ones and a group whose turn
// still runs stopped, no parent wake – while the groups of other tasks and chats run on. An agent's end of a task stops
// nothing (like the task's turns); 02.12.2026 (task_52zcqqxn): the person's end of a to-do inside a quest stops its splits too.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { stopRuns } from '../../../src/runtime/tasks/owners.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import type { RuntimeServices, SplitService } from '../../../src/runtime/contracts.ts';
import type { TaskServiceImpl } from '../../../src/runtime/tasks/service.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { agent, harness } from '../chat/harness.ts';
import { part, world, type World } from './fixture.ts';

/** Four groups: two split on task_A (one still waiting for its turn's end), one on task_B, one in a chat. */
function groups(w: World) {
  const onTask = (agentId: string, runId: string, taskId: string, title: string, end = true) => {
    const view = w.splits.create(w.ctx({ agentId, runId, taskId, thread: taskId, conversationId: undefined }), { goal: `Work on ${taskId}`, parts: [part(`${title} 1`), part(`${title} 2`, { after: [1] })] });
    if (end) w.splits.afterParentTurn(runId, 'done');
    return view.id;
  };
  const a = onTask('ag_ava', 'run_a', 'task_A', 'A');
  const b = onTask('ag_ava', 'run_b', 'task_B', 'B');
  const waiting = onTask('ag_ben', 'run_a2', 'task_A', 'A again', false);
  const chat = w.splits.create(w.ctx({ agentId: 'ag_ben', runId: 'run_chat' }), { goal: 'Chat work', parts: [part('C')] }).id;
  w.splits.afterParentTurn('run_chat', 'done');
  return { a, b, waiting, chat };
}

const statusOf = (w: World, groupId: string) => w.splits.list({ groupId })[0]?.status;

test('stop({ taskId }) stops exactly the groups split on that task; other tasks and chats run on', () => {
  const w = world();
  const g = groups(w);
  const running = (groupId: string) => w.splits.list({ groupId })[0].splits.filter((split) => split.status === 'running').map((split) => split.id);
  const aRunning = running(g.a);
  assert.equal(aRunning.length, 1, 'part 1 runs, part 2 waits for it');
  assert.equal(w.splits.stop({ taskId: '' }, HUMAN_ID), 0, 'an empty task id is no wildcard');
  assert.equal(w.splits.stop({ taskId: 'task_none' }, HUMAN_ID), 0);
  assert.equal(w.splits.stop({ taskId: 'task_A' }, HUMAN_ID, undefined, true), 4, 'both parts of each task_A group (quiet, as stopRuns calls it)');
  assert.deepEqual(w.lanes.stopped, aRunning.map((splitId) => ({ splitId, why: 'human' })), 'the running part is aborted on its lane');
  assert.equal(statusOf(w, g.a), 'stopped');
  assert.equal(statusOf(w, g.waiting), 'stopped', 'a group whose turn still runs never starts');
  assert.ok(w.splits.list({ groupId: g.a })[0].splits.every((split) => split.status === 'stopped' && split.error === 'Stopped by the person.'));
  assert.equal(statusOf(w, g.b), 'running', 'another task\'s group runs on');
  assert.equal(statusOf(w, g.chat), 'running', 'a chat\'s group runs on');
  w.splits.afterParentTurn('run_a2', 'done');
  assert.equal(statusOf(w, g.waiting), 'stopped', 'its turn\'s end does not start it');
  w.lanes.end(aRunning[0], 'stopped');
  assert.equal(w.wakes.list('ag_ava').length, 0, 'the person ended the task: nobody is woken for its splits');
});

test('tasks/owners.ts stopRuns: the person ending a task stops its splits – a to-do in a quest too (task_52zcqqxn); an agent\'s end stops nothing', () => {
  const w = world();
  const g = groups(w);
  const t = { s: w.services } as unknown as TaskServiceImpl;
  const task = (over: Partial<Task> = {}) => ({ id: 'task_A', ...over }) as Task;
  stopRuns(t, task(), 'ag_ava');
  assert.equal(statusOf(w, g.a), 'running', 'an agent\'s end never cuts a turn or its splits (its turn is told instead)');
  stopRuns(t, task({ parentId: 'task_parent' }), HUMAN_ID);
  assert.deepEqual([statusOf(w, g.a), statusOf(w, g.waiting), statusOf(w, g.b), statusOf(w, g.chat)], ['stopped', 'stopped', 'running', 'running']);
  assert.equal(w.wakes.list('ag_ava').length + w.wakes.list('ag_ben').length, 0, 'the person ended the task itself: its splits wake nobody');
  // A failing split service never breaks the task's end.
  const broken = { s: { ...w.services, splits: { stop: () => { throw new Error('db gone'); } } } } as unknown as TaskServiceImpl;
  assert.doesNotThrow(() => stopRuns(broken, task({ id: 'task_B' }), HUMAN_ID));
});

