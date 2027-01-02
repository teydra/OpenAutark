// B-078 (D16): the model facts – real list prices and smarts in the shipped priors (Fable 5.1 and GPT-6 Astra never above
// Opus 5.5 and GPT-6.1 Sol), relCost derived from the prices, and the keyless OpenRouter list (runtime/models/price-feed.ts)
// that prices only models the priors leave unpriced and gives every model its release day and, until we wrote a note, a description.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Priors, relCostOfPrices } from '../../../src/runtime/models/priors.ts';
import { buildModel, priceFor } from '../../../src/runtime/models/catalog-merge.ts';
import { feedDue, feedKey, parseFeed, PRICE_FEED_MS, refreshFeed, storedFeed } from '../../../src/runtime/models/price-feed.ts';
import { listPrice } from '../../../src/runtime/models/pricing.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb } from '../store/helpers.ts';

const shipped = Priors.load(path.resolve(import.meta.dirname, '../../../resources/model-priors.json'));
const prior = (model: string) => shipped.forModel(model)!;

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
