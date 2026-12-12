// Migration 131 on a database at schema 130: the person as a task's owner loses the id 'human'; the sync's unit index
// follows the rewrite (the same hash the sync would compute, so nothing is stamped again), a unit whose hash was already
// behind stays behind, and a row an older PC still sends with 'human' reads as the person's.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { compared, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { hashOf } from '../../../src/runtime/devices/sync/units.ts';
import { ownerOf, type Task } from '../../../src/shared/model/tasks.ts';
import { toTask } from '../../../src/shared/model/from-row.ts';

const T = 1_790_000_000_000;

test('migration 131: the person\'s tasks lose the id \'human\' and keep their place in the sync', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 130 });
  db.exec('ALTER TABLE tasks ADD COLUMN requester TEXT'); // today's TaskRepo writes it (migration 140)
  const repo = new TaskRepo(db);
  const put = (id: string, extra: Partial<Task> = {}) => repo.insert({
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human', requester: 'human', priority: 0, ledger: {}, sort: 0, rev: 0, createdAt: T, updatedAt: T, ...extra,
  });
  const raw = (id: string) => db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id])!;
  const syncHash = (id: string) => hashOf(compared(TABLE.get('tasks')!, { ...raw(id) }));
  const unit = (id: string) => db.get<{ h: string }>(`SELECT h FROM sync_units WHERE kind = 'tasks' AND key = ?`, [id])?.h;
  for (const id of ['task_known', 'task_behind']) {
    put(id);
    db.run(`UPDATE tasks SET assignee_id = 'human' WHERE id = ?`, [id]);
  }
  put('task_colleague', { assigneeId: 'per_anna0001' });
  const index = (id: string, h: string) => db.run(`INSERT INTO sync_units (kind, key, v, src, c, at, gone, h) VALUES ('tasks', ?, '1.1.1', '1.1', 1, ?, 0, ?)`, [id, T, h]);
  index('task_known', syncHash('task_known'));
  index('task_behind', 'an older state');

  assert.equal(toTask(raw('task_known')).assigneeId, undefined, 'read as the person\'s before and after');
  migrate(db);

  assert.equal(raw('task_known').assignee_id, null);
  assert.equal(unit('task_known'), syncHash('task_known'), 'the rewrite is no new change');
  assert.equal(unit('task_behind'), 'an older state', 'a change not yet stamped still is one');
  assert.equal(raw('task_colleague').assignee_id, 'per_anna0001');
  assert.equal(ownerOf(repo.get('task_known')!), 'human');
});
