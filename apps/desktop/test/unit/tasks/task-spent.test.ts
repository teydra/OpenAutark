// 16.12.2026 (research: nobody sees what a piece of work costs while it runs): a task's used so far is its own turns plus
// its split parts' turns, from the runs' cost columns (store/run-cost.ts taskSpent); the task view, the agent's task text,
// the split results and tasks.list with an id (spend.used before 19.12.2026, still its old name) say the same number; past settings ai.taskSpendUsd the task brake pauses it once per
// multiple (tasks/ownership.ts spentCheck).
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { fullResults } from '../../../src/runtime/splits/results.ts';
import { renderTask } from '../../../src/runtime/context/task-text.ts';
import { spendTools } from '../../../src/runtime/tools/builtin/spend.ts';
import { listTool } from '../../../src/runtime/tools/builtin/tasks-list.ts';
import { runToday } from '../tools/today.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

function world(limit = 1) {
  const h = harness();
  h.db.run('PRAGMA foreign_keys = OFF'); // the fake org keeps its agents in memory, not in the agents table
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { timezone: 'UTC' }, ai: { taskSpendUsd: limit } }) } });
  const task = h.tasks.create({ title: 'Compare the offers', assigneeKind: 'agent', assigneeId: tom.id, createdBy: HUMAN_ID });
  const now = h.clock.now();
  let n = 0;
  /** One finished run: `usd` charged (an API turn) or `plan` at list price (a plan turn), on the task or a split part. */
  const run = (cost: { usd?: number; plan?: number }, on: { task?: string; split?: string }) => h.db.run(
    `INSERT INTO runs (id, agent_id, task_id, split_id, trigger, status, started_at, ended_at, cost_usd, notional_usd, cost_basis)
     VALUES (?, ?, ?, ?, 'task', 'done', ?, ?, ?, ?, ?)`,
    [`run_${++n}`, tom.id, on.task ?? null, on.split ?? null, now + n, now + n, cost.usd ?? null, cost.plan ?? null, cost.plan !== undefined ? 'plan' : 'api']);
  const group = (id: string, taskId: string, parts: string[]) => {
    h.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, task_id, thread, goal, status, created_at) VALUES (?, ?, 'run_0', ?, 't', 'Compare three offers', 'done', ?)`, [id, tom.id, taskId, now]);
    parts.forEach((part, index) => h.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, created_at) VALUES (?, ?, ?, ?, ?, 'Read one offer', 'done', ?)`,
      [part, id, tom.id, index + 1, `Offer ${index + 1}`, now]));
  };
  const notes = () => h.chats.messages(task.id).filter((message) => /Autark paused this task/.test(message.body ?? ''));
  return { ...h, tom, task, run, group, notes };
}

test('a task with two split parts: its own turns plus every run of its parts, the same number in its view, its text, the split results and spend.used', async () => {
  const h = world();
  h.run({ usd: 0.10 }, { task: h.task.id }); // the owner's own turn, charged
  h.group('sg_1', h.task.id, ['sp_1', 'sp_2']);
  h.run({ plan: 0.30 }, { split: 'sp_1' }); // part 1 on a plan ...
  h.run({ plan: 0.20 }, { split: 'sp_1' }); // ... and its retry
  h.run({ usd: 0.05 }, { split: 'sp_2' }); // part 2 charged
  const other = h.tasks.create({ title: 'Something else', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  h.group('sg_2', other.id, ['sp_9']);
  h.run({ usd: 5 }, { split: 'sp_9' }); // another task's part – not counted
  h.run({ usd: 7 }, {}); // a chat turn – not counted

  const view = h.tasks.get(h.task.id)!;
  assert.equal(view.spent!.usd.toFixed(6), (0.10 + 0.30 + 0.20 + 0.05).toFixed(6));
  assert.equal(view.spent!.charged.toFixed(6), (0.10 + 0.05).toFixed(6));
  assert.equal(h.tasks.get(other.id)!.spent!.usd, 5);

  const text = renderTask(h.services, view, 'UTC', '## Current to-do');
  assert.match(text, /\nUsed so far: \$0\.650 used · \$0\.150 charged \(its turns and its parts'\)\n/);

  const ctx = { agent: h.tom, runId: 'run_x', mode: 'general', services: h.services, taskId: h.task.id, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  // 19.12.2026: spend.used is an old name of tasks.list – the task read whole says the same number and the limit.
  const used = async (args: Record<string, unknown>, c: ToolContext) => { const out = await runToday([listTool], 'spend.used', args, c); return out.content[0].type === 'text' ? out.content[0].text : ''; };
  const read = await used({}, ctx);
  assert.match(read, /\nUsed so far: \$0\.650 used · \$0\.150 charged \(its turns and its parts'\)\n/);
  assert.match(read, /\nLimit per task: \$1, then Autark pauses it and asks\.\n/);
  assert.equal(await used({ taskId: h.task.id }, { ...ctx, taskId: undefined } as unknown as ToolContext), read, 'its taskId is the id');
  const fromPart = await used({}, { ...ctx, taskId: undefined, split: { parentTaskId: h.task.id } } as unknown as ToolContext);
  assert.match(fromPart, /\$0\.650 used/, 'a split part reads its group\'s task');
  const none = await runToday([listTool], 'spend.used', {}, { ...ctx, taskId: undefined } as unknown as ToolContext);
  assert.ok(none.isError && /No task: name one with id\./.test(JSON.stringify(none.content)), 'no task, no guess');
  assert.ok(!spendTools.some((tool) => tool.name === 'spend.used'), 'no second tool for it');

  const repo = new SplitRepo(h.db);
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const results = fullResults(journal, repo.getGroup('sg_1')!, repo.listSplits({ groupIds: ['sg_1'] }));
  assert.match(results.split('\n')[0], /^## Compare three offers – 2 parts: 2 done · \$0\.550 used · \$0\.050 charged \(group sg_1\)$/, 'the parts alone: 0.30 + 0.20 + 0.05');
});

test('past the limit the task pauses exactly once with one question; after the person resumes it, only the next multiple pauses it again', () => {
  const h = world(1);
  h.group('sg_1', h.task.id, ['sp_1', 'sp_2']);
  h.run({ plan: 0.40 }, { split: 'sp_1' });
  h.run({ plan: 0.50 }, { split: 'sp_2' });
  h.ownership.spentCheck(h.task.id);
  assert.ok(!isPaused(h.tasks.get(h.task.id)!), '$0.90 – under the limit');

  h.run({ plan: 0.20 }, { task: h.task.id });
  h.ownership.spentCheck(h.task.id); // $1.10
  assert.ok(isPaused(h.tasks.get(h.task.id)!), 'paused');
  assert.equal(h.notes().length, 1);
  assert.equal(h.notes()[0].body, 'Autark paused this task: it has $1.10 used · plan, no charge, past the company\'s limit of $1 per task (settings ai.taskSpendUsd). Go on? A line here resumes it.');

  h.run({ plan: 0.10 }, { split: 'sp_1' }); // a running part finishes its turn
  h.ownership.spentCheck(h.task.id);
  assert.equal(h.notes().length, 1, 'once: no second line for the same multiple');

  h.tasks.resume(h.task.id, HUMAN_ID);
  h.run({ plan: 0.30 }, { task: h.task.id });
  h.ownership.spentCheck(h.task.id); // $1.50
  assert.ok(!isPaused(h.tasks.get(h.task.id)!), 'resumed: goes on until the next multiple');

  h.run({ plan: 0.60 }, { task: h.task.id });
  h.ownership.spentCheck(h.task.id); // $2.10
  assert.ok(isPaused(h.tasks.get(h.task.id)!));
  assert.equal(h.notes().length, 2);
});

test('no limit set: the view still goes out with what it used, nothing pauses', () => {
  const h = world(0);
  h.run({ plan: 50 }, { task: h.task.id });
  const before = h.of('task.upserted').length;
  h.ownership.spentCheck(h.task.id);
  assert.ok(!isPaused(h.tasks.get(h.task.id)!));
  const sent = h.of('task.upserted').slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].spent?.usd, 50, 'the UI gets the new number while the work runs');
});

test('a task read whole names what it used and the limit, also before anything was priced', async () => {
  const h = world(0);
  const ctx = { agent: h.tom, runId: 'run_x', mode: 'general', services: h.services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  const out = await listTool.run({ id: h.task.id }, ctx);
  const read = out.content[0].type === 'text' ? out.content[0].text : '';
  assert.match(read, /\nUsed so far: nothing priced yet\nNo limit per task\.\n/);
});
