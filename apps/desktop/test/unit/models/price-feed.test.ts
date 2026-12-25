// B-078 (D16): the model facts – real list prices and smarts in the shipped priors (Fable 5.1 and GPT-6 Astra never above
// Opus 5.5 and GPT-6.1 Sol), relCost derived from the prices, and the keyless OpenRouter list (runtime/models/price-feed.ts)
// that prices only models the priors leave unpriced and gives every model its release day and, until we wrote a note, a description.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Priors, relCostOfPrices } from '../../../src/runtime/models/priors.ts';
import { buildModel, noteFor, priceFor } from '../../../src/runtime/models/catalog-merge.ts';
import { aboutText, feedDue, feedKey, parseFeed, PRICE_FEED_MS, refreshFeed, storedFeed } from '../../../src/runtime/models/price-feed.ts';
import { listPrice } from '../../../src/runtime/models/pricing.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb } from '../store/helpers.ts';

const shipped = Priors.load(path.resolve(import.meta.dirname, '../../../resources/model-priors.json'));
const prior = (model: string) => shipped.forModel(model)!;

test('shipped priors: the list prices, smarts, and relCost from the prices (Opus 0.4, Fable 1.0)', () => {
  assert.deepEqual([prior('claude-opus-5-5').priceInputPerM, prior('claude-opus-5-5').priceOutputPerM], [4, 20]);
  assert.deepEqual([prior('claude-fable-5-1').priceInputPerM, prior('claude-fable-5-1').priceOutputPerM], [10, 50]);
  assert.deepEqual([prior('claude-sonnet-5-5').priceInputPerM, prior('claude-sonnet-5-5').priceOutputPerM], [2, 10]);
  assert.deepEqual([prior('claude-haiku-5-5').priceInputPerM, prior('claude-haiku-5-5').priceOutputPerM], [0.1, 0.5], 'FIXES-3 C2: the published list price, which Claude Code books (18.11.2026: three Haiku turns to the microdollar)');
  assert.deepEqual([prior('claude-fable-5-2').priceInputPerM, prior('claude-fable-5-2').priceOutputPerM], [8, 40]);
  assert.deepEqual([prior('gpt-6-astra').priceInputPerM, prior('gpt-6-astra').priceOutputPerM], [10, 50]);
  assert.deepEqual([prior('gpt-6.1-terra').priceInputPerM, prior('gpt-6.1-terra').priceOutputPerM], [1, 5]);
  assert.equal(prior('claude-opus-5-5').relCost, 0.4);
  assert.equal(prior('claude-fable-5-1').relCost, 1);
  assert.equal(prior('claude-sonnet-5-5').relCost, 0.2);
  assert.equal(relCostOfPrices(0.1, 0.5), 0.01);
  for (const entry of shipped.data.models) if (entry.smarts !== undefined) assert.ok(entry.smarts >= 0 && entry.smarts <= 100, entry.match);
});

test('shipped priors: Fable 5.1 and GPT-6 Astra are rated no higher than Opus 5.5 and GPT-6.1 Sol', () => {
  for (const [older, newer] of [['claude-fable-5-1', 'claude-opus-5-5'], ['gpt-6-astra', 'gpt-6.1-sol']] as const) {
    const a = prior(older);
    const b = prior(newer);
    assert.ok((a.smarts ?? 0) <= (b.smarts ?? 0), `${older} smarts`);
    for (const [category, value] of Object.entries(a.strengths)) {
      if (b.strengths[category] !== undefined) assert.ok(value <= b.strengths[category], `${older} ${category} ${value} > ${b.strengths[category]}`);
    }
  }
});

test('smarts and a parsed relCost: an explicit relCost wins over the prices, smarts are clamped', () => {
  const priors = Priors.parse({ models: [
    { match: 'a*', relCost: 0.3, priceInputPerM: 10, priceOutputPerM: 50, smarts: 140, strengths: {} },
    { match: 'b*', priceInputPerM: 2, priceOutputPerM: 10, smarts: 'x', strengths: {} },
  ] });
  assert.equal(priors.forModel('a1')!.relCost, 0.3);
  assert.equal(priors.forModel('a1')!.smarts, 100);
  assert.equal(priors.forModel('b1')!.relCost, 0.2);
  assert.equal(priors.forModel('b1')!.smarts, undefined);
});

test('the catalog model carries smarts and its price; local models have none', () => {
  const opus = buildModel({ provider: 'claude', engine: 'claude', listed: { model: 'claude-opus-5-5', name: 'claude-opus-5-5', efforts: [] }, priors: shipped });
  assert.equal(opus.smarts, 94);
  assert.deepEqual(opus.price, { inputPerM: 4, outputPerM: 20, source: 'priors' });
  assert.equal(opus.relCost, 0.4);
  const local = buildModel({ provider: 'ollama', engine: 'compatible', listed: { model: 'qwen3.8:8b', name: 'qwen3.8:8b', efforts: [] }, priors: shipped });
  assert.equal(local.price, undefined);
  assert.equal(local.relCost, 0);
});

const FEED = { data: [
  { id: 'anthropic/claude-opus-5.5', pricing: { prompt: '0.000005', completion: '0.000025' } },
  { id: 'mistralai/mistral-large-3', created: 1_798_000_000, description: 'Mistral Large 3 is a model for [long documents](https://example.org/x). It reads much.', pricing: { prompt: '0.000002', completion: '0.000006' } },
  { id: 'mistralai/mistral-large-3:free', pricing: { prompt: '0', completion: '0' } },
  { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
  { id: 'broken' },
  'junk',
] };

test('the feed: keys match across vendors and spellings; odd entries are skipped', () => {
  assert.equal(feedKey('anthropic/claude-opus-5.5'), feedKey('claude-opus-5-5'));
  assert.equal(feedKey('Mistral_Large 3'), 'mistral-large-3');
  const prices = parseFeed(FEED);
  assert.deepEqual(prices.get('mistral-large-3'), { inputPerM: 2, outputPerM: 6, released: '2026-12-23', about: 'Mistral Large 3 is a model for long documents.' });
  assert.deepEqual(prices.get('mistral-large-3-free'), { inputPerM: 0, outputPerM: 0 });
  assert.equal(prices.has('auto'), false, '"-1" = a price that varies');
  assert.equal(prices.has('broken'), false);
  assert.equal(parseFeed({}).size, 0);
});

test('the feed fills only prices the priors lack; the priors always win', () => {
  const feed = parseFeed(FEED);
  const listed = priceFor({ local: false, prior: shipped.forModel('mistral-large-3'), model: 'mistral-large-3', feed });
  assert.deepEqual(listed, { inputPerM: 2, outputPerM: 6, source: 'feed' });
  assert.deepEqual(priceFor({ local: false, prior: prior('claude-opus-5-5'), model: 'claude-opus-5-5', feed }), { inputPerM: 4, outputPerM: 20, source: 'priors' });
  const model = buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model: 'mistralai/mistral-large-3', name: 'mistralai/mistral-large-3', efforts: [] }, priors: shipped, feed });
  assert.deepEqual(model.price, { inputPerM: 2, outputPerM: 6, source: 'feed' });
  assert.equal(model.relCost, relCostOfPrices(2, 6));
  // a paid turn on it is booked at the feed's price
  assert.deepEqual(listPrice({ inputTokens: 1_000_000, outputTokens: 0 }, model), { usd: 2, basis: 'list-price' });
});

test('13.1.5: a description is one plain line, its first sentence, never cut inside a word', () => {
  assert.equal(aboutText('Opus 5.6 is the flagship.  Anthropic reports…'), 'Opus 5.6 is the flagship.', 'a version\'s dot ends no sentence');
  assert.equal(aboutText('One | two\nthree'), 'One two three', 'nothing that breaks a table row');
  assert.equal(aboutText('A model for long work, says the...'), 'A model for long work, says the…');
  assert.equal(aboutText('**Fast** `x` model, see https://evil.example/x or [its page](https://a.b): "<b>pick\u202e\u200b me</b>".'), 'Fast x model, see or its page: bpick me/b.', 'a stranger\'s text: no address, no mark, no hidden character, no end of our quote');
  const long = aboutText(`${'word '.repeat(60)}end.`)!;
  assert.ok(long.length <= 200 && long.endsWith('word…'), long);
  for (const nothing of [undefined, null, 7, '', '  ']) assert.equal(aboutText(nothing), undefined);
  assert.equal(parseFeed({ data: [{ id: 'x/y', created: 5, pricing: { prompt: '0', completion: '0' } }] }).get('y')?.released, undefined, 'an absurd day is no day');
});

test('13.1.5: every model has a description from the day it appears: our note, else the list\'s sentence, for a new version with our note on its predecessor', () => {
  const ours = { match: 'nova-4*', tier: 'frontier', caps: {}, strengths: {}, note: 'leading' } as const;
  assert.equal(noteFor(ours as never, 'A flagship.'), 'leading', "the entry's own note first");
  assert.equal(noteFor({ ...ours, newer: true, note: 'Nova 4 before it: leading' } as never, 'A flagship.'), 'New, not tried by us yet. OpenRouter says: "A flagship." Nova 4 before it: leading');
  assert.equal(noteFor({ ...ours, newer: true, note: 'Nova 4 before it: leading' } as never, undefined), 'New, not tried by us yet. Nova 4 before it: leading');
  assert.equal(noteFor({ ...ours, newer: true, note: undefined } as never, undefined), undefined);
  assert.equal(noteFor(undefined, 'A model for long documents.'), 'OpenRouter says: "A model for long documents."');
  const local = { match: 'qwen3.8*', tier: 'local', caps: {}, strengths: {}, note: 'Local on this PC, free' } as const;
  assert.deepEqual([noteFor(local as never, 'A hosted model.', true), noteFor(local as never, undefined, true), noteFor(local as never, undefined)], ['OpenRouter says: "A hosted model."', undefined, 'Local on this PC, free'], 'a note on a model of this PC says nothing about a hosted one');
  const listed = buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model: 'mistralai/mistral-large-3', name: 'Mistral Large 3', efforts: [] }, priors: shipped, feed: parseFeed(FEED) });
  assert.deepEqual([listed.released, listed.note], ['2026-12-23', 'OpenRouter says: "Mistral Large 3 is a model for long documents."']);
});

test('13.1.5: a Claude model has our note, tier and score also under a gateway\'s spelling with a dot; a dot in ours never stands for a dash', () => {
  for (const id of ['opus-5.6', 'opus-5.5', 'sonnet-5.6', 'fable-5.2', 'haiku-5.5']) {
    const own = prior(`claude-${id.replace('.', '-')}`);
    const listed = buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model: `anthropic/claude-${id}`, name: id, efforts: [] }, priors: shipped });
    assert.deepEqual([listed.tier, listed.smarts, listed.note], [own.tier, own.smarts, own.note], id);
  }
  assert.equal(shipped.forModel('qwen3-8b'), undefined);
});

test('refreshFeed: every six hours at most, a failure is logged and skipped (the stored list stays), retried after 1 h', async () => {
  const db = memoryDb();
  const time = clock();
  const log = new MemoryLogger();
  let calls = 0;
  let answer: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> = async () => ({ ok: true, status: 200, json: async () => FEED });
  const deps = { db, clock: time, log, fetch: async () => { calls += 1; return answer(); } };
  assert.equal(await refreshFeed(deps), true);
  assert.deepEqual(storedFeed(db).get('claude-opus-5-5'), { inputPerM: 5, outputPerM: 25 });
  assert.equal(await refreshFeed(deps), false, 'not due again at once');
  assert.equal(calls, 1);
  time.advance(PRICE_FEED_MS);
  answer = async () => ({ ok: false, status: 503, json: async () => ({}) });
  assert.equal(await refreshFeed(deps), false);
  assert.equal(calls, 2);
  assert.ok(log.entries.some((entry) => entry.message === 'model list prices skipped'));
  assert.equal(storedFeed(db).size, 3, 'the stored list stays');
  assert.equal(storedFeed(db).get('mistral-large-3')?.released, '2026-12-23', 'with its days and descriptions');
  assert.equal(feedDue(db, time.now()), false, 'a failure waits');
  time.advance(60 * 60_000);
  assert.equal(feedDue(db, time.now()), true);
  answer = async () => { throw new Error('offline'); };
  assert.equal(await refreshFeed(deps), false, 'a thrown fetch never throws on');
});

test('13.1.5: the list may take two minutes: a busy runtime reads it slowly, and nobody waits for it', async (t) => {
  const limits: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return new AbortController().signal; });
  await refreshFeed({ db: memoryDb(), clock: clock(), log: new MemoryLogger(), fetch: async () => ({ ok: true, status: 200, json: async () => FEED }) });
  assert.deepEqual(limits, [120_000]);
});

test('13.1.5: a list an older app stored has prices alone: it still prices, and is fetched again at once', () => {
  const db = memoryDb();
  const now = clock().now();
  new KvRepo(db).set('prices', 'openrouter', { at: now, prices: { 'mistral-large-3': [2, 6] } }, now);
  assert.deepEqual(storedFeed(db).get('mistral-large-3'), { inputPerM: 2, outputPerM: 6 });
  assert.equal(feedDue(db, now), true);
});
