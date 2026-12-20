// The table of models in the prompt: only work models that can run now, each once, the most used ones and the best-rated newcomer,
// ordered by the model table's overall score (else the AA index); "–" where nothing is measured, never our priors.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREDITS, FACTS_MODELS, factsTable, priceText, scoresLegend, scoresText, sourceOf, specialistKinds, temperatureTag } from '../../../src/runtime/routing/model-facts.ts';
import { availableEntries } from '../../../src/runtime/routing/pool.ts';
import type { Account, ModelInfo, ModelScores } from '../../../src/shared/model/providers.ts';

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

/** The table's rows without its two head lines, the count and the credits at the end. */
const rows = (table: string) => table.split('\n').slice(2).filter((line) => line.includes(' | '));
const names = (table: string) => rows(table).map((line) => line.split(' | ')[0]);
const AA_SOURCE = 'Source: Artificial Analysis (https://artificialanalysis.ai).';

const options = (models: ModelInfo[], accounts = ACCOUNTS) => availableEntries(
  models.filter((model) => !specialistKinds(model)),
  (model) => accounts.filter((account) => model.accounts.includes(account.id)),
);

test('the table uses real AA ratings, not internal smarts, and shows the latest version once, plan first', () => {
  const models = [
    model('Claude Fable 5.1', { model: 'claude-fable-5-1', aaIndex: 63 }),
    model('Claude Fable 5.2', { model: 'claude-fable-5-2', aaIndex: 65, note: 'Good for: one hard text.' }),
    model('Claude Opus 5.5', { model: 'claude-opus-5-5', aaIndex: 59, smarts: 94, price: { inputPerM: 4, outputPerM: 20, source: 'priors' } }),
    model('Opus via a gateway', { model: 'anthropic/claude-opus-5.5', accounts: ['acc_key'], engine: 'compatible', aaIndex: 59 }),
    model('qwen3.8', { provider: 'ollama', engine: 'compatible', tier: 'local', accounts: ['acc_local'], smarts: 62 }),
    model('whisper', { functions: ['stt'], strengths: { stt: 0.9, chat: -1 } }),
    model('Gone', { available: false, smarts: 99 }),
    model('Signed out', { accounts: ['no-account'] }),
  ];
  const recent = [{ model: 'Claude Opus 5.5', count: 8 }, { model: 'Opus via a gateway', count: 3 }, { model: 'Claude Fable 5.2', count: 10 }];
  const table = factsTable(options(models), recent);
  assert.deepEqual(rows(table), [
    'Claude Fable 5.2 | AA 65 | – | – | – | – | – | – | plan | – | Good for: one hard text.',
    'Claude Opus 5.5 | AA 59 | – | – | – | 4 / 20 | – | – | plan or API key | – | –',
    'qwen3.8 | – | – | – | – | – | – | – | local | – | –',
  ]);
  const [source, columns] = table.split('\n');
  assert.match(source, /^Benchmark figures, not our price; "–" = not measured, never zero.*models\.list\.$/, 'one short line points to models.list for the full legend');
  assert.ok(source.length < 250, 'the full legend is not repeated in every prompt');
  assert.equal(columns.split(' | ').length, 11, 'one column per cell of a row');
  assert.equal(columns.split(' | ').slice(1, 5).join(' | '), "overall | intelligence | Arena (people's votes) | Arena rank 1 on", 'the three values side by side, overall first, then where Arena ranks it first');
  assert.equal(table.split('\n').at(-1), AA_SOURCE, 'only AA rates them, so only AA is named under the rows');
  assert.equal(factsTable(options([...models].reverse()), recent), table, 'catalog order does not affect output');
  assert.equal(factsTable([]), '');
});

test('the cost per task is the benchmark\'s own: one figure, else per effort the model takes; a missing one is "–", a tiny one stays visible', () => {
  const values = model('Test', { efforts: ['low', 'medium', 'high'], aaIndex: 58, price: { inputPerM: 2, outputPerM: 10, source: 'priors' }, aaCostByEffort: { low: 0.0001234, max: 10, high: 0.51 } });
  const row = (entry: ModelInfo) => rows(factsTable(options([entry])))[0];
  assert.equal(row({ ...values, aaTaskCost: 0.2 }), 'Test | AA 58 | – | – | – | 2 / 10 | AA $0.2 | – | plan | – | –');
  assert.equal(row(values), 'Test | AA 58 | – | – | – | 2 / 10 | AA $0.000123 (low), $0.51 (high) | – | plan | – | –', 'an effort the model does not take is left out');
  assert.equal(row(model('Other', { aaIndex: 35 })), 'Other | AA 35 | – | – | – | – | – | – | plan | – | –');
});

test(`at most ${FACTS_MODELS} models, duplicates counted once; a used one is never pushed out by higher scores`, () => {
  const many = Array.from({ length: 12 }, (_, i) => model(`Model ${i}b`, { aaIndex: 40 + i, price: { inputPerM: 1, outputPerM: 5, source: 'priors' } }));
  const withDuplicate = [...many, model('Model 11b', { id: 'api:Model 11b', accounts: ['acc_key'], aaIndex: 51 })];
  const table = factsTable(options(withDuplicate), [{ model: 'Model 0b', count: 2 }]);
  assert.deepEqual(names(table), [...Array.from({ length: FACTS_MODELS - 1 }, (_, i) => `Model ${11 - i}b`), 'Model 0b'], 'the used one is in, the rest are the best-rated');
  assert.match(rows(table)[0], / \| plan or API key \| /);
  assert.ok(table.endsWith(`\n(+4 more in models.list)\n${AA_SOURCE}`));
  assert.ok(rows(table).every((line) => line.length < 80), 'a row is short');
});

test('the last place goes to the best-rated model with no recent use, so a new release shows up', () => {
  const used = Array.from({ length: FACTS_MODELS }, (_, i) => model(`Used ${i}b`, { aaIndex: 40 + i }));
  const recent = used.map(({ id }, i) => ({ model: id, count: 20 - i }));
  const unused = [model('Newer', { aaIndex: 70 }), model('Other', { aaIndex: 60 }), model('Unrated', { smarts: 99 })];
  const table = factsTable(options([...used, ...unused]), recent);
  assert.deepEqual(names(table), ['Newer', ...used.slice(0, -1).map((entry) => entry.name).reverse()], 'one place only: the least used model makes way');
  assert.ok(table.endsWith(`(+3 more in models.list)\n${AA_SOURCE}`));
  assert.ok(names(factsTable(options([...used, unused[2]]), recent)).includes('Used 7b'), 'without a rating no place is kept');
  const twoRoutes = [...used, model('Newer', { aaIndex: 70 }), model('Newer', { id: 'api:Newer', accounts: ['acc_key'], aaIndex: 70 })];
  assert.equal(rows(factsTable(options(twoRoutes), [...recent.slice(0, -1), { model: 'api:Newer', count: 50 }, recent.at(-1)!]))[0], 'Newer | AA 70 | – | – | – | – | – | – | plan or API key | – | –', 'a use of either route counts for the model');
});

test('B-083: a key holding a plan\'s monthly API credits is paid like a plan, as routing and booking treat it', () => {
  const key: Account = { ...ACCOUNTS[1], id: 'acc_anthropic', provider: 'anthropic', label: 'Anthropic' };
  const opus = model('Claude Opus 5.5', { provider: 'anthropic', engine: 'anthropic', accounts: ['acc_anthropic'], smarts: 94 });
  assert.equal(sourceOf(opus, key), 'API key');
  assert.equal(sourceOf(opus, { ...key, credits: true }), 'plan');
  assert.equal(sourceOf(opus, { ...key, auth: 'env', credits: true }), 'plan');
  const table = factsTable(options([opus], [{ ...key, credits: true }]));
  assert.deepEqual(rows(table), ['Claude Opus 5.5 | – | – | – | – | – | – | – | plan | – | –']);
  assert.equal(table.split('\n').length, 3, 'no source to name without a figure');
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

const OPUS_SCORES: ModelScores = {
  overall: 56.7, intelligence: 53.9, effort: 'max', by: { epoch: 51.6, arena: 61.4 },
  costs: [{ effort: 'high', dollars: 2.41 }, { effort: 'max', dollars: 7.6 }], solved: [{ test: 'swerebench', effort: 'high', dollars: 1.92 }], votes: 1511, firsts: 'agent; webdev: image to webdev',
  efforts: [{ effort: 'high', overall: 52.8, intelligence: 50.4 }, { effort: 'low', overall: 40.2 }],
  note: 'high → max: +4 points for 3.2× the cost in Arena (one test), better value than usual · low → high: +13 points for 2.0× the cost in AA, better value than usual (Arena: usual)',
};
const OPUS_MAX_NOTE = 'high → max: +4 points for 3.2× the cost in Arena (one test), better value than usual';

test('the model table leads the prompt table: its overall ranks and shows before AA\'s index, then intelligence, people\'s votes and the effort note; every source named under it', () => {
  const opus = model('Opus', { efforts: ['high', 'max'], aaIndex: 59, aaTaskCost: 0.2, scores: OPUS_SCORES });
  const onlyAa = model('Only AA', { aaIndex: 60 });
  const top = model('Top', { aaIndex: 50, scores: { ...OPUS_SCORES, overall: 70, effort: undefined, costs: [{ dollars: 0.5, derived: true }], solved: [], efforts: undefined, note: undefined, firsts: undefined } });
  const table = factsTable(options([onlyAa, top, opus]));
  assert.deepEqual(rows(table), [
    'Top | 70 | 54 | 1511 | none | – | ~$0.5 | – | plan | – | –',
    'Only AA | AA 60 | – | – | – | – | – | – | plan | – | –',
    `Opus | 57 (max), 53 (high) | 54 (max), 50 (high) | 1511 | agent; webdev: image to webdev | – | $2.41 (high), $7.6 (max) | $1.92 (SWE-rebench high) | plan | ${OPUS_MAX_NOTE} | –`,
  ], 'the overall is on AA\'s scale, so both rank together; ~: worked out from DeepSWE alone; low is an effort Opus does not take here');
  assert.doesNotMatch(table, /AA 59|AA 50/, 'AA\'s index stands only where the model table has no row');
  assert.equal(table.split('\n').at(-1), CREDITS, 'a row of the model table names all its sources, with links and licences, under the rows');
  assert.equal(scoresLegend([{ scores: OPUS_SCORES }]).endsWith(CREDITS), true, 'models.list credits them too');
  assert.equal(rows(factsTable(options([{ ...opus, efforts: ['high'] }])))[0], 'Opus | 57 (max), 53 (high) | 54 (max), 50 (high) | 1511 | agent; webdev: image to webdev | – | $2.41 (high) | $1.92 (SWE-rebench high) | plan | – | –', 'an effort the model does not take is left out, also from the effort note');
});

test('models.list: every source of the model table named, a gap "–", below the scale "<0"; nothing without a row', () => {
  assert.equal(scoresText({ scores: OPUS_SCORES, efforts: [] }), "overall 57 (max), 53 (high), 40 (low) · intelligence 54 (max), 50 (high) · Arena (people's votes) 1511 · Arena rank 1 on agent; webdev: image to webdev · Epoch 52 · Arena agent 61 · coding – · "
    + `$/task $2.41 (high), $7.6 (max) · $/solved $1.92 (SWE-rebench high) · effort note ${OPUS_SCORES.note}`);
  const coder: ModelScores = { overall: 12, by: { swerebench: 20.4, deepswe: -3 }, costs: [], solved: [] };
  assert.equal(scoresText({ scores: coder, efforts: [] }), "overall 12 · intelligence – · Arena (people's votes) – · Arena rank 1 on none · Epoch – · Arena agent – · coding SWE-rebench 20, DeepSWE <0 · $/task – · $/solved –");
  assert.equal(scoresText({ efforts: [] }), undefined);
  assert.equal(scoresLegend([{}]), '', 'no legend while no model has a row');
  assert.match(scoresLegend([{}, { scores: coder }]), /^Overall: agent work .*Arena \(people's votes\): .*no overall: not in the model table.*Sources \(credited as their licences ask\): Artificial Analysis \(https:\/\/artificialanalysis\.ai\);.*LLMBenchmark\.ai \(https:\/\/llmbenchmark\.ai\), CC BY 4\.0\.$/);
});