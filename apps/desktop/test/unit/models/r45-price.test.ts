// Research 45 E, F, G: each attempt of a turn is priced on its own account and model, as it ends.
// Real TurnExecutor, failover loop, finishTurn and journal; the feed price is $2/M input ($0.20 for 100k).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { RunCostRepo } from '../../../src/runtime/store/run-cost.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { account } from './harness.ts';
import { setup } from '../agents/fixture.ts';

const paidOr = account('acc_or', 'openrouter');
const paidKey = account('acc_key', 'openai');
const codexPlan = account('acc_codex', 'codex');
const claudePlan = account('acc_max', 'claude', { plan: 'max' });

/** One attempt: the account it runs on, what its engine reports (`usd`), the tokens (`idle`: none) and what happens while it runs. */
interface Step { on: Account; usd?: number; idle?: boolean; during?: (accounts: Map<string, Account>) => void }

/** A turn whose attempts all but the last end at a usage limit: what reaches the budget and the run. */
async function turn(steps: Step[]) {
  const h = setup();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const spends: number[] = [];
  const accounts = new Map(steps.map((step) => [step.on.id, step.on]));
  Object.assign(h.services, {
    runs,
    spend: { record: (spend: { amount: number }) => { spends.push(spend.amount); } },
    accounts: { get: (id: string) => accounts.get(id), updateLimits: () => {}, markLimited: () => {}, candidates: () => [] },
    catalog: { get: (id: string) => ({ id, provider: id.split(':')[0], model: 'x', name: id, engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: [], price: { source: 'feed', inputPerM: 2, outputPerM: 8 } }) },
    router: {
      route: async (request: RouteRequest) => {
        const { on } = steps.find((step) => !request.exclude?.includes(step.on.id))!;
        return { ...h.route, accountId: on.id, modelId: `${on.provider}:x` };
      },
    },
  });
  h.state.script = async (input) => {
    const at = steps.findIndex((step) => step.on.id === input.account.id);
    const step = steps[at];
    step.during?.(accounts);
    const usage = step.idle ? {} : { usage: { inputTokens: 100_000, outputTokens: 0, ...(step.usd !== undefined ? { costUsd: step.usd } : {}) } };
    return at < steps.length - 1
      ? { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.' }, ...usage }
      : { text: 'Done.', stop: 'done', ...usage };
  };
  const outcome = await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_cost' }));
  assert.equal(outcome.status, 'done');
  return { spends, run: runs.get('run_cost')!.costUsd, cost: new RunCostRepo(h.db).get('run_cost') };
}

test('E: with three attempts a real charge stays a real charge', async () => {
  const out = await turn([{ on: paidOr, usd: 3 }, { on: codexPlan }, { on: claudePlan, usd: 1 }]);
  assert.deepEqual(out, { spends: [3], run: 3, cost: { costBasis: 'provider', notionalUsd: 1.2 } });
});

test('F: a reported zero stays zero; a price that was not reported still comes from the price list', async () => {
  assert.deepEqual(await turn([{ on: paidOr, usd: 0 }, { on: paidKey, usd: 1 }]), { spends: [1], run: 1, cost: { costBasis: 'provider' } });
  assert.deepEqual(await turn([{ on: paidKey }, { on: paidOr, usd: 1 }]), { spends: [1.2], run: 1.2, cost: { costBasis: 'list-price' } });
});

test('G: a later account switch changes nothing about an earlier attempt, in either direction', async () => {
  const mark = (credits: boolean) => (accounts: Map<string, Account>) => { accounts.set(paidKey.id, { ...paidKey, credits }); };
  assert.deepEqual(await turn([{ on: paidKey }, { on: claudePlan, usd: 1, during: mark(true) }]),
    { spends: [0.2], run: 0.2, cost: { costBasis: 'list-price', notionalUsd: 1 } }, 'paid at dispatch, switched to plan credits afterwards');
  assert.deepEqual(await turn([{ on: { ...paidKey, credits: true } }, { on: claudePlan, usd: 1, during: mark(false) }]),
    { spends: [], run: undefined, cost: { costBasis: 'plan', notionalUsd: 1.2 } }, 'plan credits at dispatch, switched to paid afterwards');
});

test('an earlier attempt that used nothing adds no price and does not weaken the basis', async () => {
  assert.deepEqual(await turn([{ on: paidKey, idle: true }, { on: paidOr, usd: 1 }]), { spends: [1], run: 1, cost: { costBasis: 'provider' } });
});
