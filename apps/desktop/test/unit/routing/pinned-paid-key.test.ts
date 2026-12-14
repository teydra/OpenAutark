// Feedback 96AFD12B / D032C4C3 (24.11.2026): a start model that only a pay-per-use key could run (allowPaidFallback off, a plan
// connected) is replaced by a stand-in – as before (B-080/D3) – but the reason now says why, and the same key marked as a
// plan's credits remain blocked until paid use is explicitly allowed.
// Owns: these assertions only. Never: real engines, accounts or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { creditsPossible } from '../../../src/shared/model/charge.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

const QWEN = 'compatible:qwen3.8-max';
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-pinned-paid', categories: {},
  models: [
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
    { match: 'qwen3.8-max*', name: 'Qwen 3.8 Max', tier: 'frontier', relCost: 0.3, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
  ],
});

async function world(credits: boolean) {
  const h = setup({ priors: PRIORS });
  h.settings.update({ routing: { allowPaidFallback: false } });
  h.accounts.upsert(account('acc_codex', 'codex', { limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 10 }] } }), false);
  h.accounts.upsert(account('acc_qwen', 'compatible', { baseUrl: 'https://token-plan.example/v1', ...(credits ? { credits: true } : {}) }), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] }]);
  h.engine('compatible').lists.set('compatible', [{ model: 'qwen3.8-max', name: 'Qwen 3.8 Max', efforts: ['low', 'medium', 'high'] }]);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  const pinned = agent('ag_1', { modelPolicy: { pin: QWEN, pinBy: { name: 'ag_1', at: T0, self: true } } });
  return { ...h, route: () => h.router.route({ agent: pinned, mode: mode('chat'), conversationId: 'ch_1' }) };
}

test("my model on a pay-per-use key waits while paid use is off – no other model takes its place", async () => {
  const h = await world(false);
  await assert.rejects(h.route(), /Waiting for Qwen 3\.8 Max: no plan can run it now/);
});

test('a key with credits still waits without paid consent, and runs my model after consent', async () => {
  const h = await world(true);
  await assert.rejects(h.route(), /Waiting for Qwen 3\.8 Max/);
  h.settings.update({ routing: { allowPaidFallback: true } });
  const allowed = await h.route();
  assert.deepEqual([allowed.modelId, allowed.by, allowed.accountId], [QWEN, 'pin', 'acc_qwen'], allowed.reason);
});
test('an OpenAI-compatible key can hold plan credits; a keyless endpoint and a pure gateway stay as they were', () => {
  assert.equal(creditsPossible(account('a', 'compatible')), true);
  assert.equal(creditsPossible(account('a', 'compatible', { auth: 'none' })), false, 'free already');
  assert.equal(creditsPossible(account('a', 'openrouter')), false);
});
