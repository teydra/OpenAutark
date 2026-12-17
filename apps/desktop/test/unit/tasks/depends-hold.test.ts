// A dependency still holds (round 49 D and F, tasks/depends.ts): a removed task leaves every list that named it, and a
// Stop ends the same way through resume() and through status 'open'.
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
  const end = (id: string) => h.tasks.finish(id, { status: 'done', summary: 'Finished' }, me);
  /** A completion from another PC: the row changes, no finish runs here. */
  const synced = (id: string) => h.db.run("UPDATE tasks SET status = 'done' WHERE id = ?", [id]);
  const wakesOf = (id: string) => h.wakeRows().filter((row) => row.task_id === id);
  return { ...h, add, get, end, synced, wakesOf };
}

test('a removed prerequisite does not keep the other one from releasing after sync, in either order', () => {
  const { tasks, ownership, add, get, synced, wakesOf } = setup();
  for (const order of ['remove first', 'sync first']) {
    const draft = add('Draft'), art = add('Art'), print = add('Print', [draft, art]);
    if (order === 'sync first') synced(art);
    tasks.remove(draft, me);
    if (order === 'remove first') { assert.deepEqual(get(print).dependsOn, [art], order); synced(art); }
    ownership.recover();
    assert.equal(get(print).status, 'open', order);
    assert.equal(wakesOf(print).length, 1, order);
  }
});

test('a paused or finished waiter forgets a removed prerequisite too', () => {
  const { tasks, ownership, add, get, synced, end } = setup();
  const draft = add('Draft'), art = add('Art'), print = add('Print', [draft, art]), closed = add('Poster', [draft]);
  tasks.pause(print, me);
  end(closed);
  tasks.remove(draft, me);
  assert.equal(get(closed).dependsOn, undefined);
  assert.equal(tasks.resume(print, me).status, 'waiting');
  synced(art);
  ownership.recover();
  assert.equal(get(print).status, 'open');
});

test('a prerequisite that is only missing here (not synced yet) stays listed and keeps the wait', () => {
  const { db, ownership, add, get, synced } = setup();
  const draft = add('Draft'), art = add('Art'), print = add('Print', [draft, art]);
  db.run('DELETE FROM tasks WHERE id = ?', [draft]);
  synced(art);
  ownership.recover();
  assert.deepEqual([get(print).status, get(print).dependsOn], ['waiting', [draft, art]]);
});

test("status 'open' ends a Stop as resume() does: an unfinished prerequisite still holds, one wake once it is free", () => {
  const { tasks, db, add, get, end, wakesOf } = setup();
  const build = add('Build'), deploy = add('Deploy', [build]);
  tasks.pause(deploy, me);
  const rev = get(deploy).rev;
  db.run('DELETE FROM wakes');
  assert.throws(() => tasks.update(deploy, { status: 'open' }, me, rev - 1), /changed meanwhile/);
  assert.equal(get(deploy).waitingOn?.on, 'paused');
  const after = tasks.update(deploy, { status: 'open' }, me, rev);
  assert.deepEqual([after.status, after.waitingOn?.on, after.waitingOn?.ids], ['waiting', 'task', [build]]);
  assert.equal(wakesOf(deploy).length, 0, 'not free: nobody is woken');
  end(build);
  assert.equal(get(deploy).status, 'open');
  assert.equal(wakesOf(deploy).length, 1);
});

test("status 'open' on a Stop whose prerequisite ended meanwhile opens it with one wake; a wait not paused still opens by hand", () => {
  const { tasks, db, add, get, end, wakesOf } = setup();
  const build = add('Build'), deploy = add('Deploy', [build]);
  tasks.pause(deploy, me);
  end(build);
  db.run('DELETE FROM wakes');
  assert.equal(tasks.update(deploy, { status: 'open' }, me).status, 'open');
  assert.equal(wakesOf(deploy).length, 1);
  const next = add('Next'), ship = add('Ship', [next]);
  assert.equal(get(ship).status, 'waiting');
  assert.equal(tasks.update(ship, { status: 'open' }, me).status, 'open');
});