// Migration 118 (rebuild tasks P8, 30.11.2026 – state without quirks) on a database at schema 117: a pause in the old
// words becomes a wait `on: 'paused'` (who and since stay); the PC's ring mark (kv tasks/ringsTo) becomes each person's
// to-do's own ledger.ringedAt – a time at or before the mark counts as rung, one after it rings when the watcher runs –
// and the mark goes; a PC without the mark takes now; agent work, finished work and other waits are left alone.
// Owns: these assertions only. Never: the owner's real databases (they are never opened here).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { isPaused, type Task } from '../../../src/shared/model/tasks.ts';

const T = 1_790_000_000_000;
const H = 3_600_000;

function at117() {
  const db = new Db(':memory:');
  migrate(db, { until: 117 });
  db.exec('ALTER TABLE tasks ADD COLUMN requester TEXT'); // today's TaskRepo writes it (migration 140)
  const repo = new TaskRepo(db);
  const put = (id: string, extra: Partial<Task> = {}) => repo.insert({
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human', requester: 'human', priority: 0, ledger: {}, sort: 0, rev: 0, createdAt: T, updatedAt: T, ...extra,
  });
  return { db, repo, put };
}

test('migration 118: the old pause words become a wait on \'paused\'; other waits stay as they are', () => {
  const { db, repo, put } = at117();
  put('task_paused', { status: 'waiting', assigneeKind: 'agent', assigneeId: 'ag_ava', waitingOn: { on: 'who', who: 'per_anna0001', why: 'Paused by you', since: T } });
  put('task_waits', { status: 'waiting', assigneeKind: 'agent', assigneeId: 'ag_ava', waitingOn: { on: 'who', who: 'human', why: 'Which logo?', since: T } });
  put('task_done', { status: 'done', assigneeKind: 'agent', assigneeId: 'ag_ava', completedAt: T });
  migrate(db);
  const paused = repo.get('task_paused')!;
  assert.deepEqual(paused.waitingOn, { on: 'paused', who: 'per_anna0001', why: 'Paused', since: T });
  assert.ok(isPaused(paused));
  assert.deepEqual(repo.get('task_waits')!.waitingOn, { on: 'who', who: 'human', why: 'Which logo?', since: T });
  assert.equal(isPaused(repo.get('task_waits')!), false);
  assert.equal(repo.get('task_done')!.waitingOn, undefined);
});

test('migration 118: the PC\'s ring mark becomes the rows\' own stamp – at or before it rung, after it still due – and the mark goes', () => {
  const { db, repo, put } = at117();
  const mark = T + 10 * H;
  new KvRepo(db).set('tasks', 'ringsTo', mark, mark);
  put('task_rang', { at: T + 9 * H });
  put('task_due', { at: T + 11 * H }); // came after the mark: the PC was down for the update
  put('task_stamped', { at: T + 2 * H, ledger: { ringedAt: T + 20 * H, facts: ['kept'] } });
  put('task_agent', { at: T + 9 * H, assigneeKind: 'agent', assigneeId: 'ag_ava' });
  put('task_finished', { at: T + 9 * H, status: 'done', completedAt: T });
  put('task_untimed');
  migrate(db);
  assert.equal(repo.get('task_rang')!.ledger.ringedAt, mark, 'counts as rung up to the mark');
  assert.equal(repo.get('task_due')!.ledger.ringedAt, undefined, 'still due: it rings when the watcher runs');
  assert.deepEqual(repo.get('task_stamped')!.ledger, { ringedAt: T + 20 * H, facts: ['kept'] }, 'a later stamp and the rest of the ledger stay');
  assert.equal(repo.get('task_agent')!.ledger.ringedAt, undefined, 'agent work never rings');
  assert.equal(repo.get('task_finished')!.ledger.ringedAt, undefined);
  assert.equal(repo.get('task_untimed')!.ledger.ringedAt, undefined);
  assert.equal(new KvRepo(db).get('tasks', 'ringsTo'), undefined, 'the mark goes');
});

test('migration 118: a PC without the mark takes now – a past time counts as rung, a future one rings', () => {
  const { db, repo, put } = at117();
  const now = Date.now();
  put('task_past', { at: now - 2 * H });
  put('task_future', { at: now + 2 * H });
  migrate(db);
  const stamp = repo.get('task_past')!.ledger.ringedAt ?? 0;
  assert.ok(stamp >= now - 2 * H && stamp <= Date.now() + 1000, 'stamped with the moment of the migration');
  assert.equal(repo.get('task_future')!.ledger.ringedAt, undefined);
});
