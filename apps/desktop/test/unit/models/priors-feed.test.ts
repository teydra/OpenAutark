// 14.11. global model rating (runtime/models/priors-feed.ts): the daily copy from openautark.com is checked with the
// priors parser, kept as the last good copy, taken in place when it is not older than the priors in use (catalog, routing
// and turn pricing hold the same object), and the shipped priors stay the fallback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { noteText, Priors } from '../../../src/runtime/models/priors.ts';
import { buildModel } from '../../../src/runtime/models/catalog-merge.ts';
import { adoptCopy, feedCopy, PRIORS_FEED_MS, PRIORS_FEED_URL, priorsFeedDue, refreshPriorsFeed, useStoredCopy } from '../../../src/runtime/models/priors-feed.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb } from '../store/helpers.ts';

const SHIPPED = path.resolve(import.meta.dirname, '../../../resources/model-priors.json');

/** A copy as the generator writes it: dated, our entries, one changed judgement. */
function copy(version: string, smarts = 97): Record<string, unknown> {
  return {
    $source: 'test',
    version,
    categories: { coding: 'Software engineering' },
    models: [
      { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', smarts, priceInputPerM: 4, priceOutputPerM: 20, strengths: { coding: 0.9 } },
      { match: 'claude-fable-5-1*', name: 'Claude Fable 5.1', tier: 'frontier', smarts: 90, strengths: { coding: 0.6 } },
    ],
  };
}

const answer = (body: unknown, status = 200) => async () => ({ ok: status < 400, status, text: async () => typeof body === 'string' ? body : JSON.stringify(body) });

test('a copy counts with a dated version and at least one model; anything else is no copy', () => {
  assert.equal(feedCopy(copy('2026-11-14'))?.data.models.length, 2);
  assert.equal(feedCopy(copy('2026-11-14T03:00:00Z'))?.data.version, '2026-11-14T03:00:00Z');
  assert.equal(feedCopy({ ...copy('x'), version: 'latest' }), undefined);
  assert.equal(feedCopy({ version: '2026-11-14', models: [] }), undefined);
  assert.equal(feedCopy({ version: '2026-11-14', models: [{ nope: true }] }), undefined, 'entries without a match are dropped by the parser');
  assert.equal(feedCopy([copy('2026-11-14')]), undefined);
  assert.equal(feedCopy('2026-11-14'), undefined);
  assert.equal(feedCopy(null), undefined);
  assert.equal(PRIORS_FEED_URL, 'https://openautark.com/model-priors.json');
});

test('21.12.2026: an older copy with Artificial Analysis columns is still a copy, but none of them reaches a model – no index, no task cost, no price', () => {
  const base = copy('2026-12-15');
  const priors = Priors.parse(base);
  const model = () => buildModel({ provider: 'codex', engine: 'codex', listed: { model: 'vendor/future-7', name: 'Future 7', efforts: ['high'] }, priors });
  assert.equal(model().name, 'Future 7');
  const detail = { costByEffort: { high: 1.23 }, taskCost: 0.45, byEffort: { high: 63, medium: 52.22 }, inputPerM: 2, outputPerM: 8 };
  const legacy = feedCopy({ ...copy('2026-12-16'), aaIndex: { future7: 63 }, aaDetails: { future7: detail } });
  assert.equal(legacy?.data.models.length, 2, 'the old columns do not make it no copy');
  assert.equal(adoptCopy(priors, legacy), true);
  assert.equal(priors.data.version, '2026-12-16');
  assert.ok(!('aaIndex' in priors.data) && !('aaDetails' in priors.data), 'the parser keeps no AA data');
  const built = model() as unknown as Record<string, unknown>;
  for (const field of ['aaIndex', 'aaByEffort', 'aaCostByEffort', 'aaTaskCost']) assert.equal(built[field], undefined, field);
  assert.equal(model().price, undefined, 'an AA list price is no price of ours');
  assert.deepEqual(model().efforts, ['high']);
  // a copy without the old columns (as the generator now writes it) is as good, and adopting it keeps what it lacks
  assert.equal(adoptCopy(priors, feedCopy(copy('2026-12-21'))), true);
  assert.equal(priors.forModel('claude-opus-5-5')?.smarts, 97);
});

test('a copy is taken in place when not older than the priors in use; older or equal content changes nothing', () => {
  const priors = Priors.parse(copy('2026-11-06', 94));
  const model = () => buildModel({ provider: 'claude', engine: 'claude', listed: { model: 'claude-opus-5-5', name: 'claude-opus-5-5', efforts: [] }, priors });
  assert.equal(model().smarts, 94);
  assert.equal(adoptCopy(priors, feedCopy(copy('2026-11-01', 50))), false, 'older than the priors in use');
  assert.equal(model().smarts, 94);
  assert.equal(adoptCopy(priors, feedCopy(copy('2026-11-14'))), true);
  assert.equal(priors.data.version, '2026-11-14');
  assert.equal(model().smarts, 97, 'everyone holding the object reads the new entries');
  assert.equal(adoptCopy(priors, feedCopy(copy('2026-11-14'))), false, 'the same content again');
  assert.equal(adoptCopy(priors, undefined), false);
  const broken = Priors.empty(); // a shipped file that could not be read: any dated copy is newer
  assert.equal(adoptCopy(broken, feedCopy(copy('2026-01-01'))), true);
});

test('a new release of a family follows the adopted entries, not the old ones (the predecessor lookup starts over)', () => {
  const priors = Priors.parse(copy('2026-11-06', 94));
  assert.equal(priors.forNewer('claude-opus-5-6')?.smarts, 94);
  adoptCopy(priors, feedCopy(copy('2026-11-14', 97)));
  assert.equal(priors.forNewer('claude-opus-5-6')?.smarts, 97);
});

test('package C: a price the copy does not carry stays, a price it carries wins, and a model it drops is gone', () => {
  const priors = Priors.load(SHIPPED);
  const opus = () => priors.forModel('claude-opus-5-5')!;
  assert.deepEqual([opus().priceCachedInputPerM, opus().priceCacheWritePerM], [0.2, 8]);
  // Dated past every shipped file, which a copy may not be older than. The generator's copy lists input and output prices only; it does not carry the CLI's read and write prices yet.
  assert.equal(adoptCopy(priors, feedCopy(copy('2999-01-01'))), true);
  assert.deepEqual([opus().priceInputPerM, opus().priceOutputPerM], [4, 20]);
  assert.deepEqual([opus().priceCachedInputPerM, opus().priceCacheWritePerM], [0.2, 8], 'the shipped read and write prices survive the refresh');
  assert.equal(adoptCopy(priors, feedCopy(copy('2999-01-01'))), false, 'the same copy again changes nothing');
  const listed = { ...copy('2999-01-02'), models: [{ match: 'claude-opus-5-5*', strengths: {}, priceInputPerM: 5, priceOutputPerM: 25, priceCachedInputPerM: 0.5, priceCacheWritePerM: 10 }] };
  assert.equal(adoptCopy(priors, feedCopy(listed)), true);
  assert.deepEqual([opus().priceCachedInputPerM, opus().priceCacheWritePerM], [0.5, 10], 'what the copy lists is the price');
  assert.equal(priors.forModel('claude-sonnet-5-5'), undefined, 'the copy is the list of models');
});

test('refreshPriorsFeed: every two hours, stored and taken; a newer shipped file wins over an older copy', async () => {
  const db = memoryDb();
  const time = clock();
  const log = new MemoryLogger();
  const priors = Priors.load(SHIPPED);
  const shippedVersion = priors.data.version;
  const urls: string[] = [];
  let reply = answer(copy('2999-01-01'));
  const deps = { db, clock: time, log, priors, fetch: async (url: string) => { urls.push(url); return reply(); } };
  assert.equal(priorsFeedDue(db, time.now()), true);
  assert.equal(await refreshPriorsFeed(deps), true);
  assert.deepEqual(urls, [PRIORS_FEED_URL]);
  assert.equal(priors.data.version, '2999-01-01');
  assert.ok(log.entries.some((entry) => entry.message === 'model priors refreshed'));
  assert.equal(await refreshPriorsFeed(deps), false, 'not due again within two hours');
  assert.equal(urls.length, 1);

  // the next start: the stored copy goes into the shipped priors; an app update with newer priors keeps its own
  const restarted = Priors.load(SHIPPED);
  assert.equal(useStoredCopy(db, restarted), true);
  assert.equal(restarted.data.version, '2999-01-01');
  const updated = Priors.parse({ ...copy('3000-01-01', 99) });
  assert.equal(useStoredCopy(db, updated), false);
  assert.equal(updated.data.version, '3000-01-01');

  // a copy older than the priors in use is stored, not taken
  time.advance(PRIORS_FEED_MS);
  reply = answer(copy('2000-01-01'));
  const fresh = Priors.load(SHIPPED);
  assert.equal(await refreshPriorsFeed({ ...deps, priors: fresh }), false);
  assert.equal(fresh.data.version, shippedVersion);
});

test('refreshPriorsFeed: a 404 page, odd JSON or no network is skipped – the stored copy and the priors stay; retried after 1 h', async () => {
  const db = memoryDb();
  const time = clock();
  const log = new MemoryLogger();
  const priors = Priors.load(SHIPPED);
  let calls = 0;
  let reply = answer(copy('2999-01-01'));
  const deps = { db, clock: time, log, priors, fetch: async () => { calls += 1; return reply(); } };
  assert.equal(await refreshPriorsFeed(deps), true);
  time.advance(PRIORS_FEED_MS);
  reply = answer('<!doctype html><title>Not found</title>', 404);
  assert.equal(await refreshPriorsFeed(deps), false);
  assert.equal(calls, 2);
  assert.ok(log.entries.some((entry) => entry.message === 'model priors skipped' && entry.data?.error === 'HTTP 404'));
  assert.equal(priors.data.version, '2999-01-01', 'the priors in use stay');
  assert.equal(priorsFeedDue(db, time.now()), false, 'a failure waits');
  time.advance(60 * 60_000);
  assert.equal(priorsFeedDue(db, time.now()), true);
  reply = answer('{"version": "2026-11-14", "models": []}');
  assert.equal(await refreshPriorsFeed(deps), false);
  time.advance(60 * 60_000);
  reply = answer('not json');
  assert.equal(await refreshPriorsFeed(deps), false);
  time.advance(60 * 60_000);
  reply = async () => { throw new Error('offline'); };
  assert.equal(await refreshPriorsFeed(deps), false, 'a thrown fetch never throws on');
  time.advance(60 * 60_000);
  reply = answer('x'.repeat(2_000_001));
  assert.equal(await refreshPriorsFeed(deps), false);
  const next = Priors.load(SHIPPED);
  assert.equal(useStoredCopy(db, next), true, 'the last good copy is still stored');
  assert.equal(next.data.version, '2999-01-01');
});

test('13.1.5: the rating may take two minutes: a busy runtime reads it slowly, and nobody waits for it', async (t) => {
  const limits: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return new AbortController().signal; });
  await refreshPriorsFeed({ db: memoryDb(), clock: clock(), log: new MemoryLogger(), priors: Priors.load(SHIPPED), fetch: async () => answer(copy('2999-01-01'))() });
  assert.deepEqual(limits, [120_000]);
});

test('13.1.5: a slow download that fails after a newer one arrived leaves the newer copy stored', async () => {
  const db = memoryDb();
  const time = clock();
  const log = new MemoryLogger();
  const priors = Priors.parse(copy('2026-11-01', 90));
  let fail = (_error: Error): void => undefined;
  const slow = refreshPriorsFeed({ db, clock: time, log, priors, fetch: () => new Promise((_resolve, reject) => { fail = reject; }) });
  assert.equal(await refreshPriorsFeed({ db, clock: time, log, priors, fetch: answer(copy('2026-11-14', 97)) }), true);
  fail(new Error('The operation was aborted due to timeout'));
  assert.equal(await slow, false);
  const restarted = Priors.parse(copy('2026-11-01', 90));
  assert.equal(useStoredCopy(db, restarted), true, 'the next start still finds the newer copy');
  assert.equal(restarted.data.version, '2026-11-14');
});

test('without a stored copy the shipped priors are in use', () => {
  const priors = Priors.load(SHIPPED);
  const version = priors.data.version;
  assert.equal(useStoredCopy(memoryDb(), priors), false);
  assert.equal(priors.data.version, version);
});

test('20.12.2026: the model table\'s scores reach the model by its base; odd values are dropped, a row without an overall is none', () => {
  const priors = Priors.parse(copy('2026-12-20'));
  const model = () => buildModel({ provider: 'claude', engine: 'claude', listed: { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['high', 'max'] }, priors });
  assert.equal(model().scores, undefined, 'no table: nothing, never zero');
  const scores = {
    claudeopus55: { overall: 56.74, intelligence: 'x', effort: 'max', by: { epoch: 51.6, arena: 61.4, aa: 59, deepswe: 400 },
      taskCosts: [{ test: 'arena', effort: 'high', dollars: 2.41 }, { test: 'deepswe', dollars: -1 }, { test: 'deepswe', effort: 'max', dollars: 7.6 }, { test: 'aa', dollars: 3 }, { dollars: 1 }],
      solved: [{ test: 'swerebench', effort: 'high', dollars: 1.92 }, { test: 'nope', dollars: 1 }], votes: 1511, firsts: 'agent; webdev',
      efforts: [{ effort: 'high', overall: 52.8, intelligence: 50.4 }, { effort: 'low', overall: -2 }, { effort: 'max', overall: 50 }, 'x'], note: `low → max: ${'x'.repeat(400)}` },
    claudefable52: { overall: 0, by: {}, taskCosts: [], solved: [], firsts: 'agent' },
  };
  adoptCopy(priors, feedCopy({ ...copy('2026-12-20'), scores }));
  assert.deepEqual(model().scores, {
    overall: 56.7, effort: 'max', by: { epoch: 51.6, arena: 61.4 }, taskCosts: [{ test: 'arena', effort: 'high', dollars: 2.41 }, { test: 'deepswe', effort: 'max', dollars: 7.6 }], solved: [{ test: 'swerebench', effort: 'high', dollars: 1.92 }], votes: 1511, firsts: 'agent; webdev',
    efforts: [{ effort: 'high', overall: 52.8, intelligence: 50.4 }], note: `low → max: ${'x'.repeat(288)}…`,
  }, 'another effort at or below 0, the rated one or no entry is none; a cost of no known test is none; a note longer than one cell is cut');
  assert.equal(priors.scoresOf('claude-fable-5-2'), undefined);
});

test('21.12.2026: a row of an older copy (one "costs" list, a DeepSWE-derived figure marked) reads as Arena\'s own costs only', () => {
  const priors = Priors.parse(copy('2026-12-20'));
  const old = { claudeopus55: { overall: 56.7, by: {}, costs: [{ effort: 'high', dollars: 2.41 }, { effort: 'max', dollars: 7.6, derived: true }, { dollars: -1 }], solved: [] } };
  adoptCopy(priors, feedCopy({ ...copy('2026-12-20'), scores: old }));
  const scores = priors.scoresOf('claude-opus-5-5')!;
  assert.deepEqual(scores.taskCosts, [{ test: 'arena', effort: 'high', dollars: 2.41 }], 'the figure from another test is dropped, never shown as Arena\'s');
  assert.ok(!('costs' in scores));
});

test('a note too long for one cell ends after its last whole part (" · " step or "; " test), never inside one', () => {
  const step = (n: number) => `s${n} → t${n}: +${n} for 2× cost (one test)`;
  const steps = Array.from({ length: 12 }, (_, i) => step(i)).join(' · ');
  const cut = noteText(steps)!;
  assert.ok(steps.length > 300 && cut.length <= 300, 'the cell stays at most 300 characters');
  assert.match(cut, /\(one test\)…$/, 'the last step shown is whole');
  assert.ok(steps.startsWith(cut.slice(0, -1)) && steps.slice(cut.length - 1).startsWith(' · '), 'it ends exactly where a step ends');
  const boards = Array.from({ length: 30 }, (_, i) => `board ${i} (overall and all 3 categories)`).join('; ');
  assert.match(noteText(boards)!, /categories\)…$/, 'a firsts cell ends after a whole board');
  assert.equal(noteText('short; note'), 'short; note');
  assert.equal(noteText(' \n '), undefined);
});