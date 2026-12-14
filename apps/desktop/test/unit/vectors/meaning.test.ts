// Meaning inside the one word search (vectors/meaning.ts, store.ts): words and meaning fused (score / best, meaning weighted MEANING_WEIGHT), a text the words missed
// comes by its meaning, a word hit without a vector yet counts the average; without a model the words stand alone with one line;
// the one queue embeds what a search could return and pauses after a failing model; another model's vectors do not count; a
// note deleted while the app was closed loses its stored text at the first ranking.
// Owns: these assertions only. Never: real models or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { unit, type Embedder } from '../../../src/runtime/vectors/embedders.ts';
import { fuse, meaningDoc, meaningText, KEEP_WITHIN, KEEP_WORDS, MEANING_WEIGHT, NO_MODEL, FUSE_TOP } from '../../../src/runtime/vectors/meaning.ts';
import { vectorSystem } from '../../../src/runtime/vectors/create.ts';
import { CHUNK_CHARS } from '../../../src/runtime/vectors/chunk.ts';
import { VectorStore } from '../../../src/runtime/vectors/store.ts';

/** One dimension per meaning: "invoice" and "Rechnung" mean the same, so do "soup" and "Suppe". */
const MEANINGS = [['invoice', 'rechnung'], ['server'], ['soup', 'suppe']];

class FakeEmbedder implements Embedder {
  id = 'fake:1';
  batch = 4;
  remote = false;
  documents: string[] = [];
  queries: string[] = [];
  fail?: string;
  /** Only documents fail; queries are answered. */
  documentsOnly = false;
  hang = false;
  /** Runs while a document is embedded (a test's clock moves by it). */
  tick?: () => void;
  async embed(texts: string[], purpose: 'query' | 'document'): Promise<Float32Array[]> {
    (purpose === 'query' ? this.queries : this.documents).push(...texts);
    if (purpose === 'document') this.tick?.();
    if (this.hang) return new Promise(() => undefined);
    if (this.fail && (purpose === 'document' || !this.documentsOnly)) throw new Error(this.fail);
    return texts.map((text) => unit([...MEANINGS.map((words) => (words.some((word) => text.toLowerCase().includes(word)) ? 1 : 0)), 0.05]));
  }
}

function setup(t: { after(fn: () => void): void }, options: Partial<Pick<Parameters<typeof vectorSystem>[0], 'redact' | 'queryWaitMs' | 'gone' | 'pace' | 'paused' | 'holdMs' | 'sleep' | 'relieve'>> = {}) {
  const db = new Db(':memory:');
  migrate(db);
  const embedder = new FakeEmbedder();
  let current: Embedder | undefined = embedder;
  let time = 1_000_000;
  const system = vectorSystem({ db, embedder: () => current, now: () => time, ...options });
  t.after(() => { system.stop?.(); db.raw.close(); });
  return { db, embedder, system, use: (next: Embedder | undefined) => { current = next; }, advance: (ms: number) => { time += ms; } };
}

const NOTES = {
  'memory/a.md': 'Invoices go out on the 3rd',
  'memory/b.md': 'Rechnung: Versand am Monatsende',
  'memory/c.md': 'Soup recipe for Friday',
};
const docs = () => Object.entries(NOTES).map(([key, text]) => meaningDoc(key, key, text));

test('fuse: a paraphrase gains, an exact word hit keeps its lead, a hit without a vector counts the average, relative to the best', () => {
  // the words find x by chance and the paraphrase p barely; the meaning puts p first
  const paraphrase = fuse([{ key: 'x', score: 1 }, { key: 'p', score: 0.2 }], new Map([['x', 0.2], ['p', 0.9], ['o', 0.3]]), 10);
  assert.deepEqual(paraphrase.map((hit) => hit.key), ['p', 'x', 'o']);
  assert.deepEqual(paraphrase.map((hit) => hit.byMeaning === true), [false, false, true]);
  // an exact name: n is the word hit; the vectors put m first and n second – n stays first, and m still comes second
  const exact = fuse([{ key: 'n', score: 1 }, { key: 'm', score: 0.3 }], new Map([['m', 0.8], ['n', 0.7], ['o', 0.2]]), 10);
  assert.deepEqual(exact.map((hit) => hit.key), ['n', 'm', 'o']);
  assert.equal(exact[0].score, 1);
  // c has no vector yet: it counts the average meaning of a and b, so it is not pushed below a text that has one
  const words = [{ key: 'a', score: 1 }, { key: 'b', score: 0.8 }, { key: 'c', score: 0.6 }];
  const hits = fuse(words, new Map([['a', 0.4], ['b', 0.9], ['d', 0.2]]), 10);
  assert.deepEqual(hits.map((hit) => hit.key), ['b', 'c', 'a', 'd']);
  assert.equal(hits[0].score, 1);
  assert.equal(hits[1].score, Number(((0.3 * 0.6 + 0.7 * ((0.4 / 0.9 + 1) / 2)) / (0.3 * 0.8 + 0.7)).toFixed(3)), 'c counts the average meaning of a and b, each as its share of the best cosine');
  assert.deepEqual(fuse(words, new Map(), 2).map((hit) => hit.key), ['a', 'b'], 'no vectors: the words as they are');
  assert.deepEqual(fuse(words, new Map([['c', 1], ['a', 0.5]]), 3, 0).map((hit) => hit.key), ['a', 'b', 'c'], 'weight 0: the words alone');
  assert.deepEqual(fuse(words, new Map([['c', 1], ['a', 0.5]]), 3, 1).map((hit) => hit.key), ['c', 'b', 'a'], 'weight 1: the meaning alone; b has no vector and counts the average of the others');
});

/** Cosines of 60 unrelated notes at 0.45 … 0.391 – more than any limit returns. */
const noise = (): Map<string, number> => new Map(Array.from({ length: 60 }, (_, index) => [`other${String(index).padStart(2, '0')}`, 0.45 - index * 0.001] as [string, number]));
const keys = (hits: ReadonlyArray<{ key: string }>): string[] => hits.map((hit) => hit.key);

/** Every note the words rank in their top 5 is within the first 8 results – the rule (Stanislaus 11.12.2026; Konrad 18:30). */
const keepsWords = (words: ReadonlyArray<{ key: string }>, hits: ReadonlyArray<{ key: string }>, label: string) => {
  const top8 = keys(hits).slice(0, 8);
  for (const word of words.slice(0, 5)) assert.ok(top8.includes(word.key), `${label}: ${word.key} must stay in the top 8, got ${keys(hits).join(', ')}`);
};

test('fuse, the clamp: every note the words rank in their top 5 stays in the returned top 8 – Vera\'s three counter-examples (PR #678 review)', () => {
  // A: one exact word hit with a cosine (0.38) below the best 50 of the meaning side (0.39–0.45): it never leaves the top 8, whatever the weight
  const exact = new Map(noise()).set('exact', 0.38);
  for (const weight of [0.5, 0.7, 0.85, 1]) {
    const a = fuse([{ key: 'exact', score: 1 }], exact, 8, { weight });
    keepsWords([{ key: 'exact' }], a, `A, weight ${weight}`);
    assert.equal(a.length, 8);
  }
  // B: word scores 1.00 and 0.99 are two equal hits, not 1 and 0; the meaning-only notes at 0.53–0.55 may pass them, but both stay in the top 8
  const bWords = [{ key: 'w1', score: 1 }, { key: 'w2', score: 0.99 }];
  const b = fuse(bWords, new Map([['w1', 0.30], ['w2', 0.52], ['m1', 0.55], ['m2', 0.54], ['m3', 0.53], ['low', 0.10]]), 5, { weight: 0.7 });
  keepsWords(bWords, b, 'B');
  assert.equal(fuse(bWords, new Map([['w1', 0.5], ['w2', 0.5]]), 2).length, 2);
  assert.deepEqual(keys(fuse(bWords, new Map([['w1', 0.5], ['w2', 0.5]]), 2)), ['w1', 'w2'], 'two word hits at 1.00 and 0.99 and the same cosine keep their order');
  // C: words 1 / 0.5 / 0.4, cosines .40/.41/.60; meaning-only .62/.61 – with the places for only 3, the three word hits fill them
  const cWords = [{ key: 'w1', score: 1 }, { key: 'w2', score: 0.5 }, { key: 'w3', score: 0.4 }];
  const c = fuse(cWords, new Map([['w1', 0.40], ['w2', 0.41], ['w3', 0.60], ['m1', 0.62], ['m2', 0.61], ['floor', 0.20]]), 3, { weight: 0.7 });
  assert.deepEqual(keys(c).sort(), ['w1', 'w2', 'w3'], 'limit 3: the words\' three hits keep all three places');
  const c8 = fuse(cWords, new Map([['w1', 0.40], ['w2', 0.41], ['w3', 0.60], ['m1', 0.62], ['m2', 0.61], ['floor', 0.20]]), 8, { weight: 0.7 });
  keepsWords(cWords, c8, 'C');
  // an exact word hit may become #2 or #3 – and no longer a pinned #1: a lone word hit against a perfect cosine
  const lone = fuse([{ key: 'w1', score: 1 }], new Map([['w1', 0.1], ['m1', 0.9]]), 2);
  assert.deepEqual(keys(lone), ['m1', 'w1'], 'a strong meaning hit may take first place; the word hit is second, not lost');
});

test('fuse, the clamp: a words\' #5 note that the meaning would push to place 19 lands within the top 8', () => {
  const words = [{ key: 'w1', score: 1 }, { key: 'w2', score: 0.9 }, { key: 'w3', score: 0.8 }, { key: 'w4', score: 0.7 }, { key: 'w5', score: 0.6 }];
  const meaning = new Map<string, number>(words.map((word) => [word.key, 0.1] as [string, number]));
  for (let index = 0; index < 20; index++) meaning.set(`m${String(index).padStart(2, '0')}`, 0.9 - index * 0.005);
  const wide = fuse(words, meaning, 30, { weight: 0.7 });
  // with the whole list shown (limit 30), w5 stays where the clamp puts it: the last place of the top 8
  assert.equal(keys(wide).indexOf('w5'), 7, `w5 at 7 in ${keys(wide).join(', ')}`);
  const top8 = fuse(words, meaning, 8, { weight: 0.7 });
  keepsWords(words, top8, '5→19');
  assert.deepEqual(keys(top8).filter((key) => key.startsWith('w')), ['w1', 'w2', 'w3', 'w4', 'w5'], 'the words\' own order among those kept');
  assert.equal(top8.length, 8);
  // the scores never rise down the list
  for (let index = 1; index < top8.length; index++) assert.ok(top8[index].score <= top8[index - 1].score, `score ${index}`);
  // fewer results than 8: nothing to move
  assert.deepEqual(keys(fuse(words.slice(0, 2), new Map([['w1', 0.1], ['w2', 0.1], ['m1', 0.9]]), 8)).sort(), ['m1', 'w1', 'w2']);
});

test('fuse: a known vector at rank 51 contributes zero, including to the average for pending vectors', () => {
  const meaning = new Map([['best', 1], ['cutoff', 0.6], ['outside', 0.59]]);
  for (let i = 0; i < 48; i++) meaning.set(`other${i}`, 0.8);
  const words = [{ key: 'best', score: 1 }, { key: 'pending', score: 0.6 }, { key: 'outside', score: 0.5 }];
  const hits = fuse(words, meaning, 8);
  assert.deepEqual(hits.slice(-2), [{ key: 'pending', score: 0.53 }, { key: 'outside', score: 0.15 }]);
  assert.deepEqual(fuse(words, meaning, 8, 1).slice(-2), [{ key: 'pending', score: 0.5 }, { key: 'outside', score: 0 }]);
});

test('fuse: shipped keys and scores for ties, missing vectors and hits displaced by the clamp', () => {
  const words = ['z', 'a', 'c', 'b', 'e', 'd'].map((key, i) => ({ key, score: [1, 1, 0.8, 0.6, 0.4, 0.2][i] }));
  const meaning = new Map([['z', 0.1], ['a', 0.1], ['b', -0.1], ['d', 0.8], ['x', 0.9], ['y', 0.9], ['v', 0.7], ['u', 0.7], ['s', 0.6]]);
  const ranked = (limit: number, options?: Parameters<typeof fuse>[3]) =>
    fuse(words, meaning, limit, options).map(({ key, score }) => [key, score]);

  // Recorded on 0084e3f2 before removing the experimental options.
  const shipped = [
    ['x', 1], ['y', 1], ['d', 0.975], ['c', 0.621], ['a', 0.54], ['z', 0.54],
    ['b', 0.257], ['e', 0.257], ['u', 0.257], ['v', 0.257],
  ];
  assert.deepEqual(ranked(10), shipped);
  assert.deepEqual(ranked(8, { weight: undefined }), shipped.slice(0, 8));
  assert.deepEqual(ranked(4, 0.5), [['a', 1], ['z', 1], ['c', 0.97], ['b', 0.54]]);
  assert.deepEqual(ranked(8, { weight: 1 }), [
    ['x', 1], ['y', 1], ['d', 0.889], ['c', 0.278], ['e', 0.278], ['z', 0.111], ['a', 0.111], ['b', 0],
  ]);
  // At runtime only undefined selects the default. Explicit null participates in arithmetic as zero.
  assert.deepEqual(ranked(6, { weight: null as unknown as number }), [
    ['a', 1], ['z', 1], ['c', 0.8], ['b', 0.6], ['e', 0.4], ['d', 0.2],
  ]);
});

test('fuse: a paraphrase may take first place with the default weight', () => {
  const words = [{ key: 'weak', score: 1 }];
  const meaning = new Map([['weak', 0.2], ['ship', 0.8], ['z', 0.1]]);
  assert.deepEqual(fuse(words, meaning, 3), [
    { key: 'ship', score: 1, byMeaning: true },
    { key: 'weak', score: 0.679 },
    { key: 'z', score: 0.125, byMeaning: true },
  ]);
  assert.equal(FUSE_TOP, 50);
  assert.equal(KEEP_WORDS, 5);
  assert.equal(KEEP_WITHIN, 8);
  assert.equal(MEANING_WEIGHT, 0.7);
});

test('what stands for a note or an entry: a short text whole, a big one by its title and description', () => {
  assert.equal(meaningText({ title: 'T', description: 'D', body: 'short' }), 'T\nD\nshort');
  assert.equal(meaningText({ title: 'T', description: 'D', body: 'x'.repeat(CHUNK_CHARS) }), 'T\nD');
  assert.equal(meaningText({ title: 'T' }), 'T');
});

test('without a model: the word hits as they are, one line saying so, and nothing stored or embedded', async (t) => {
  const w = setup(t);
  w.use(undefined);
  const ranked = await w.system.rank({ query: 'invoice', words: [{ key: 'memory/a.md', score: 1 }], docs: docs(), limit: 5 });
  assert.deepEqual(ranked.hits, [{ key: 'memory/a.md', score: 1 }]);
  assert.equal(ranked.note, NO_MODEL);
  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM vector_files')?.n, 0);
});

test('with a model: a ranking embeds the query; the texts it could return get their meaning in the queue, and a note the words missed comes by it', async (t) => {
  const w = setup(t);
  const words = [{ key: 'memory/a.md', score: 1 }];
  await w.system.rank({ query: 'invoice', words, docs: docs(), limit: 5 });
  await w.system.settled();
  assert.deepEqual([...w.embedder.documents].sort(), Object.values(NOTES).sort(), 'each text once');
  const ranked = await w.system.rank({ query: 'invoice', words, docs: docs(), limit: 5 });
  assert.deepEqual(ranked.hits.slice(0, 2).map((hit) => [hit.key, hit.byMeaning === true]), [['memory/a.md', false], ['memory/b.md', true]], 'the German note comes by its meaning, after the word hit');
  assert.equal(ranked.note, undefined);
  assert.equal(w.embedder.documents.length, 3, 'a second ranking embeds no text again');
  assert.deepEqual(w.embedder.queries, ['invoice', 'invoice']);
});

test('a changed text gets its meaning anew; another model\'s vectors do not count until the text has the new one', async (t) => {
  const w = setup(t);
  const first = docs();
  await w.system.rank({ query: 'soup', words: [], docs: first, limit: 5 });
  await w.system.settled();
  w.embedder.documents.length = 0;
  const changed = [meaningDoc('memory/c.md', 'memory/c.md', 'Server maintenance on Friday'), ...first.filter((doc) => doc.key !== 'memory/c.md')];
  await w.system.rank({ query: 'soup', words: [], docs: changed, limit: 5 });
  await w.system.settled();
  assert.deepEqual(w.embedder.documents, ['Server maintenance on Friday']);

  const next = new FakeEmbedder();
  next.id = 'fake:2';
  next.fail = 'not yet';
  next.documentsOnly = true;
  w.use(next);
  const during = await w.system.rank({ query: 'rechnung', words: [], docs: changed, limit: 5 });
  assert.deepEqual(during.hits, [], 'vectors of fake:1 are not compared with a fake:2 query');
  await w.system.settled();
  next.fail = undefined;
  next.documents.length = 0;
  w.advance(6 * 60_000);
  await w.system.rank({ query: 'rechnung', words: [], docs: changed, limit: 5 });
  await w.system.settled();
  assert.equal(next.documents.length, 3, 'every text gets the chosen model\'s vector');
  const after = await w.system.rank({ query: 'server', words: [], docs: changed, limit: 1 });
  assert.equal(after.hits[0].key, 'memory/c.md', 'by its new text and the new model');
});

test('turns waiting for memory hold the background queue (queries still run); it goes on when memory is free', async (t) => {
  const w = setup(t, { holdMs: 10 });
  let short = true;
  const held = setup(t, { holdMs: 10, paused: () => short });
  assert.equal(held.system.index(docs()), 3);
  await held.system.settled();
  assert.equal(held.embedder.documents.length, 0, 'nothing starts while turns wait for memory');
  const ranked = await held.system.rank({ query: 'invoice', words: [{ key: 'memory/a.md', score: 1 }], docs: docs(), limit: 5 });
  assert.equal(ranked.hits[0].key, 'memory/a.md');
  assert.equal(ranked.note, undefined, 'a query is answered at once');
  assert.equal(held.embedder.queries.length, 1);
  assert.equal(held.embedder.documents.length, 0);
  short = false;
  await new Promise((resolve) => setTimeout(resolve, 60)); // the held queue asks again by itself
  await held.system.settled();
  assert.equal(held.embedder.documents.length, 3, 'the queue went on');
  assert.equal(w.embedder.documents.length, 0);
});

test('the queue rests as long as its last text took (pace 1); without a pace it does not rest; a stop ends a held queue', async (t) => {
  const rests: number[] = [];
  const w = setup(t, { pace: 1, sleep: async (ms) => { rests.push(ms); } });
  w.embedder.batch = 1;
  w.embedder.tick = () => w.advance(40);
  assert.equal(w.system.index(docs()), 3);
  await w.system.settled();
  assert.deepEqual(rests, [40, 40, 40], 'one rest per text, as long as the text took');
  const half = setup(t, { pace: 0.5, sleep: async (ms) => { rests.push(ms); } });
  half.embedder.batch = 1;
  half.embedder.tick = () => half.advance(100);
  half.system.index(docs().slice(0, 1));
  await half.system.settled();
  assert.equal(rests.at(-1), 50);
  const none: number[] = [];
  const fast = setup(t, { sleep: async (ms) => { none.push(ms); } });
  fast.embedder.tick = () => fast.advance(40);
  fast.system.index(docs());
  await fast.system.settled();
  assert.deepEqual(none, [], 'no pace: no rest');
  const stopped = setup(t, { holdMs: 5, paused: () => true });
  stopped.system.index(docs());
  await stopped.system.settled();
  stopped.system.stop?.();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(stopped.embedder.documents.length, 0);
});

test('relieve ends the local model\'s worker (what the memory relief calls) and says how many ended', async (t) => {
  let ended = 0;
  const w = setup(t, { relieve: () => ++ended });
  assert.equal(w.system.relieve?.(), 1);
  assert.equal(ended, 1);
  const none = setup(t);
  assert.equal(none.system.relieve?.(), 0, 'no local model: nothing to end');
});

test('a failing model pauses the queue: the words stand, and it is not asked again before the pause ends', async (t) => {
  const w = setup(t);
  w.embedder.fail = 'server down';
  const words = [{ key: 'memory/a.md', score: 1 }];
  const ranked = await w.system.rank({ query: 'invoice', words, docs: docs(), limit: 5 });
  assert.equal(ranked.hits[0].key, 'memory/a.md');
  await w.system.settled();
  const tried = w.embedder.documents.length;
  assert.ok(tried > 0);
  await w.system.rank({ query: 'invoice', words, docs: docs(), limit: 5 });
  await w.system.settled();
  assert.equal(w.embedder.documents.length, tried, 'paused');
  w.embedder.fail = undefined;
  w.advance(6 * 60_000);
  await w.system.rank({ query: 'invoice', words, docs: docs(), limit: 5 });
  await w.system.settled();
  assert.ok(w.embedder.documents.length > tried, 'after the pause the queue goes on');
});

test('a query that waited in vain: the words stand with a note, and the next ranking does not wait again', async (t) => {
  const w = setup(t, { queryWaitMs: 20 });
  w.embedder.hang = true;
  const words = [{ key: 'memory/a.md', score: 1 }];
  const first = await w.system.rank({ query: 'invoice', words, docs: [], limit: 5 });
  assert.deepEqual(first.hits, words);
  assert.match(first.note ?? '', /still loading/);
  const asked = w.embedder.queries.length;
  await w.system.rank({ query: 'invoice', words, docs: [], limit: 5 });
  assert.equal(w.embedder.queries.length, asked, 'no second wait');
});

test('a query that leaves the PC is redacted, and so is a stored text; a forgotten key leaves the store', async (t) => {
  const w = setup(t, { redact: (text) => text.replaceAll('sk-secret', 'secret://sec_1') });
  w.embedder.remote = true;
  await w.system.rank({ query: 'invoice sk-secret', words: [], docs: [meaningDoc('memory/k.md', 'memory/k.md', 'Invoice key sk-secret')], limit: 5 });
  await w.system.settled();
  assert.deepEqual(w.embedder.queries, ['invoice secret://sec_1']);
  assert.deepEqual(w.embedder.documents, ['Invoice key secret://sec_1']);
  assert.equal(w.db.get<{ snippet: string }>('SELECT snippet FROM vector_chunks')?.snippet, 'Invoice key secret://sec_1');
  w.system.forget('memory/k.md');
  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM vector_files')?.n, 0);
});

test('a note deleted while the app was closed: its stored text goes at the first ranking (once); the others stay', async (t) => {
  const gone = new Set(['memory/old.md']);
  const asked: string[] = [];
  const w = setup(t, { gone: (key) => { asked.push(key); return gone.has(key); } });
  new VectorStore(w.db).put([{ key: 'memory/old.md', path: 'memory/old.md', version: 1, text: 'Private: the client wants to drop Anna' }]);
  await w.system.rank({ query: 'invoice', words: [{ key: 'memory/a.md', score: 1 }], docs: docs(), limit: 5 });
  await w.system.settled();
  const keys = w.db.all<{ key: string }>('SELECT key FROM vector_files ORDER BY key').map((row) => row.key);
  assert.ok(!keys.includes('memory/old.md') && keys.includes('memory/a.md'), keys.join(', '));
  assert.equal(w.db.get(`SELECT 1 AS hit FROM vector_chunks WHERE snippet LIKE '%Anna%'`), undefined, 'its words are gone');
  const before = asked.length;
  await w.system.rank({ query: 'soup', words: [], docs: docs(), limit: 5 });
  assert.equal(asked.length, before, 'asked once');
});

test('index queues the meaning of texts without a ranking; a model change queues every text again; no embedder queues nothing', async (t) => {
  const w = setup(t);
  assert.equal(w.system.index(docs()), 3);
  await w.system.settled();
  assert.equal(w.embedder.documents.length, 3);
  assert.equal(w.system.index(docs()), 0, 'nothing waits twice');
  const next = new FakeEmbedder();
  next.id = 'fake:2';
  w.use(next);
  assert.equal(w.system.index(docs()), 3, 'the new model has no vector of any text');
  await w.system.settled();
  assert.equal(next.documents.length, 3);
  w.use(undefined);
  assert.equal(w.system.index([meaningDoc('memory/z.md', 'memory/z.md', 'Another note')]), 0, 'its files are not here yet: the words stand alone, nothing is stored');
  assert.equal(w.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM vector_files WHERE key = 'memory/z.md'")?.n, 0);
});
