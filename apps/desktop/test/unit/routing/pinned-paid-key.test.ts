// Feedback 96AFD12B / D032C4C3 (24.11.2026), owner 22.12.2026: a chosen model that only an entered key runs simply runs on it –
// the person put the key there to be used, with or without a plan's credits, and is not asked a second time. Only a CLI
// signed in with an API key still needs paid use allowed; until then another connected model stands in.
// Owns: these assertions only. Never: real engines, accounts or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, entered, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { creditsPossible } from '../../../src/shared/model/charge.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

const QWEN = 'compatible:qwen3.8-max';
const SOL = 'codex:gpt-6.1-sol';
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
  h.accounts.upsert(entered('acc_qwen', 'compatible', { baseUrl: 'https://token-plan.example/v1', ...(credits ? { credits: true } : {}) }), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] }]);
  h.engine('compatible').lists.set('compatible', [{ model: 'qwen3.8-max', name: 'Qwen 3.8 Max', efforts: ['low', 'medium', 'high'] }]);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  const pinned = agent('ag_1', { modelPolicy: { pin: QWEN, pinBy: { name: 'ag_1', at: T0, self: true } } });
  return { ...h, route: () => h.router.route({ agent: pinned, mode: mode('chat'), conversationId: 'ch_1' }) };
}

for (const credits of [false, true]) test(`my model on a key I entered${credits ? ' with plan credits' : ''} runs while paid use is off – nobody is asked twice`, async () => {
  const got = await (await world(credits)).route();
  assert.deepEqual([got.modelId, got.by, got.accountId, got.standIn], [QWEN, 'pin', 'acc_qwen', undefined], got.reason);
});

test('a CLI signed in with an API key still needs paid use allowed: until then another model stands in', async () => {
  const h = await world(false);
  h.accounts.remove('acc_codex');
  h.accounts.upsert(account('acc_codex', 'codex', { plan: 'api' }), false);
  const route = () => h.router.route({ agent: agent('ag_2', { modelPolicy: { pin: SOL } }), mode: mode('chat') });
  const instead = await route();
  assert.deepEqual([instead.modelId, instead.standIn], [QWEN, true]);
  assert.match(instead.reason, /^GPT-6\.1 Sol cannot run now \(billed per use, and paid use is off\) – Qwen 3\.8 Max stands in, billed per use$/);
  h.settings.update({ routing: { allowPaidFallback: true } });
  assert.deepEqual([(await route()).modelId, (await route()).by], [SOL, 'pin']);
});
test('an OpenAI-compatible key can hold plan credits; a keyless endpoint and a pure gateway stay as they were', () => {
  assert.equal(creditsPossible(account('a', 'compatible')), true);
  assert.equal(creditsPossible(account('a', 'compatible', { auth: 'none' })), false, 'free already');
  assert.equal(creditsPossible(account('a', 'openrouter')), false);
});
