// The prompt shortlist: only work models that can run now, each once, most used first; AA ratings are not our priors.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FACTS_MODELS, factsLine, priceText, sourceOf, specialistKinds, temperatureTag } from '../../../src/runtime/routing/model-facts.ts';
import { availableEntries } from '../../../src/runtime/routing/pool.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';

function model(id: string, patch: Partial<ModelInfo> = {}): ModelInfo {
  return { id, provider: 'claude', model: id, name: id, engine: 'claude', efforts: [], caps: {}, tier: 'frontier', strengths: { chat: 0.3 }, available: true, accounts: ['acc_plan'], ...patch };
}
const ACCOUNTS: Account[] = [
  { id: 'acc_plan', provider: 'claude', label: 'Claude Code', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
  { id: 'acc_key', provider: 'openrouter', label: 'OpenRouter', auth: 'api_key', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
  { id: 'acc_local', provider: 'ollama', label: 'Ollama', auth: 'local', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
];

test('price text: "$4/$20", "$0.1/$0.5"; none without a price', () => {
  assert.equal(priceText({ price: { inputPerM: 4, outputPerM: 20, source: 'priors' } }), '$4/$20');
  assert.equal(priceText({ price: { inputPerM: 0.1, outputPerM: 0.5, source: 'priors' } }), '$0.1/$0.5');
  assert.equal(priceText({}), undefined);
});

const options = (models: ModelInfo[], accounts = ACCOUNTS) => availableEntries(
  models.filter((model) => !specialistKinds(model)),
  (model) => accounts.filter((account) => model.accounts.includes(account.id)),
);

test('the shortlist uses real AA ratings, not internal smarts, and shows the latest version once, plan first', () => {
  const models = [
    model('Claude Fable 5.1', { model: 'claude-fable-5-1', aaIndex: 63 }),
    model('Claude Fable 5.2', { model: 'claude-fable-5-2', aaIndex: 65 }),
    model('Claude Opus 5.5', { model: 'claude-opus-5-5', aaIndex: 59, smarts: 94, price: { inputPerM: 4, outputPerM: 20, source: 'priors' } }),
    model('Opus via a gateway', { model: 'anthropic/claude-opus-5.5', accounts: ['acc_key'], engine: 'compatible', aaIndex: 59 }),
    model('qwen3.8', { provider: 'ollama', engine: 'compatible', tier: 'local', accounts: ['acc_local'], smarts: 62 }),
    model('whisper', { functions: ['stt'], strengths: { stt: 0.9, chat: -1 } }),
    model('Gone', { available: false, smarts: 99 }),
    model('Signed out', { accounts: ['no-account'] }),
  ];
  const recent = [{ model: 'Claude Opus 5.5', count: 8 }, { model: 'Opus via a gateway', count: 3 }, { model: 'Claude Fable 5.2', count: 10 }];
  const line = factsLine(options(models), recent);
  assert.equal(line, 'Models I can use (API $in/$out per 1M tokens · AA intelligence, higher is better (Data: Artificial Analysis) · effort on preferred route): Claude Opus 5.5 $4/$20 · AA 59 · plan or API key; Claude Fable 5.2 · AA 65 · plan; qwen3.8 · AA: no data yet · local · takes temperature. Plan: included up to quota; API key: metered; local: no token charge.');
  assert.equal(factsLine(options([...models].reverse()), recent), line, 'catalog order does not affect output');
  assert.match(factsLine(options(models)), /: Claude Fable 5\.2 · AA 65 · plan; Claude Opus 5\.5/);
  assert.equal(factsLine([]), '');
});

test('the prompt shows measured scores only at supported efforts, independently of API price and overall score', () => {
  const entry = model('Test', {
    efforts: ['low', 'medium', 'high'], aaIndex: 58, aaByEffort: { high: 57, max: 58, low: 0 },
    price: { inputPerM: 2, outputPerM: 10, source: 'priors' },
  });
  assert.ok(factsLine(options([entry])).includes('Test $2/$10 · AA 58 (low 0, high 57) · low–high · plan'));
  assert.ok(factsLine(options([{ ...entry, aaIndex: undefined }])).includes('AA (low 0, high 57) · low–high'));
});

test('AA task cost is a benchmark, not an API rate; missing costs stay absent and tiny ones stay visible', () => {
  const values = model('Test', {
    efforts: ['low', 'medium', 'high'], aaIndex: 58, aaByEffort: { high: 57, low: 44 },
    aaCostByEffort: { low: 0.0001234, max: 10, medium: 0, high: 0.51 }, aaTaskCost: 0.2,
  });
  const line = factsLine(options([values]));
  assert.ok(line.includes('AA $/task: benchmark only, not a forecast'));
  assert.ok(line.includes('AA 58 (low 44/$0.000123, medium –/$0, high 57/$0.51, unspecified $0.2)'));
  assert.doesNotMatch(line, /max|\$10/);
  assert.ok(!factsLine(options([model('Other', { aaIndex: 35 })])).includes('$/task'));
});

test(`at most ${FACTS_MODELS} models, duplicates counted once, with the most used ahead of higher scores`, () => {
  const many = Array.from({ length: 12 }, (_, i) => model(`Model ${i}b`, { aaIndex: 40 + i, price: { inputPerM: 1, outputPerM: 5, source: 'priors' } }));
  const withDuplicate = [...many, model('Model 11b', { id: 'api:Model 11b', accounts: ['acc_key'], aaIndex: 51 })];
  const line = factsLine(options(withDuplicate), [{ model: 'Model 0b', count: 2 }]);
  assert.match(line, /: Model 0b .*?; Model 11b .*? · plan or API key;/);
  assert.equal((line.match(/ · plan/g) ?? []).length, FACTS_MODELS);
  assert.match(line, /\(\+4 more in models\.list\)/);
  assert.ok(line.length < 750, `${line.length} characters`);
});

test('the last place goes to the best-rated model with no recent use, so a new release shows up', () => {
  const used = Array.from({ length: FACTS_MODELS }, (_, i) => model(`Used ${i}b`, { aaIndex: 40 + i }));
  const recent = used.map(({ id }, i) => ({ model: id, count: 20 - i }));
  const unused = [model('Newer', { aaIndex: 70 }), model('Other', { aaIndex: 60 }), model('Unrated', { smarts: 99 })];
  const line = factsLine(options([...used, ...unused]), recent);
  assert.match(line, /; Used 6b · AA 46 · plan; Newer · AA 70 · plan \(\+3 more in models\.list\)/);
  assert.doesNotMatch(line, /Used 7b|Other|Unrated/, 'one place only: the least used model makes way');
  assert.match(factsLine(options([...used, unused[2]]), recent), /Used 7b · AA 47 · plan \(\+1 more/, 'without a rating no place is kept');
  const twoRoutes = [...used, model('Newer', { aaIndex: 70 }), model('Newer', { id: 'api:Newer', accounts: ['acc_key'], aaIndex: 70 })];
  assert.match(factsLine(options(twoRoutes), [...recent.slice(0, -1), { model: 'api:Newer', count: 50 }, recent.at(-1)!]), /: Newer · AA 70 · plan or API key; /, 'a use of either route counts for the model');
});

test('B-083: a key holding a plan\'s monthly API credits is paid like a plan, as routing and booking treat it', () => {
  const key: Account = { ...ACCOUNTS[1], id: 'acc_anthropic', provider: 'anthropic', label: 'Anthropic' };
  const opus = model('Claude Opus 5.5', { provider: 'anthropic', engine: 'anthropic', accounts: ['acc_anthropic'], smarts: 94 });
  assert.equal(sourceOf(opus, key), 'API key');
  assert.equal(sourceOf(opus, { ...key, credits: true }), 'plan');
  assert.equal(sourceOf(opus, { ...key, auth: 'env', credits: true }), 'plan');
  assert.match(factsLine(options([opus], [{ ...key, credits: true }])), /Claude Opus 5\.5 · AA: no data yet · plan\./);
});

test('B-083 (owner 09.11.): the temperature tag marks only models that take one beside their thinking – never Claude Code, a thinking Claude or a reasoning GPT', () => {
  const at = (engine: string, id: string) => temperatureTag({ engine, model: id });
  for (const id of ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'claude-opus-5-5', 'claude-fable-5-1']) assert.equal(at('claude', id), undefined, `plan ${id}`);
  for (const id of ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-opus-5-5']) assert.equal(at('anthropic', id), undefined, `API ${id} thinks`);
  assert.equal(at('anthropic', 'claude-haiku-4-5'), 'takes temperature', 'runs without thinking on the API anyway');
  assert.equal(at('compatible', 'llama3.3'), 'takes temperature');
  assert.equal(at('compatible', 'gemini-3-pro-preview'), undefined, 'Gemini 3+ keeps its default');
  assert.equal(at('openai', 'gpt-4.1'), 'takes temperature');
  for (const id of ['gpt-6-sol', 'gpt-6.1-sol']) assert.equal(at('openai', id), undefined, `${id}: only without reasoning`);
  assert.equal(at('codex', 'gpt-6-sol'), undefined, 'Codex keeps its own');
  // a gateway's older Claude runs at its only effort none (no reasoning sent): it takes one; with efforts above none it would think
  assert.equal(temperatureTag({ engine: 'compatible', model: 'anthropic/claude-haiku-4.5', efforts: ['none'] }), 'takes temperature');
  assert.equal(temperatureTag({ engine: 'compatible', model: 'anthropic/claude-haiku-4.5', efforts: ['low', 'high'] }), undefined);
  assert.equal(temperatureTag({ engine: 'compatible', model: 'anthropic/claude-sonnet-4.6', efforts: ['none'] }), undefined, 'adaptive thinking');
  const sonnet = model('Claude Sonnet 4.6', { model: 'claude-sonnet-4-6', smarts: 80 });
  assert.match(factsLine(options([sonnet])), /Claude Sonnet 4\.6 · AA: no data yet · plan\./);
});

test('a model of an ACP plan CLI is paid by its plan, with or without the account at hand', () => {
  for (const provider of ['gemini-cli', 'copilot', 'kimi-cli'] as const) {
    const acp = model(`${provider} model`, { provider, engine: 'acp', accounts: [] });
    assert.equal(sourceOf(acp), 'plan', provider);
    assert.equal(sourceOf(acp, { ...ACCOUNTS[0], id: `acc_${provider}`, provider }), 'plan', provider);
  }
  assert.equal(sourceOf(model('Claude Opus 5.5', { accounts: [] })), 'plan');
  assert.equal(sourceOf(model('gpt-6', { provider: 'openai', engine: 'openai', accounts: [] })), 'API key');
  assert.equal(sourceOf(model('llama', { provider: 'ollama', engine: 'compatible', accounts: [] })), 'local');
  assert.equal(sourceOf(model('Claude Opus 5.5'), { ...ACCOUNTS[0], plan: 'api' }), 'API key', 'Claude Code signed in with an API key');
  assert.equal(sourceOf(model('x'), { ...ACCOUNTS[1], provider: 'compatible', auth: 'none' }), 'endpoint');
});
