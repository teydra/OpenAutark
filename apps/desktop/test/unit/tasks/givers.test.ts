// 19.12.2026 (CEO: handed-over work comes back on its own): whoever gave a task hears when it stands still before its end –
// paused, at the spend limit, removed, without an owner –, once, and never the one who did it (tasks/givers.ts).
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

/** Ava gave Tom a task; `parentOf`: inside a quest of her own. */
function world(options: { quest?: boolean } = {}) {
  const h = harness();
  h.db.run('PRAGMA foreign_keys = OFF'); // the fake org keeps its agents in memory, not in the agents table
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { timezone: 'UTC' }, ai: { taskSpendUsd: 1 } }) } });
  const quest = options.quest ? h.tasks.create({ title: 'Release', kind: 'quest', assigneeKind: 'agent', assigneeId: ava.id, createdBy: HUMAN_ID }) : undefined;
  const task = h.tasks.create({ title: 'Sign the build', assigneeKind: 'agent', assigneeId: tom.id, createdBy: ava.id, ...(quest ? { parentId: quest.id } : {}) });
  h.db.run('DELETE FROM wakes');
  const heard = (id: string = ava.id) => h.wakeRows().filter((row) => row.agent_id === id);
  return { ...h, ava, tom, quest, task, heard };
}

test('the person stops the work: its giver hears once who stopped it, on no task of its own – never on the paused one', () => {
  const h = world();
  h.tasks.pause(h.task.id, HUMAN_ID);
  h.tasks.pause(h.task.id, HUMAN_ID);
  const [wake, ...more] = h.heard();
  assert.equal(more.length, 0);
  assert.match(String(wake.note), /"Sign the build" \(.+\), which I gave Tom, was paused: .+ stopped it\. It goes on when .+ says so\./);
  assert.equal(wake.task_id ?? undefined, undefined, 'a wake on a paused task would be dropped');
  assert.equal(h.heard(h.tom.id).length, 0, 'its owner is not woken by its own pause');
});

test('it goes on before the giver read of the stop: the word is taken back', () => {
  const h = world();
  h.tasks.pause(h.task.id, HUMAN_ID);
  h.tasks.resume(h.task.id, HUMAN_ID);
  assert.equal(h.heard().length, 0);
});

test('the giver hears it in its own open quest; a quest that is paused too stands still with it', () => {
  const h = world({ quest: true });
  h.tasks.pause(h.task.id, HUMAN_ID);
  assert.deepEqual(h.heard().map((row) => row.task_id), [h.quest!.id]);
  h.tasks.resume(h.task.id, HUMAN_ID);
  h.tasks.pause(h.quest!.id, HUMAN_ID);
  h.db.run('DELETE FROM wakes');
  h.tasks.pause(h.task.id, HUMAN_ID);
  assert.equal(h.heard().length, 0);
});

test('the spend limit pauses it: the giver hears the reason', () => {
  const h = world();
  h.db.run(`INSERT INTO runs (id, agent_id, task_id, trigger, status, started_at, ended_at, cost_usd, cost_basis) VALUES ('run_1', ?, ?, 'task', 'done', ?, ?, 1.5, 'api')`,
    [h.tom.id, h.task.id, h.clock.now(), h.clock.now()]);
  h.ownership.spentCheck(h.task.id);
  assert.match(String(h.heard()[0]?.note), /was paused: it has \$1\.50 used, past the limit of \$1 per task\./);
});

test('removed before its end: the giver hears it; a finished task that is removed says nothing, nor does the giver\u2019s own removal', () => {
  const h = world();
  h.tasks.remove(h.task.id, HUMAN_ID);
  assert.match(String(h.heard()[0]?.note), /which I gave Tom, was removed by .+ before it was finished\./);
  const own = world();
  own.tasks.remove(own.task.id, own.ava.id);
  assert.equal(own.heard().length, 0);
  const done = world();
  done.tasks.finish(done.task.id, { status: 'done', summary: 'Signed' }, done.tom.id);
  done.db.run('DELETE FROM wakes');
  done.tasks.remove(done.task.id, HUMAN_ID);
  assert.equal(done.heard().length, 0);
});
