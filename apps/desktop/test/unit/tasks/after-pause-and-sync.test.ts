// A wait on tasks survives two edges (round 84 C and D, tasks/depends.ts): a prerequisite added during a pause is still
// waited on after the resume, and one step ending does not open a task while another prerequisite has not synced here yet.
// Owns: these assertions only. Never: real timers, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { HUMAN_ID as me } from '../../../src/shared/ids.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom', { createdAt: 1 }));
  const add = (title: string, dependsOn?: string[]) => h.tasks.create({ title, assigneeId: 'ag_tom', createdBy: 'ag_tom', ...(dependsOn ? { dependsOn } : {}) }).id;
  const get = (id: string) => h.tasks.get(id)!;
  const end = (id: string, status: 'done' | 'dropped') => h.tasks.finish(id, { status, summary: 'Ended' }, me);
  const wakesOf = (id: string) => h.wakeRows().filter((row) => row.task_id === id);
  return { ...h, add, get, end, wakesOf };
}

test('a prerequisite added during a pause is waited on after the resume, with no wake', () => {
  const { tasks, db, add, get, end, wakesOf } = setup();
  const review = add('Review'), draft = add('Draft');
  tasks.pause(review, me);
  tasks.update(review, { dependsOn: [draft] }, me);
  assert.equal(get(review).waitingOn?.on, 'paused', 'the pause stays');
  db.run('DELETE FROM wakes');
  const resumed = tasks.resume(review, me);
  assert.deepEqual([resumed.status, resumed.waitingOn?.on, resumed.waitingOn?.ids], ['waiting', 'task', [draft]]);
  assert.equal(wakesOf(review).length, 0, 'not free: nobody is woken');
  end(draft, 'done');
  assert.equal(get(review).status, 'open');
  assert.equal(wakesOf(review).length, 1);
});

test('a prerequisite still syncing keeps the wait when the other one is dropped; the last one dropped releases once', () => {
  const { db, add, get, end, wakesOf } = setup();
  const draft = add('Draft'), pending = add('Pending'), review = add('Review', [draft, pending]);
  db.run('DELETE FROM tasks WHERE id = ?', [pending]); // its row has not arrived on this PC yet
  end(draft, 'dropped');
  assert.deepEqual([get(review).status, get(review).waitingOn?.ids], ['waiting', [pending]]);
  assert.equal(wakesOf(review).length, 0);
  const solo = add('Draft 2'), next = add('Next', [solo]);
  end(solo, 'dropped');
  assert.equal(get(next).status, 'open');
  assert.equal(wakesOf(next).length, 1);
});
