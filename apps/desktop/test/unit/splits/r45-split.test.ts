// 16.12.2026 (research 45 A): a task paused (here by its spend limit) gets no new split work – its queued parts wait and
// start when it resumes; parts already running and other groups go on.
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { world, part, settleGit } from './fixture.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { SplitPartInput } from '../../../src/shared/model/splits.ts';

function setup() {
  const w = world(), h = harness({ db: w.db });
  h.db.run('PRAGMA foreign_keys = OFF');
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { timezone: 'UTC' }, ai: { taskSpendUsd: 1 } }) } });
  w.services.tasks = h.tasks;
  h.bus.on('task.upserted', (view) => w.bus.emit('task.upserted', view)); // one bus, as in the app
  const id = h.tasks.create({ title: 'Ship', assigneeKind: 'agent', assigneeId: ava.id, createdBy: HUMAN_ID }).id;
  const split = (parts: SplitPartInput[], taskId = id) => {
    const ctx = w.ctx({ taskId, thread: taskId, conversationId: undefined });
    const group = w.splits.create(ctx, { goal: 'Ship', parts });
    return { group, start: () => w.splits.afterParentTurn(ctx.runId, 'done'), rows: () => w.splits.list({ groupId: group.id })[0].splits };
  };
  /** A priced turn past the $1 limit, then the check turn-finish runs. */
  const overspend = () => {
    h.db.run("INSERT INTO runs (id, agent_id, task_id, trigger, status, started_at, ended_at, cost_usd, cost_basis) VALUES ('run_paid', ?, ?, 'task', 'done', ?, ?, 1.05, 'provider')",
      [ava.id, id, h.clock.now(), h.clock.now()]);
    h.ownership.spentCheck(id);
    assert.equal(isPaused(h.tasks.get(id)!), true);
  };
  const resume = async () => { h.tasks.resume(id, HUMAN_ID); await settleGit(); };
  return { w, h, split, overspend, resume };
}

const states = (rows: Array<{ status: string }>) => rows.map((row) => row.status);

test('a new group of a paused task stays queued, another task\'s group starts, resume starts it', async () => {
  const s = setup();
  const paused = s.split([part('One'), part('Two')]);
  s.overspend();
  paused.start();
  assert.deepEqual(states(paused.rows()), ['queued', 'queued']);
  const other = s.split([part('Three')], s.h.tasks.create({ title: 'Other', createdBy: HUMAN_ID }).id);
  other.start();
  assert.deepEqual(states(other.rows()), ['running']);
  await s.resume();
  assert.deepEqual(states(paused.rows()), ['running', 'running']);
});

test('the pause holds the next part of a chain and a part waiting for a lane; the running one goes on', async () => {
  const s = setup();
  const g = s.split([part('One'), part('Two'), part('Three', { after: [1] })]);
  s.w.lanes.answers = ['started', 'busy'];
  g.start();
  assert.deepEqual(states(g.rows()), ['running', 'queued', 'pending']);
  s.overspend(); // the task goes out once before it pauses: nothing may start there either
  await settleGit();
  assert.deepEqual(states(g.rows()), ['running', 'queued', 'pending']);
  s.w.lanes.end(g.rows()[0].id, 'done');
  assert.deepEqual(states(g.rows()), ['done', 'queued', 'queued']);
  await s.resume();
  assert.deepEqual(states(g.rows()), ['done', 'running', 'running']);
});

test('a pause while a worktree part\'s folder opens holds it', async () => {
  const s = setup();
  const g = s.split([part('One', { worktree: true })]);
  g.start();
  s.overspend();
  await settleGit();
  assert.deepEqual(states(g.rows()), ['queued']);
  await s.resume();
  assert.deepEqual(states(g.rows()), ['running']);
});
