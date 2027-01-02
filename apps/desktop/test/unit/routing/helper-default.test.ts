// SG – helper default for runtime text calls (SYSTEM routes): a Codex plan's newest Luna (else its
// smallest model) at low effort, more only when asked – the Decisions use's "auto"; a
// Decisions model chosen in Settings wins for every helper call; a used-up or low plan and an API-key Codex login
// are skipped; helperModel reads the same pick without a route, else the router's fallback (the live line of the decisions use);
// an embedding model, the cheapest of a key or a local server, never takes one (8.1.39).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { T0, account, agent, mode, setup, standardSetup } from '../models/harness.ts';
import { helperModel } from '../../../src/runtime/routing/helper-default.ts';
import { routeHelper } from '../../../src/runtime/decision/engine-runner.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { ProviderId } from '../../../src/shared/model/providers.ts';

const system = agent('system', { modelPolicy: { costMode: 'economy', ceilingTier: 'strong' } });
const LUNA = 'codex:gpt-6-luna';

function helper(patch: Partial<RouteRequest> = {}): RouteRequest {
  return { agent: system, mode: mode('cheap-chat'), ...patch };
}

test('the Decisions model chosen in Settings wins for every helper call; "auto" is the helper default', async () => {
  const h = await standardSetup();
  h.settings.update({ routing: { decision: 'claude:claude-haiku-5-5' } });
  assert.equal((await h.router.route(helper())).modelId, 'claude:claude-haiku-5-5');
  const chosen = await h.router.route(helper());
  assert.equal(chosen.modelId, 'claude:claude-haiku-5-5');
  assert.match(chosen.reason, /the Decisions model/);
  h.settings.update({ routing: { decision: 'auto' } });
  const auto = await h.router.route(helper());
  assert.match(auto.reason, /helper default/);
  assert.equal(auto.modelId, 'codex:gpt-6-luna');
  // Agents never get the helper default (nor the Decisions model).
  h.settings.update({ routing: { decision: 'claude:claude-haiku-5-5' } });
  const turn = await h.router.route({ agent: agent('ag_1'), mode: mode('chat') });
  assert.doesNotMatch(turn.reason, /helper default|in Settings/);
});

test('the helper default runs only on a qualifying plan login, not on the primary API-key or low login listing the same model', async () => {
  const lists = [
    { model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] as const, vision: true },
    { model: 'gpt-6-luna', name: 'Luna', efforts: ['low', 'medium'] as const, vision: false },
  ];
  const make = async (accounts: ReturnType<typeof account>[]) => {
    const h = setup();
    for (const item of accounts) h.accounts.upsert(item, false);
    h.engine('codex').lists.set('codex', lists.map((item) => ({ ...item, efforts: [...item.efforts] })));
    await h.catalog.refresh({ force: true });
    return h;
  };
  const viaPlan = await make([account('acc_api', 'codex', { plan: 'api', priority: 0 }), account('acc_plan', 'codex', { priority: 1 })]);
  const planRoute = await viaPlan.router.route(helper());
  assert.deepEqual([planRoute.modelId, planRoute.accountId, planRoute.by], [LUNA, 'acc_plan', 'rules'], 'never the pay-per-use API-key login');
  assert.match(planRoute.reason, /helper default/);

  const low = { windows: [{ name: '5h', windowMinutes: 300, usedPercent: 90, resetsAt: T0 + 3_600_000 }], readAt: T0 };
  const viaHealthy = await make([account('acc_low', 'codex', { priority: 0, limits: low }), account('acc_ok', 'codex', { priority: 1 })]);
  const healthy = await viaHealthy.router.route(helper());
  assert.deepEqual([healthy.modelId, healthy.accountId], [LUNA, 'acc_ok'], 'never the plan below the quota floor');

  // Only the API-key login lists the model: nothing runs while paid use is off (30.11.2026); with it on, no helper
  // default – the old cheapest fit decides, without a fallback note.
  const apiOnly = await make([account('acc_api', 'codex', { plan: 'api' })]);
  apiOnly.settings.update({ routing: { allowPaidFallback: false } });
  await assert.rejects(apiOnly.router.route(helper()), /paid_fallback_off/);
  apiOnly.settings.update({ routing: { allowPaidFallback: true } });
  const fallback = await apiOnly.router.route(helper());
  assert.notEqual(fallback.by, 'fallback');
});

test('helperModel: the helper default\'s pick on its plan, else the router\'s fallback; no API key while paid use is off', async () => {
  const h = await standardSetup();
  const pick = helperModel(h.services);
  assert.deepEqual([pick?.model.id, pick?.accountId], [(await routeHelper({ router: h.router, clock: h.clock }, {})).modelId, 'acc_codex']);
  h.settings.update({ routing: { allowPaidFallback: false } });
  // Codex on an API key, Claude on a plan: decisions run on the plan's small model, not on the key's Luna.
  h.accounts.upsert(account('acc_codex', 'codex', { plan: 'api' }), false);
  await h.catalog.refresh({ force: true });
  const route = await routeHelper({ router: h.router, clock: h.clock }, {});
  const other = helperModel(h.services);
  assert.deepEqual([other?.model.id, other?.accountId], [route.modelId, route.accountId]);
  assert.equal(other?.model.id, 'claude:claude-haiku-5-5');
  assert.equal(helperModel({ ...h.services, catalog: { list: () => [] } } as never), undefined, 'no model, no pick');
});

/** One key or local server that lists `models`, read with the shipped priors: they say what an embedding model costs. */
const SHIPPED = Priors.load(fileURLToPath(new URL('../../../resources/model-priors.json', import.meta.url)));
async function only(provider: ProviderId, models: string[], entry?: object) {
  const h = setup({ priors: SHIPPED });
  if (entry) h.settings.update({ providers: { [provider]: entry } } as never);
  h.accounts.upsert(account(provider, provider), false);
  h.engine(provider === 'openai' ? 'openai' : 'compatible').lists.set(provider, models.map((model) => ({ model, name: model, efforts: [] })));
  await h.catalog.refresh({ force: true });
  return h;
}

test('a helper call never runs on an embedding model: the cheapest of a key or a local server, but it writes no answer', async () => {
  const connected: Array<[ProviderId, string[], string]> = [
    ['openai', ['text-embedding-3-large', 'text-embedding-3-small', 'gpt-6-luna'], 'openai:gpt-6-luna'],
    ['google', ['gemini-embedding-1', 'gemini-3.8-flash'], 'google:gemini-3.8-flash'],
    ['ollama', ['nomic-embed-text', 'bge-m3', 'qwen3:8b'], 'ollama:qwen3:8b'],
    ['ollama', ['all-minilm', 'paraphrase-multilingual', 'qwen3:8b'], 'ollama:qwen3:8b'], // their names do not say "embed"
  ];
  for (const [provider, models, writes] of connected) {
    const h = await only(provider, models);
    const route = await h.router.route(helper());
    assert.deepEqual([route.modelId, route.by], [writes, 'rules'], provider);
    assert.equal(helperModel(h.services)?.model.id, writes, `${provider}: the live line names the model that runs`);
  }
});
