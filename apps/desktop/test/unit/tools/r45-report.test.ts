// Round 45, H + I + J (research/2026-12-16-round45.md): what a task or a run cost is told as it is – a paid turn without
// a price is never "plan, no charge" (I) and never hides the amount that is known (H) – and a purchase needs a reason (J).
// Owns: these assertions only. Never: real engines, accounts or money.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { fullResults } from '../../../src/runtime/splits/results.ts';
import { Spend } from '../../../src/runtime/spend/ledger.ts';
import { combineCosts } from '../../../src/runtime/models/pricing.ts';
import { spendTools } from '../../../src/runtime/tools/builtin/spend.ts';
import { listTool } from '../../../src/runtime/tools/builtin/tasks-list.ts';
import { runToday } from './today.ts';
import { runCostText } from '../../../src/shared/text/run-cost.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const [note] = spendTools;

function world() {
  const h = harness();
  h.db.run('PRAGMA foreign_keys = OFF'); // the fake org keeps its agents in memory
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { timezone: 'UTC' }, ai: { taskSpendUsd: 1 } }) },
    spend: new Spend({ services: () => h.services as never }),
  });
  const task = h.tasks.create({ title: 'Ship', assigneeKind: 'agent', assigneeId: ava.id, createdBy: HUMAN_ID });
  let n = 0;
  /** One finished run on the task or on a split part, with its stored cost columns. */
  const run = (basis: string, usd: number | null, plan: number | null, split?: string) => h.db.run(
    `INSERT INTO runs (id, agent_id, task_id, split_id, trigger, status, started_at, ended_at, cost_basis, cost_usd, notional_usd)
     VALUES (?, ?, ?, ?, 'task', 'done', ?, ?, ?, ?, ?)`,
    [`run_${++n}`, ava.id, split ? null : task.id, split ?? null, h.clock.now() + n, h.clock.now() + n, basis, usd, plan]);
  const ctx = { agent: ava, runId: 'run_x', services: h.services, taskId: task.id } as unknown as ToolContext;
  const say = async (tool: typeof note, args: object) => {
    const out = await tool.run(args as never, ctx);
    return { error: !!out.isError, text: out.content[0].type === 'text' ? out.content[0].text : '' };
  };
  /** The task read whole, as spend.used (an old name of tasks.list since 19.12.2026) reads it; used: its "Used so far". */
  const read = async () => { const out = await runToday([listTool], 'spend.used', {}, ctx); return out.content[0].type === 'text' ? out.content[0].text : ''; };
  const used = async () => /^Used so far: (.*) \(its turns and its parts'\)$/m.exec(await read())?.[1];
  return { ...h, task, run, say, read, used };
}


test('I: a paid turn without a price is not "no charge" – the known amount stays, the unknown rest is named', async () => {
  const h = world();
  h.run('plan', null, 0.5);
  assert.equal(await h.used(), '$0.500 used · plan, no charge', 'a priced plan run still says no charge');
  assert.match(await h.read(), /^Limit per task: \$1, then Autark pauses it and asks\.$/m);
  h.run('unpriced', 0, null);
  assert.equal(await h.used(), '$0.500 used · plan, no charge · plus unpriced turns');
  assert.equal(h.tasks.get(h.task.id)!.spent!.usd, 0.5, 'the known total is what the limit counts');
  h.run('provider', 0.25, null);
  assert.equal(await h.used(), '$0.750 used · $0.250 charged · plus unpriced turns');
});

test('I: the pause question and a split part\'s unpriced turn say it too', () => {
  const h = world();
  h.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, task_id, thread, goal, status, created_at) VALUES ('sg_1', 'ag_ava', 'run_0', ?, 't', 'Compare', 'done', 1)`, [h.task.id]);
  h.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, created_at) VALUES ('sp_1', 'sg_1', 'ag_ava', 1, 'One', 'Read', 'done', 1)`);
  h.run('provider', 1.1, null);
  h.run('unpriced', 0, null, 'sp_1'); // only the part has the turn without a price
  h.run('plan', null, 0.2, 'sp_1');
  h.ownership.spentCheck(h.task.id);
  const question = h.chats.messages(h.task.id).find((message) => /Autark paused this task/.test(message.body ?? ''))!;
  assert.match(question.body!, /it has \$1\.30 used · \$1\.10 charged · plus unpriced turns, past/);

  const repo = new SplitRepo(h.db);
  const results = fullResults(new Journal({ db: h.db, bus: h.bus, clock: h.clock }), repo.getGroup('sg_1')!, repo.listSplits({ groupIds: ['sg_1'] }));
  assert.match(results.split('\n')[0], /· \$0\.200 used · plan, no charge · plus unpriced turns \(group sg_1\)$/);
});

test('H: one attempt without a price does not hide the known amount of the run', () => {
  const label = (...parts: Parameters<typeof combineCosts>[0]) => {
    const cost = combineCosts(parts);
    return runCostText({ ...cost, costBasis: cost.basis });
  };
  // "≈": the combined basis cannot say whether the known part was a provider's charge or a list-price estimate
  assert.equal(label({ basis: 'provider', usd: 3 }, { basis: 'unpriced', usd: 0 }), '≈ $3.00 · partly unpriced');
  assert.equal(label({ basis: 'plan', notionalUsd: 0.5 }, { basis: 'unpriced', usd: 0 }), '$0.500 · plan, no charge · partly unpriced');
  assert.equal(label({ basis: 'unpriced', usd: 0 }), 'unpriced', 'nothing known: bare');
  assert.equal(label({ basis: 'plan' }, { basis: 'unpriced', usd: 0 }), 'unpriced');
});

test('J: spend.note books nothing without saying what it was, receipt or not', async () => {
  const h = world();
  const rows = () => h.db.all<{ amount: number; ref: string }>('SELECT amount, ref FROM spend');
  for (const args of [{ what: '   ' }, { what: ' \n\t ', receipt: 'order 7', renewal: '2027-01-01' }]) {
    const out = await h.say(note as never, { amount: 55, currency: 'EUR', ...args });
    assert.deepEqual(out, { error: true, text: 'Nothing booked: say what it was for.' });
    assert.equal(rows().length, 0);
  }
  assert.equal((await h.say(note as never, { amount: 55, currency: 'EUR', what: ' Domain ' })).error, false);
  assert.equal((await h.say(note as never, { amount: 0, currency: 'EUR', what: 'Trial' })).error, true, 'zero stays refused');
  assert.deepEqual(rows().map((row) => [row.amount, row.ref]), [[55, 'Domain']]);
});
