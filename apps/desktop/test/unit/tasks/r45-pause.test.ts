// 16.12.2026 (research round 45, B–D): the pause at the spend limit. A changed limit keeps what was already asked about
// (dollars, not a count), a pause keeps what the task waits on, and a threshold nobody was asked about stays open.
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

function world(limit = 1) {
  const h = harness();
  h.db.run('PRAGMA foreign_keys = OFF'); // the fake org keeps its agents in memory, not in the agents table
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  const ai = { taskSpendUsd: limit };
  Object.assign(h.services, { settings: { get: () => ({ profile: { timezone: 'UTC' }, ai }) } });
  const create = (title: string, dependsOn?: string[]) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId: tom.id, createdBy: HUMAN_ID, ...(dependsOn ? { dependsOn } : {}) });
  const task = create('Ship');
  let n = 0;
  /** One finished priced turn on the task, then the check every priced turn runs. */
  const charge = (usd: number) => {
    h.db.run(`INSERT INTO runs (id, agent_id, task_id, trigger, status, started_at, ended_at, cost_usd, cost_basis) VALUES (?, ?, ?, 'task', 'done', ?, ?, ?, 'api')`,
      [`run_${++n}`, tom.id, task.id, h.clock.now(), h.clock.now(), usd]);
    h.ownership.spentCheck(task.id);
  };
  const view = () => h.tasks.get(task.id)!;
  const paused = () => isPaused(view());
  const notes = () => h.chats.messages(task.id).filter((message) => /Autark paused this task/.test(message.body ?? ''));
  const resume = () => h.tasks.resume(task.id, HUMAN_ID);
  /** The wakes of the task's owner about it. */
  const woken = () => h.wakeRows().filter((row) => row.agent_id === tom.id && row.task_id === task.id);
  const dropWakes = () => h.db.run('DELETE FROM wakes');
  const finish = (id: string) => h.tasks.finish(id, { status: 'done', summary: 'Reviewed' }, HUMAN_ID);
  return { ...h, tom, ida, ai, task, create, charge, view, paused, notes, resume, woken, dropWakes, finish };
}

test('B: a raised limit asks again at its own first multiple, not only past the old count', () => {
  const h = world(1);
  h.charge(5.1);
  assert.equal(h.notes().length, 1);
  h.ai.taskSpendUsd = 10;
  h.resume();
  h.charge(4);
  assert.ok(!h.paused(), '$9.10 – under the new limit');
  h.charge(1);
  assert.ok(h.paused(), '$10.10 passed $10');
  assert.equal(h.notes().length, 2);
});

test('B: a lowered limit does not ask again about money already asked about; 0 is off and forgets nothing', () => {
  const h = world(10);
  h.charge(10.1);
  assert.ok(h.paused());
  h.resume();
  h.ai.taskSpendUsd = 0;
  h.charge(50);
  assert.ok(!h.paused(), 'off');
  h.ai.taskSpendUsd = 1;
  h.charge(-50); // back to $10.10 used
  assert.ok(!h.paused(), '$10 was already asked about');
  h.charge(1);
  assert.ok(h.paused(), '$11.10 passed $11');
  assert.equal(h.notes().length, 2);
});

test('B: a counter an older version stored (multiples of the limit) still counts', () => {
  const h = world(1);
  new KvRepo(h.db).set('task_spent', h.task.id, 2, h.clock.now());
  h.charge(2.5);
  assert.ok(!h.paused(), '$2 was asked about before the update');
  h.charge(1);
  assert.ok(h.paused());
});

test('C: a pause keeps what the task waits on; resume waits on it again and wakes nobody until it is done', () => {
  const h = world(1);
  const review = h.create('Review');
  h.tasks.update(h.task.id, { status: 'waiting', waitingOn: { on: 'task', ids: [review.id], why: 'Review first' } }, h.tom.id);
  h.charge(1.2);
  assert.ok(h.paused());
  h.dropWakes();
  h.resume();
  assert.equal(h.view().status, 'waiting');
  assert.equal(h.view().waitingOn?.on, 'task');
  assert.deepEqual(h.view().waitingOn?.ids, [review.id]);
  assert.equal(h.woken().length, 0);
  assert.throws(() => h.tasks.update(review.id, { dependsOn: [h.task.id] }, HUMAN_ID), /cannot come after/);
  h.finish(review.id);
  assert.equal(h.view().status, 'open');
  assert.equal(h.woken().length, 1);
});

test('C: a prerequisite that ended during the pause leaves nothing to wait on', () => {
  const h = world(1);
  const review = h.create('Review');
  h.tasks.update(h.task.id, { status: 'waiting', waitingOn: { on: 'task', ids: [review.id], why: 'Review first' } }, h.tom.id);
  h.charge(1.2);
  h.finish(review.id);
  assert.ok(h.paused(), 'the pause stays until the person ends it');
  assert.throws(() => h.create('Loop', [review.id, 'task_missing']));
  h.dropWakes();
  h.resume();
  assert.equal(h.view().status, 'open');
  assert.equal(h.view().waitingOn, undefined);
  assert.equal(h.woken().length, 1);
});

test('C: a task that comes after another still does after a Stop; a dependency taken away during the pause is gone', () => {
  const h = world(1);
  const review = h.create('Review');
  h.tasks.update(h.task.id, { dependsOn: [review.id] }, HUMAN_ID);
  h.tasks.pause(h.task.id, HUMAN_ID);
  h.resume();
  assert.equal(h.view().waitingOn?.on, 'task');
  h.tasks.pause(h.task.id, HUMAN_ID);
  h.tasks.update(h.task.id, { dependsOn: [] }, HUMAN_ID);
  h.resume();
  assert.equal(h.view().status, 'open');
});

test('C: handed on while paused, the dependency goes along; a wait on someone was the last owner\'s', async () => {
  const h = world(1);
  const review = h.create('Review');
  h.tasks.update(h.task.id, { status: 'waiting', waitingOn: { on: 'task', ids: [review.id], why: 'Review first' } }, h.tom.id);
  h.charge(1.2);
  await h.tasks.give(h.task.id, h.ida.id, HUMAN_ID);
  assert.equal(h.view().waitingOn?.on, 'task');
  assert.deepEqual(h.view().waitingOn?.ids, [review.id]);
  h.tasks.update(h.task.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Which one?' } }, h.ida.id);
  h.tasks.pause(h.task.id, HUMAN_ID);
  await h.tasks.give(h.task.id, h.tom.id, HUMAN_ID);
  assert.equal(h.view().status, 'open');
  assert.equal(h.view().waitingOn, undefined);
});

test('D: a threshold passed while the person had the task is asked about when an agent has it again, once', async () => {
  const h = world(1);
  await h.tasks.give(h.task.id, HUMAN_ID, HUMAN_ID);
  h.charge(1.2);
  h.charge(1);
  assert.ok(!h.paused(), 'no question on the person\'s own to-do');
  assert.equal(h.notes().length, 0);
  await h.tasks.give(h.task.id, h.tom.id, HUMAN_ID);
  h.charge(0.1);
  assert.ok(h.paused());
  assert.equal(h.notes().length, 1);
  h.resume();
  h.charge(0.1);
  assert.ok(!h.paused(), 'asked once');
});

test('D: what a running part adds while the task is paused is not asked about again', () => {
  const h = world(1);
  h.charge(1.2);
  h.charge(1);
  h.resume();
  h.charge(0.1);
  assert.ok(!h.paused());
  assert.equal(h.notes().length, 1);
});
