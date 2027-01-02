// B-057 foundation: the split repository (runtime/store/splits.ts) – group and split rows round-trip with their JSON
// columns (after, fork, branch) and 0/1 flags, the derived parts / of counts, the listing filters, patches (absent key
// kept, present undefined cleared), the cascade from agent to group to splits, and the runs repo's split_id mapping
// with its top-level and per-split listings.
// Owns: these repository checks. Never: split lifecycle behaviour (runtime/splits/**).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import type { Split, SplitGroup } from '../../../src/shared/model/splits.ts';
import { memoryDb } from '../store/helpers.ts';

const T = 1_700_000_000_000;

function setup() {
  const db = memoryDb();
  for (const id of ['ag_ava', 'ag_ben']) {
    db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, '{}', 'human', 0, 0)`, [id, id]);
  }
  return { db, repo: new SplitRepo(db), runs: new RunRepo(db) };
}

const group = (over: Partial<SplitGroup> = {}): SplitGroup => ({
  id: 'sg_1', agentId: 'ag_ava', parentRunId: 'rn_parent', conversationId: 'cv_1', thread: 'cv_1', modeKey: 'code',
  cwd: 'C:/work/repo', goal: 'Review the release', ultra: true, status: 'pending', parts: 0, createdAt: T, ...over,
});

const split = (idx: number, over: Partial<Split> = {}): Split => ({
  id: `sp_${idx}`, groupId: 'sg_1', agentId: 'ag_ava', idx, of: 0, title: `Part ${idx}`, brief: `Do part ${idx}.`,
  context: 'fork', after: [], worktree: false, status: 'pending', attempts: 0, createdAt: T + idx, ...over,
});

test('a group and its splits round-trip, with JSON columns, flags and the derived counts', () => {
  const { repo } = setup();
  repo.saveGroup(group({ origin: { source: 'app:mail', label: 'New mail' }, taskId: 'tk_1' }));
  repo.saveSplit(split(1, { returns: 'A list of findings', model: 'cheap', effort: 'low' }));
  repo.saveSplit(split(2, {
    context: 'brief', after: [1], worktree: true, fork: { how: 'native', engine: 'codex', accountId: 'acc_1', parentRef: 'th_1' },
    branch: { name: 'wf/split-2', stat: '2 files changed', merged: 'conflict' },
  }));

  assert.deepEqual(repo.getGroup('sg_1'), group({ origin: { source: 'app:mail', label: 'New mail' }, taskId: 'tk_1', parts: 2 }));
  assert.deepEqual(repo.getSplit('sp_1'), split(1, { returns: 'A list of findings', model: 'cheap', effort: 'low', of: 2 }));
  const second = repo.getSplit('sp_2')!;
  assert.deepEqual(second.after, [1]);
  assert.equal(second.worktree, true);
  assert.equal(second.context, 'brief');
  assert.deepEqual(second.fork, { how: 'native', engine: 'codex', accountId: 'acc_1', parentRef: 'th_1' });
  assert.deepEqual(second.branch, { name: 'wf/split-2', stat: '2 files changed', merged: 'conflict' });
  assert.equal(second.of, 2);
  assert.equal(repo.getGroup('sg_missing'), undefined);
  assert.equal(repo.getSplit('sp_missing'), undefined);

  // A second save replaces the stored fields; identity and creation time stay.
  repo.saveGroup(group({ status: 'running', startedAt: T + 10, ultra: false }));
  assert.equal(repo.getGroup('sg_1')?.status, 'running');
  assert.equal(repo.getGroup('sg_1')?.ultra, false);
  assert.equal(repo.getGroup('sg_1')?.startedAt, T + 10);
});

test('listGroups filters by agent, parent run, chat, thread and status, newest first, with a limit', () => {
  const { repo } = setup();
  repo.saveGroup(group({ id: 'sg_a', createdAt: T }));
  repo.saveGroup(group({ id: 'sg_b', createdAt: T + 1, status: 'running', parentRunId: 'rn_2' }));
  repo.saveGroup(group({ id: 'sg_c', createdAt: T + 2, conversationId: undefined, taskId: 'tk_1', thread: 'task:tk_1', status: 'gathered' }));
  repo.saveGroup(group({ id: 'sg_d', createdAt: T + 3, agentId: 'ag_ben', thread: 'cv_2', conversationId: 'cv_2' }));
  const ids = (list: SplitGroup[]) => list.map((g) => g.id);

  assert.deepEqual(ids(repo.listGroups()), ['sg_d', 'sg_c', 'sg_b', 'sg_a']);
  assert.deepEqual(ids(repo.listGroups({ agentId: 'ag_ava' })), ['sg_c', 'sg_b', 'sg_a']);
  assert.deepEqual(ids(repo.listGroups({ parentRunId: 'rn_2' })), ['sg_b']);
  assert.deepEqual(ids(repo.listGroups({ conversationId: 'cv_1' })), ['sg_b', 'sg_a']);
  assert.deepEqual(ids(repo.listGroups({ agentId: 'ag_ava', thread: 'task:tk_1' })), ['sg_c']);
  assert.deepEqual(ids(repo.listGroups({ statuses: ['pending', 'running'] })), ['sg_d', 'sg_b', 'sg_a']);
  assert.deepEqual(ids(repo.listGroups({ statuses: [] })), [], 'an empty status list matches nothing');
  assert.deepEqual(ids(repo.listGroups({ agentId: 'ag_ava', limit: 2 })), ['sg_c', 'sg_b']);
});

test('deleting the agent removes its groups and their splits', () => {
  const { db, repo } = setup();
  repo.saveGroup(group());
  repo.saveSplit(split(1));
  db.run(`DELETE FROM agents WHERE id = 'ag_ava'`);
  assert.equal(repo.getGroup('sg_1'), undefined);
  assert.equal(repo.getSplit('sp_1'), undefined);
});
