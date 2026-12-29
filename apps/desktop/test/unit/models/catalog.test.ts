// Model catalog: refresh from several providers, priors merge, coalescing/throttle, account
// events and specialist models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { account, agent, mode, setup, standardSetup, T0 } from './harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { buildModel, fromRow } from '../../../src/runtime/models/catalog-merge.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
import { servesUse } from '../../../src/shared/model/models-uses.ts';
import { MAX_LISTED_MODELS } from '../../../src/runtime/engines/shared.ts';

test('refresh builds one row per provider model from two providers and merges priors', async () => {
  const h = await standardSetup();
  const ids = h.catalog.list().map((model) => model.id).sort();
  assert.deepEqual(ids, ['claude:claude-haiku-5-5', 'claude:claude-opus-5-5', 'codex:gpt-6-luna', 'codex:gpt-6.1-sol']);

  const opus = h.catalog.get('claude:claude-opus-5-5')!;
  assert.equal(opus.engine, 'claude');
  assert.equal(opus.provider, 'claude');
  assert.equal(opus.model, 'claude-opus-5-5');
  assert.deepEqual(opus.accounts, ['acc_claude']);
  assert.equal(opus.available, true);
  assert.equal(opus.tier, 'frontier');
  assert.equal(opus.relCost, 0.6);
  assert.equal(opus.strengths['video-animation'], 0.9);
  assert.equal(opus.caps.computerUse, true); // from priors
  assert.equal(opus.caps.contextTokens, 1_000_000); // from the engine
  assert.equal(opus.defaultEffort, 'high'); // our prior beats the engine default
  assert.deepEqual(opus.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);

  const luna = h.catalog.get('codex:gpt-6-luna')!;
  assert.equal(luna.name, 'GPT-6 Luna'); // engine name was only the raw id → prior name
  assert.equal(luna.caps.vision, false); // engine says no image input
  assert.equal(luna.tier, 'small');

  // Persisted: a new catalog instance reads the same rows without any network.
  const rows = h.db.all<{ id: string }>('SELECT id FROM models ORDER BY id');
  assert.equal(rows.length, 4);
  assert.equal(h.of('models.updated').length, 1);
  assert.equal(h.of('models.updated')[0].length, 4);
});

test('a failing account is logged, never thrown, and keeps its previous listing', async () => {
  const h = await standardSetup();
  h.engine('claude').lists.set('claude', new Error('claude down'));
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['medium'] }]);
  await h.catalog.refresh({ force: true }); // must not reject
  assert.ok(h.warnings.some((w) => w.message === 'model list failed' && w.data?.accountId === 'acc_claude'));
  const ids = h.catalog.list().map((model) => model.id).sort();
  assert.deepEqual(ids, ['claude:claude-haiku-5-5', 'claude:claude-opus-5-5', 'codex:gpt-6.1-sol']);
});

test('a long listing is stored whole; only one beyond the limit is cut, and the log says so', async () => {
  const h = await standardSetup();
  const list = (count: number) => Array.from({ length: count }, (_, i) => ({ model: `m-${i}`, name: `M ${i}`, efforts: [] }));
  h.engine('codex').lists.set('codex', list(700));
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.list().filter((model) => model.provider === 'codex').length, 700);
  assert.ok(h.catalog.get('codex:m-699'), 'the model listed last is there');
  assert.equal(h.warnings.length, 0);
  h.engine('codex').lists.set('codex', list(MAX_LISTED_MODELS + 1));
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.list().filter((model) => model.provider === 'codex').length, MAX_LISTED_MODELS);
  assert.deepEqual(h.warnings.map(({ message, data }) => [message, data?.accountId, data?.listed, data?.kept]), [['model list cut', 'acc_codex', MAX_LISTED_MODELS + 1, MAX_LISTED_MODELS]]);
});

test('unforced refreshes run at most every 10 minutes; concurrent refreshes coalesce', async () => {
  const h = await standardSetup();
  const codex = h.engine('codex');
  assert.equal(codex.calls.length, 1);
  await h.catalog.refresh();
  assert.equal(codex.calls.length, 1, 'throttled');
  h.clock.advance(11 * 60_000);
  await Promise.all([h.catalog.refresh(), h.catalog.refresh(), h.catalog.refresh({ force: true })]);
  assert.equal(codex.calls.length, 2, 'three concurrent calls → one listing');
  await h.catalog.refresh({ force: true });
  assert.equal(codex.calls.length, 3, 'force bypasses the throttle');
});

test('an account whose list changed is read again, alone (24.12.2026, engines/claude/tries.ts)', async () => {
  const h = await standardSetup();
  h.catalog.start();
  await h.catalog.flush();
  const [claude, codex] = [h.engine('claude').calls.length, h.engine('codex').calls.length];
  h.catalog.relistAccount('acc_claude');
  await h.catalog.flush();
  assert.deepEqual([h.engine('claude').calls.length, h.engine('codex').calls.length], [claude + 1, codex]);
  h.catalog.stop();
});

test('account events: a new account is listed alone, limits churn is ignored, removal drops its models', async () => {
  const h = await standardSetup();
  h.catalog.start();
  const codex = h.engine('codex');
  const claude = h.engine('claude');
  h.engine('compatible').lists.set('ollama', [{ model: 'qwen3.8:27b', name: 'qwen3.8:27b', efforts: ['none'] }]);

  h.accounts.upsert(account('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }));
  await h.catalog.flush();
  assert.deepEqual(h.engine('compatible').calls, ['acc_ollama']);
  assert.equal(codex.calls.length, 1);
  assert.equal(claude.calls.length, 1);
  const local = h.catalog.get('ollama:qwen3.8:27b')!;
  assert.equal(local.tier, 'local');
  assert.equal(local.relCost, 0);

  // Usage/limits updates do not re-list anything.
  h.accounts.upsert({ ...h.accounts.get('acc_codex')!, limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 40 }], readAt: T0 } });
  await h.catalog.flush();
  assert.equal(codex.calls.length, 1);

  // Logged out → models stay listed but unavailable; logged in again → re-listed.
  h.accounts.upsert({ ...h.accounts.get('acc_claude')!, state: 'needs_login' });
  await h.catalog.flush();
  assert.equal(h.catalog.get('claude:claude-opus-5-5')!.available, false);
  assert.equal(claude.calls.length, 1);
  h.accounts.upsert({ ...h.accounts.get('acc_claude')!, state: 'ok' });
  await h.catalog.flush();
  assert.equal(claude.calls.length, 2);
  assert.equal(h.catalog.get('claude:claude-opus-5-5')!.available, true);

  h.accounts.remove('acc_ollama');
  await h.catalog.flush();
  assert.equal(h.catalog.get('ollama:qwen3.8:27b'), undefined);
  h.catalog.stop();
});

test('demo/test mode: a registered fake engine serves the custom-server accounts end to end', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_custom', 'compatible', { auth: 'none' }), false);
  h.engine('fake').lists.set('compatible', [{ model: 'fake-1', name: 'Fake model', efforts: ['none', 'low', 'medium', 'high'] }]);
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.get('compatible:fake-1')!.engine, 'fake');
  const route = await h.router.route({ agent: agent('ag_1'), mode: mode('chat') });
  assert.deepEqual([route.modelId, route.engine, route.accountId], ['compatible:fake-1', 'fake', 'acc_custom']);
});

test('two accounts of one provider share a model row', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_c1', 'claude'), false);
  h.accounts.upsert(account('acc_c2', 'claude', { priority: 1 }), false);
  h.engine('claude').lists.set('claude', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['high'] }]);
  await h.catalog.refresh({ force: true });
  assert.deepEqual(h.catalog.get('claude:claude-opus-5-5')!.accounts.sort(), ['acc_c1', 'acc_c2']);
});


test('decision and embedding models are specialists: −1 ("never") for every other category', () => {
  const nimble = buildModel({ provider: 'ollama', engine: 'compatible', listed: { model: 'nimble:9b', name: 'nimble:9b', efforts: [] }, priors: Priors.parse({ models: [{ match: 'nimble*', strengths: { decision: 0.9 } }] }) });
  assert.equal(nimble.strengths.decision, 0.9);
  assert.equal(nimble.strengths.chat, -1);
  const embed = buildModel({ provider: 'ollama', engine: 'compatible', listed: { model: 'nomic-embed-text-v2', name: 'x', efforts: [] }, priors: Priors.empty() });
  assert.equal(embed.strengths.chat, -1);
  assert.equal(embed.strengths.embeddings, undefined);
  const chat = (model: string) => buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model, name: model, efforts: [] }, priors: Priors.empty() }).strengths.chat;
  for (const model of ['all-minilm:l6-v2', 'sentence-transformers/all-mpnet-base-v2', 'paraphrase-multilingual', 'intfloat/multilingual-e5-large', 'e5-base-v2', 'baai/bge-m3']) assert.equal(chat(model), -1, model);
  for (const model of ['minimax/minimax-m3', 'openbmb/minicpm5-9b', 'google/gemma4-e4b']) assert.equal(chat(model), undefined, `${model} writes`);
  const general = buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model: 'anthropic/claude-opus-5-5', name: 'Opus', efforts: [] }, priors: Priors.empty() });
  assert.deepEqual(general.strengths, {});
  assert.equal(general.tier, 'strong');
});

test('a listed model without a prior: "mini" in Gemini and MiniMax does not make it a small one', () => {
  const tier = (model: string) => buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model, name: model, efforts: [] }, priors: Priors.empty() }).tier;
  for (const model of ['gemini-9-pro', 'google/gemini-9-pro-preview', 'gemini-9-flash', 'minimax/minimax-m3']) assert.equal(tier(model), 'strong', model);
  for (const model of ['gemini-9-flash-lite', 'google/gemini-9-nano', 'gemini-9-mini', 'gpt-9-mini', 'openai/o9-mini-high', 'minimax/minimax-m9-mini', 'ministral-8b', 'openbmb/minicpm5-9b']) assert.equal(tier(model), 'small', model);
});

test('a call model is "never" for written work, also with a family prior and in a row stored before (25.12.2026: it was picked for an agent\'s turn)', () => {
  const priors = Priors.parse({ models: [{ match: 'gpt-realtime*', tier: 'strong', strengths: { chat: 0.8, coding: 0.7 } }] });
  const build = (model: string, uses?: EngineModel['uses']) => buildModel({ provider: 'openai', engine: 'compatible', listed: { model, name: model, efforts: [], ...(uses ? { uses } : {}) }, priors });
  for (const model of ['gpt-realtime-2.1', 'gpt-realtime-mini', 'models/gemini-4-live']) {
    const built = build(model);
    assert.ok(Object.values(built.strengths).length > 5 && Object.values(built.strengths).every((value) => value === -1), model);
    assert.ok(servesUse(built, 'voice') && !built.functions, `${model} still takes calls`);
  }
  const stored = fromRow({ id: 'openai:gpt-realtime-2.1', provider: 'openai', model: 'gpt-realtime-2.1', name: 'x', engine: 'compatible', efforts: '[]', default_effort: null, caps: '{}', scores: null, tier: 'strong', strengths: '{"chat":0.8}', accounts: '[]', available: 1, updated_at: T0 }, priors);
  assert.equal(stored.strengths.chat, -1);
  assert.equal(build('gpt-realtime-2.1', ['work', 'voice']).strengths.chat, 0.8, 'settings.json says that it also writes');
});

test('OpenRouter-style ids match priors by their bare id; the shipped priors file loads', () => {
  const shipped = Priors.parse(JSON.parse(readFileSync(new URL('../../../resources/model-priors.json', import.meta.url), 'utf8')));
  const opus = buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model: 'anthropic/claude-opus-5-5', name: 'anthropic/claude-opus-5-5', efforts: [] }, priors: shipped });
  const sol = buildModel({ provider: 'codex', engine: 'codex', listed: { model: 'gpt-6.1-sol', name: 'gpt-6.1-sol', efforts: ['medium'] }, priors: shipped });
  assert.equal(opus.name, 'Claude Opus 5.5');
  assert.deepEqual(opus.efforts, ['low', 'medium', 'high', 'xhigh', 'max']); // engine reported none → priors
  assert.ok(opus.strengths['video-animation'] > 0.5);
  assert.ok(sol.strengths['video-animation'] < -0.3);
  assert.deepEqual(sol.efforts, ['medium']); // the engine's own list wins
});

test('a failing listing is not re-run on every limits update; it is retried after 10 minutes', async () => {
  const h = await standardSetup();
  h.catalog.start();
  const local = h.engine('compatible');
  local.lists.set('ollama', new Error('server down'));
  h.accounts.upsert(account('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }));
  await h.catalog.flush();
  assert.equal(local.calls.length, 1);
  const churn = () => h.accounts.upsert({ ...h.accounts.get('acc_ollama')!, limits: { windows: [], readAt: h.clock.now() } });
  churn();
  await h.catalog.flush();
  churn();
  await h.catalog.flush();
  assert.equal(local.calls.length, 1, 'limits churn does not re-run a failing listing');
  h.clock.advance(11 * 60_000);
  local.lists.set('ollama', [{ model: 'qwen3.8:27b', name: 'qwen3.8:27b', efforts: [] }]);
  churn();
  await h.catalog.flush();
  assert.equal(local.calls.length, 2);
  assert.ok(h.catalog.get('ollama:qwen3.8:27b'));
  h.catalog.stop();
});


test('account events debounced before a full refresh are covered by it (first start lists each account once)', async () => {
  const h = setup();
  h.catalog.start();
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['medium'] }]);
  h.accounts.upsert(account('acc_codex', 'codex')); // detection adopts a login → debounced listing
  await h.catalog.refresh({ force: true }); // the initial full refresh follows right away
  await new Promise((resolve) => setTimeout(resolve, 10)); // let the debounce timer fire
  await h.catalog.flush();
  assert.deepEqual(h.engine('codex').calls, ['acc_codex']);
  assert.ok(h.catalog.get('codex:gpt-6.1-sol')?.available);
  h.catalog.stop();
});
