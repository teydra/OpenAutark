// Task 3.4.60: the "too small" card's model list is the router's own answer to "can this model run now?" (routing/pool.ts
// runnableNow, RPC models.runnable) – a model only a login billed per use runs (a CLI signed in with an API key) while paid use is off is offered
// apart (it asks "billed per use – allow?"), one on a key the person entered simply runs (22.12.2026), a paused account's model is not offered at all; and a start model that cannot run says why
// in the route's reason (before: "pinned model unavailable" and nothing more).
// Owns: these assertions only. Never: real engines, accounts or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, entered, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { runnableNow } from '../../../src/runtime/routing/pool.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

const SOL = 'codex:gpt-6.1-sol';
const QWEN = 'compatible:qwen3.8-max';
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-runnable-now', categories: {},
  models: [
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
    { match: 'qwen3.8-max*', name: 'Qwen 3.8 Max', tier: 'frontier', relCost: 0.3, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
  ],
});

/** A plan (Codex) and an entered key (an OpenAI-compatible endpoint), paid use off. */
async function world() {
  const h = setup({ priors: PRIORS });
  h.settings.update({ routing: { allowPaidFallback: false } });
  h.accounts.upsert(account('acc_codex', 'codex', { limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 10 }] } }), false);
  h.accounts.upsert(entered('acc_qwen', 'compatible', { baseUrl: 'https://token-plan.example/v1' }), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] }]);
  h.engine('compatible').lists.set('compatible', [{ model: 'qwen3.8-max', name: 'Qwen 3.8 Max', efforts: ['low', 'medium', 'high'] }]);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  return h;
}

test('3.4.60 runnableNow: the plan and an entered key run, a CLI billed per use is offered apart, a paused account is not offered', async () => {
  const h = await world();
  assert.deepEqual(runnableNow(h.services), { runs: [SOL, QWEN], paid: [] });
  h.accounts.upsert({ ...h.accounts.get('acc_qwen')!, personKey: undefined });
  assert.deepEqual(runnableNow(h.services), { runs: [SOL], paid: [QWEN] }, 'a key no person entered is offered with its price, like that CLI');
  h.accounts.upsert(entered('acc_qwen', 'compatible', { baseUrl: 'https://token-plan.example/v1' }));
  h.accounts.markLimited('acc_codex', T0 + 5 * 60_000);
  assert.deepEqual(runnableNow(h.services), { runs: [QWEN], paid: [] }, 'paused: it cannot run now, so it is not offered');
  h.accounts.remove('acc_codex');
  h.accounts.upsert(account('acc_codex', 'codex', { plan: 'api' }), false);
  assert.deepEqual(runnableNow(h.services), { runs: [QWEN], paid: [SOL] }, 'a CLI signed in with an API key');
  h.settings.update({ routing: { allowPaidFallback: true } });
  assert.deepEqual(runnableNow(h.services), { runs: [SOL, QWEN], paid: [] }, 'once paid use is allowed it simply runs – asked once');
});

test('6A5 a pinned model whose plan is used up, and nothing else to run: it waits for the window\'s reset, not for a 15-minute cooling after the limit error', async () => {
  const h = await world();
  h.accounts.remove('acc_qwen');
  const reset = T0 + 3 * 24 * 3_600_000;
  h.accounts.upsert(account('acc_codex', 'codex', { limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 100, resetsAt: reset }] } }), false);
  h.accounts.markLimited('acc_codex', T0 + 15 * 60_000);
  const pinned = agent('ag_1', { modelPolicy: { pin: SOL, pinBy: { name: 'Person', at: T0 } } });
  const error = await h.router.route({ agent: pinned, mode: mode('chat'), conversationId: 'ch_1' }).then(() => undefined, (failure: { retryAfterMs?: number }) => failure);
  assert.ok(error, 'the pinned model waits');
  assert.equal(error.retryAfterMs, reset - T0, 'the gate wakes it once, at the reset – before 6A5 the cooling\'s 15 minutes would have been a loop');
});

test('3.4.60 my model\'s only account is paused: the turn waits and says until when', async () => {
  const h = await world();
  h.settings.update({ routing: { allowPaidFallback: true } });
  h.accounts.markLimited('acc_codex', T0 + 5 * 60_000);
  const pinned = agent('ag_1', { modelPolicy: { pin: SOL, pinBy: { name: 'Person', at: T0 } } });
  await assert.rejects(h.router.route({ agent: pinned, mode: mode('chat'), conversationId: 'ch_1' }), /Waiting for GPT-6\.1 Sol: .*paused until 09:05/);
});