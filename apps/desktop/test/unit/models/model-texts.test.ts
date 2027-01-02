// What each model is good for (24.12.2026, Stanislaus: nobody writes these texts, the system does): the rules of
// scripts/model-priors/about.mts, their way through the feed (generate.mts) and into the catalog the agents read
// (priors.ts, catalog-merge.ts). Recorded answers, invented places and prices (table-fixture/README.md). No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/runtime/models/catalog-merge.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { parseFeed } from '../../../src/runtime/models/price-feed.ts';
import { aboutTexts } from '../../../../../scripts/model-priors/about.mts';
import { buildFeed } from '../../../../../scripts/model-priors/generate.mts';
import { lineOf, type First, type Listed } from '../../../../../scripts/model-priors/sources.mts';
import type { Row } from '../../../../../scripts/model-priors/table.mts';
const keyFor = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const listedModel = (name: string, input: number, more: Partial<Listed> = {}): Listed => ({ name, released: '2026-11-01', price: { input, output: input * 5 }, max: true, places: [], ...more });
const rated = (name: string, overall: number, more: Partial<Row> = {}): Row => ({ key: keyFor(name), name, overall, sources: ['epoch', 'arena'], taskCosts: [], solved: [], ...more }) as Row;
const texts = (rows: Row[], listed: Listed[], firsts: First[] = []) => aboutTexts({ rows, listed, firsts, keyFor });
/** Boards of forty models each, on which a model takes these places. */
const on = (places: Record<string, number>) => Object.entries(places).map(([category, rank]) => ({ category, rank, of: 40 }));

test('a new version has its text from the day the public list names it, and takes the older one\'s place only once tests have rated it', () => {
  const written = texts([rated('Nova 6.2', 55), rated('Nova 6.1', 50), rated('Vela 5', 60)], [
    listedModel('Nova 6.3', 8, { released: '2026-12-20', places: on({ gamedev: 1 }) }),
    listedModel('Nova 6.2', 8), listedModel('Nova 6.1', 4, { released: '2026-10-01' }), listedModel('Vela 5', 8), listedModel('Unheard 1', 8),
  ]);
  assert.equal(written.nova63, 'no test of the table has rated it yet; Nova 6.2 before it: for leading, hard decisions, final judgement; strong at (blind votes): 1st in games');
  assert.equal(written.nova62, 'for leading, hard decisions, final judgement; newer: Nova 6.3, not tested yet');
  assert.equal(written.nova61, 'older version: take Nova 6.2, newer and better, at a higher list price');
  assert.equal(written.unheard1, undefined, 'nothing is known of it: the list\'s own sentence serves (catalog-merge.ts)');

  const list = [listedModel('Nova 6.3', 8, { released: '2026-12-20' }), listedModel('Nova 6.2', 8)];
  const once = texts([rated('Nova 6.3', 60, { sources: ['epoch'] }), rated('Nova 6.2', 55)], list);
  assert.equal(once.nova62, 'for leading, hard decisions, final judgement; newer: Nova 6.3, rated by one test only');
  assert.equal(once.nova63, 'for leading, hard decisions, final judgement (rated by one test only)');
  const twice = texts([rated('Nova 6.3', 60), rated('Nova 6.2', 55)], list);
  assert.equal(twice.nova62, 'older version: take Nova 6.3, newer and better, at the same list price');
  const both = texts([rated('Nova 6.3', 60, { sources: ['epoch'] }), rated('Nova 6.2', 55, { sources: ['epoch'] })], list);
  assert.equal(both.nova62, 'older version: take Nova 6.3, newer and better (rated by one test only), at the same list price', 'as many tests as the old one has, and the text says how few');
  assert.deepEqual(lineOf('Nova 6.2 2026-12-20'), lineOf('Nova 6.2'), 'the full date of a snapshot is no version');
});

test("without the public list there is no text at all: the feed's check then keeps the last good file", () => {
  assert.deepEqual(texts([rated('Nova 6.3', 60)], []), {});
});

test('the feed carries the texts, for the apps from before them on every entry of ours; an app shows them before any other note', () => {
  // a feed from before 27.12.2026 still says what the maker's API takes: the app leaves that out, its route can differ (models/hears.ts)
  const old = 'for leading; multimodal (pictures, files, sound); Nova 6.2 before it: for simple parts; text only; strong at (blind votes): 1st in games';
  const clean = 'for leading; Nova 6.2 before it: for simple parts; strong at (blind votes): 1st in games';
  const judgment = { version: '2026-12-24', categories: {}, models: [
    { match: 'nova-6.3*', name: 'Nova 6.3', strengths: {} }, { match: 'vela-5*', name: 'Vela 5', strengths: {} },
    { match: 'some-embed*', name: 'Embed', strengths: {}, note: 'Embeddings for word search only: no chat.' },
  ] };
  const table = { rows: [], notes: { nova63: old, 'broken key': 'x', newcomer2: 'for simple parts, text only models beside it', empty1: '', bare1: 'text only' } };
  const { feed } = buildFeed({ judgment, table });
  assert.deepEqual(feed.notes, { bare1: 'text only', newcomer2: 'for simple parts, text only models beside it', nova63: old });
  assert.deepEqual(feed.models.map(({ note }) => note), [old, '', 'Embeddings for word search only: no chat.']);

  const app = Priors.parse({ version: 'old', categories: {}, models: [
    { match: 'nova-6.3*', strengths: {}, note: 'weak at animation, written by hand' }, { match: 'vela-5*', strengths: {}, note: 'written by hand' },
  ] });
  app.adopt(Priors.parse(JSON.parse(JSON.stringify(feed))));
  const list = parseFeed({ data: [{ id: 'x/vela-5', description: 'A model for long documents.', pricing: { prompt: '0.000002', completion: '0.000006' } }] });
  const noteFor = (model: string) => buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model, name: model, efforts: [] }, priors: app, feed: list }).note;
  assert.equal(noteFor('x/nova-6.3'), clean);
  assert.equal(noteFor('x/bare-1'), undefined, 'nothing else stood in it');
  assert.equal(noteFor('x/newcomer-2'), 'for simple parts, text only models beside it', 'a model without an entry of ours; only the whole part goes, never words inside a sentence');
  assert.equal(noteFor('x/vela-5'), 'OpenRouter says: "A model for long documents."', "an app's old hand-written text is gone");
  const local = buildModel({ provider: 'ollama', engine: 'compatible', listed: { model: 'nova-6.3:8b', name: 'nova-6.3:8b', efforts: [] }, priors: app });
  assert.ok(app.wrote(clean) && ![old, clean].includes(local.note ?? ''), 'measured on the hosted model, not on the small copy on this PC');
});
