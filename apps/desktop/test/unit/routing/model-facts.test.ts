// The table of models in the prompt: only work models that can run now, each once, the most used ones and the best-rated newcomer,
// ordered by the model table's overall score; "–" where nothing is measured, never our priors. 21.12.2026 (Stanislaus): no
// Artificial Analysis column, and every cost column holds one test's own dollars – a gap is "–", never another test's figure.
// 25.12.2026 (Stanislaus): a cost per solved task always stands, our estimate marked "~" where the test has not measured a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREDITS, factsTable, sourceOf, specialistKinds } from '../../../src/runtime/routing/model-facts.ts';
import { availableEntries } from '../../../src/runtime/routing/pool.ts';
import { hearsInTurn, INPUTS_LEGEND, takesIn } from '../../../src/runtime/models/hears.ts';
import type { Account, ModelInfo, ModelScores } from '../../../src/shared/model/providers.ts';

function model(id: string, patch: Partial<ModelInfo> = {}): ModelInfo {
  return { id, provider: 'claude', model: id, name: id, engine: 'claude', efforts: [], caps: {}, tier: 'frontier', strengths: { chat: 0.3 }, available: true, accounts: ['acc_plan'], ...patch };
}
/** A model table row with only an overall score (and what the patch adds). */
const scored = (overall: number, patch: Partial<ModelScores> = {}): ModelScores => ({ overall, by: {}, taskCosts: [], solved: [], ...patch });
const ACCOUNTS: Account[] = [
  { id: 'acc_plan', provider: 'claude', label: 'Claude Code', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
  { id: 'acc_key', provider: 'openrouter', label: 'OpenRouter', auth: 'api_key', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
  { id: 'acc_local', provider: 'ollama', label: 'Ollama', auth: 'local', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 },
];

/** The table's rows without its two head lines, the count and the credits at the end. */
const rows = (table: string) => table.split('\n').slice(2).filter((line) => line.includes(' | '));
const columnsOf = (table: string) => table.split('\n')[1].split(' | ');

const options = (models: ModelInfo[], accounts = ACCOUNTS) => availableEntries(
  models.filter((model) => !specialistKinds(model)),
  (model) => accounts.filter((account) => model.accounts.includes(account.id)),
);

test('the table ranks by the model table\'s overall, not internal smarts, and shows the latest version once, plan first', () => {
  const models = [
    model('Claude Fable 5.1', { model: 'claude-fable-5-1', scores: scored(63) }),
    model('Claude Fable 5.2', { model: 'claude-fable-5-2', scores: scored(65), note: 'Good for: one hard text.' }),
    model('Claude Opus 5.5', { model: 'claude-opus-5-5', scores: scored(59), smarts: 94, price: { inputPerM: 4, outputPerM: 20, source: 'priors' } }),
    model('Opus via a gateway', { model: 'anthropic/claude-opus-5.5', accounts: ['acc_key'], engine: 'compatible', scores: scored(59) }),
    model('qwen3.8', { provider: 'ollama', engine: 'compatible', tier: 'local', accounts: ['acc_local'], smarts: 62 }),
    model('whisper', { functions: ['stt'], strengths: { stt: 0.9, chat: -1 } }),
    model('Gone', { available: false, smarts: 99 }),
    model('Signed out', { accounts: ['no-account'] }),
  ];
  const recent = [{ model: 'Claude Opus 5.5', count: 8 }, { model: 'Opus via a gateway', count: 3 }, { model: 'Claude Fable 5.2', count: 10 }];
  const table = factsTable(options(models), recent);
  assert.deepEqual(rows(table), [
    'Claude Fable 5.2 | not known | 65 | – | – | none | – | plan | Good for: one hard text.',
    'Claude Opus 5.5 | not known | 59 | – | – | none | 4 / 20 | plan or API key | –',
    'qwen3.8 | not known | – | – | – | – | – | local | –',
  ]);
  const [source] = table.split('\n');
  const columns = columnsOf(table);
  assert.match(source, /^Benchmark figures, not our price; "–" = not measured, never zero.*models\.list\. "takes in" = /, 'one short line points to models.list for the full legend');
  assert.ok(source.length < 380 + INPUTS_LEGEND.length, 'the full legend is not repeated in every prompt');
  assert.equal(columns.length, rows(table)[0].split(' | ').length, 'one column per cell of a row');
  assert.equal(columns.slice(1, 6).join(' | '), "takes in | overall | intelligence | Arena (people's votes) | Arena rank 1 on", 'what reaches the model, then the three values side by side, overall first, then where Arena ranks it first');
  assert.ok(!columns.some((column) => column.startsWith('cost per')), 'no cost column while no model has a cost');
  assert.equal(table.split('\n').at(-1), CREDITS, 'the model table\'s sources are named under the rows');
  assert.doesNotMatch(table, /\bAA\b|~\$/, 'no Artificial Analysis column, no figure from another test');
  assert.equal(factsTable(options([...models].reverse()), recent), table, 'catalog order does not affect output');
  assert.equal(factsTable([]), '');
});

test('B-083: a key holding a plan\'s monthly API credits is paid like a plan, as routing and booking treat it', () => {
  const key: Account = { ...ACCOUNTS[1], id: 'acc_anthropic', provider: 'anthropic', label: 'Anthropic' };
  const opus = model('Claude Opus 5.5', { provider: 'anthropic', engine: 'anthropic', accounts: ['acc_anthropic'], smarts: 94 });
  assert.equal(sourceOf(opus, key), 'API key');
  assert.equal(sourceOf(opus, { ...key, credits: true }), 'plan');
  assert.equal(sourceOf(opus, { ...key, auth: 'env', credits: true }), 'plan');
  const table = factsTable(options([opus], [{ ...key, credits: true }]));
  assert.deepEqual(rows(table), ['Claude Opus 5.5 | not known | – | – | – | – | – | plan | –']);
  assert.equal(table.split('\n').length, 3, 'no source to name without a figure');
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

test('13.1.15: what a model takes in is what its route really hands it – never what only the model could, and never a video', () => {
  const takes = (engine: ModelInfo['engine'], caps: ModelInfo['caps'], id = 'some-model') => takesIn({ engine, model: id, caps });
  for (const engine of ['codex', 'acp', 'compatible'] as const) assert.equal(takes(engine, { audioIn: true, vision: true }), 'pictures, sound', engine);
  for (const engine of ['claude', 'anthropic', 'openai'] as const) assert.equal(takes(engine, { audioIn: true, vision: true }), 'pictures', `${engine} sends a recording as its words`);
  assert.equal(takes('compatible', { vision: true, audioIn: false }, 'google/gemini-3.8-flash'), 'pictures', 'the listing outranks the name');
  assert.equal(takes('compatible', { vision: false }), 'text only');
  assert.equal(takes('compatible', { vision: false, audioIn: true }), 'sound, no pictures');
  assert.equal(takes('compatible', { audioIn: true }), 'sound', 'whether it sees is not known, so it is not said');
  assert.equal(takes('compatible', {}), undefined, 'what nobody knows is not said');
  assert.equal(hearsInTurn({ engine: 'compatible', model: 'whisper', caps: { audioIn: true }, functions: ['stt'] }), false, 'a speech model takes no turn');
  assert.match(INPUTS_LEGEND, /With "sound".*otherwise it reads the words.*media\.view.*preview.*video:true.*complete video.*actual audio together.*60 s.*media\.listen/);
});
