// Round 49 E+A: a direct reply goes to a task only when it is the one task waiting on the writer, however many other waits
// there are (tasks/transitions.ts waitIn); work handed on while it comes after unfinished work is announced once – when it
// is free (tasks/give.ts tellGiven, tasks/depends.ts).
// Owns: these assertions only. Never: real timers, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { waitIn } from '../../../src/runtime/tasks/transitions.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom', { createdAt: 1 }));
  h.org.add(agent('ag_ivy', 'Ivy', { createdAt: 2 }));
  const add = (title: string, more: Partial<Parameters<typeof h.tasks.create>[0]> = {}) => h.tasks.create({ title, assigneeId: 'ag_tom', createdBy: 'ag_tom', ...more });
  return { h, add };
}

const onPerson = { waitingOn: { on: 'who' as const, who: HUMAN_ID, why: 'Confirm' } };
const outside = { waitingOn: { on: 'outside' as const, why: 'Weather' } };

test('a direct reply finds the one wait on its writer among any number of other waits, and none when two wait on them', () => {
  const { h, add } = setup();
  const found = () => waitIn(h.tasks, 'direct', 'ag_tom', HUMAN_ID, true)?.title;
  for (let i = 0; i < 60; i++) { h.clock.advance(10); add(`Outside ${i}`, outside); }
  h.clock.advance(10);
  const order = add('Order', onPerson);
  assert.equal(found(), 'Order', 'the only one, behind 60 others');
  h.tasks.update(order.id, { status: 'open' }, 'ag_tom');
  add('Quote', onPerson);
  assert.equal(found(), 'Quote');
  h.tasks.update(order.id, { status: 'waiting', ...onPerson }, 'ag_tom');
  assert.equal(found(), undefined, 'two wait on the writer: the line settles neither');
});

test('blocked work handed to the person is announced once, when it is free', async () => {
  const { h, add } = setup();
  const draft = add('Draft');
  const review = add('Review', { dependsOn: [draft.id] });
  const notices = () => h.notified.filter((notice) => notice.taskId === review.id).map((notice) => notice.title);
  await h.tasks.give(review.id, HUMAN_ID, 'ag_tom');
  assert.deepEqual([h.tasks.get(review.id)!.status, notices()], ['waiting', []]);
  h.tasks.finish(draft.id, { status: 'done', summary: 'Draft is ready' }, 'ag_tom');
  assert.deepEqual(notices(), ['Ready: Review']);
});

test('blocked work handed to another agent wakes it once, when it is free', async () => {
  const { h, add } = setup();
  const draft = add('Draft');
  const review = add('Review', { dependsOn: [draft.id] });
  const wakes = () => h.wakeRows().filter((row) => row.agent_id === 'ag_ivy' && row.task_id === review.id).map((row) => row.note);
  await h.tasks.give(review.id, 'ag_ivy', 'ag_tom');
  assert.deepEqual([h.tasks.get(review.id)!.status, wakes()], ['waiting', []]);
  h.tasks.finish(draft.id, { status: 'done', summary: 'Draft is ready' }, 'ag_tom');
  assert.equal(wakes().length, 1);
  assert.match(String(wakes()[0]), /which my task "Review" waited on, is done: Draft is ready/);
});
