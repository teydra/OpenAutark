// Model catalog: refresh from several providers, priors merge, coalescing/throttle, account
// events and specialist models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, standardSetup, T0 } from './harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { buildModel, fromRow } from '../../../src/runtime/models/catalog-merge.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
import { servesUse } from '../../../src/shared/model/models-uses.ts';

test('a failing account is logged, never thrown, and keeps its previous listing', async () => {
  const h = await standardSetup();
  h.engine('claude').lists.set('claude', new Error('claude down'));
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['medium'] }]);
  await h.catalog.refresh({ force: true }); // must not reject
  assert.ok(h.warnings.some((w) => w.message === 'model list failed' && w.data?.accountId === 'acc_claude'));
  const ids = h.catalog.list().map((model) => model.id).sort();
  assert.deepEqual(ids, ['claude:claude-haiku-5-5', 'claude:claude-opus-5-5', 'codex:gpt-6.1-sol']);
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
