// What each model is good for (24.12.2026, Stanislaus: nobody writes these texts, the system does): the rules of
// scripts/model-priors/about.mts, their way through the feed (generate.mts) and into the catalog the agents read
// (priors.ts, catalog-merge.ts). Recorded answers, invented places and prices (table-fixture/README.md). No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildModel } from '../../../src/runtime/models/catalog-merge.ts';
import { NOTE_MAX, noteText, Priors } from '../../../src/runtime/models/priors.ts';
import { parseFeed } from '../../../src/runtime/models/price-feed.ts';
import { aboutTexts } from '../../../../../scripts/model-priors/about.mts';
import { buildFeed, readJudgment } from '../../../../../scripts/model-priors/generate.mts';
import { LISTED, readListed, type First, type Listed } from '../../../../../scripts/model-priors/sources.mts';
import type { Row } from '../../../../../scripts/model-priors/table.mts';

const FIXTURE = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table-fixture/openrouter-models.json');
const keyFor = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const listedModel = (name: string, input: number, more: Partial<Listed> = {}): Listed => ({ name, released: '2026-11-01', input, output: input * 5, max: true, inputs: [], places: [], ...more });
const rated = (name: string, overall: number, more: Partial<Row> = {}): Row => ({ key: keyFor(name), name, overall, sources: ['epoch', 'arena'], taskCosts: [], solved: [], ...more }) as Row;
const texts = (rows: Row[], listed: Listed[], firsts: First[] = []) => aboutTexts({ rows, listed, firsts, keyFor });
/** Boards of forty models each, on which a model takes these places. */
const on = (places: Record<string, number>) => Object.entries(places).map(([category, rank]) => ({ category, rank, of: 40 }));

test('the system sees by itself what a model is good at: its role, what it takes in, its first places and its weak side', () => {
  const written = texts([rated('Nova 6.3', 60), rated('Vela 5', 48), rated('Pico 1', 20)], [
    listedModel('Nova 6.3', 8, { inputs: ['pictures', 'files', 'sound'], places: on({ codetovideo: 1, gamedev: 1, pdf: 2, spreadsheet: 31 }) }),
    listedModel('Vela 5', 8, { inputs: ['pictures'] }), listedModel('Pico 1', 8),
  ]);
  assert.equal(written.nova63, 'for leading, hard decisions, final judgement; multimodal (pictures, files, sound); strong at (blind votes): 1st in animation by code, games, 2nd in PDF documents; weaker at spreadsheets (31st of 40)');
  assert.equal(written.vela5, 'for most parts of a job, not final judgement; multimodal (pictures)');
  assert.equal(written.pico1, 'weak overall: only bulk work and tiny pieces with an example; text only');
  const later = texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { places: on({ codetovideo: 12, gamedev: 1 }) })]);
  assert.doesNotMatch(later.nova63, /animation/, 'the votes changed, and so did the text');
});

test('an area nobody has put into words yet still counts, under its own name; a small board says nothing', () => {
  const written = texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { places: [{ category: 'hologram-design', rank: 1, of: 40 }, { category: 'website', rank: 1, of: 9 }] })]);
  assert.match(written.nova63, /strong at \(blind votes\): 1st in hologram design$/);
});

test('the price: an equal model for much less is named, and what is very cheap for how good it is', () => {
  const written = texts([rated('Deep 5', 58), rated('Best 5', 60), rated('Most 5', 50), rated('Tiny 5', 10)], [
    listedModel('Deep 5', 10), listedModel('Best 5', 5), listedModel('Most 5', 1), listedModel('Tiny 5', 0.1),
  ]);
  assert.match(written.deep5, /; Best 5 is as good or better overall at 50% of its list price$/);
  assert.match(written.most5, /; very cheap for how good it is$/);
  assert.doesNotMatch(written.best5, /list price|cheap/);
  assert.doesNotMatch(written.tiny5, /cheap/, 'a weak model is no bargain at any price');
});

test('a new model has its text from the day the public list names it; an older version sends the reader to the newer one', () => {
  const written = texts([rated('Nova 6.2', 55), rated('Nova 6.1', 50), rated('Vela 5', 60)], [
    listedModel('Nova 6.3', 8, { released: '2026-12-20', inputs: ['pictures'], places: on({ gamedev: 1 }) }),
    listedModel('Nova 6.2', 8), listedModel('Nova 6.1', 4, { released: '2026-10-01' }), listedModel('Vela 5', 8), listedModel('Unheard 1', 8),
  ]);
  assert.equal(written.nova63, 'new, no test of the table has rated it yet; multimodal (pictures); Nova 6.2 before it: for leading, hard decisions, final judgement; strong at (blind votes): 1st in games');
  assert.equal(written.nova62, 'older version: take Nova 6.3, newer, at the same list price');
  assert.equal(written.nova61, 'older version: take Nova 6.3, newer, at a higher list price');
  assert.equal(written.unheard1, undefined, 'nothing is known of it: the list\'s own sentence serves (catalog-merge.ts)');
});

test('a cost SWE-rebench has not measured is estimated from Arena\'s: by the version before, else by the middle of five models', () => {
  const cost = (test: string, dollars: number, effort = 'high') => ({ test, dollars, effort });
  const both = (name: string, factor: number) => rated(name, 40, { effort: 'high', taskCosts: [cost('arena', 1), cost('swerebench', factor)] } as unknown as Partial<Row>);
  const only = (name: string, dollars: number) => rated(name, 60, { effort: 'high', taskCosts: [cost('arena', dollars)] } as unknown as Partial<Row>);
  const others = ['A 1', 'B 1', 'C 1', 'D 1', 'E 1'].map((name, index) => both(name, 0.1 * (index + 1)));
  const list = [listedModel('Nova 6.3', 8, { released: '2026-12-20' }), listedModel('Nova 6.2', 8), ...others.map(({ name }) => listedModel(name, 8))];
  assert.match(texts([only('Nova 6.3', 2), ...others], list).nova63, /; SWE-rebench cost not measured, roughly \$0\.6 per task at high by its Arena cost$/, 'the middle factor, 0.3');
  assert.match(texts([only('Nova 6.3', 2), both('Nova 6.2', 0.5), ...others], list).nova63, /roughly \$1 per task at high/, 'the version before it is the better guide');
  assert.doesNotMatch(texts([only('Nova 6.3', 2), ...others.slice(1)], list).nova63, /roughly/, 'four models are too few for a figure');
  assert.doesNotMatch(texts([both('Nova 6.3', 0.5), ...others], list).nova63, /roughly/, 'measured: no estimate');
});

test('no text is cut in the middle: whole parts go, the last ones first, and what a model takes in stays', () => {
  const places = on(Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => [`${letter.repeat(9)}-a-very-long-new-category-name-${letter.repeat(9)}`, 1])));
  const written = texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { inputs: ['pictures', 'files', 'sound'], places })]);
  assert.equal(written.nova63, 'for leading, hard decisions, final judgement; multimodal (pictures, files, sound)');
  for (const text of Object.values(written)) assert.equal(noteText(text), text, 'the app takes it as it is');
  assert.ok(NOTE_MAX === 300, 'the workflow checks the same length');
});

test("without the public list there is no text at all: the feed's check then keeps the last good file", () => {
  assert.deepEqual(texts([rated('Nova 6.3', 60)], []), {});
});

test("the recorded list: other routes and repeats of a model are left out, its inputs are the three a text names", () => {
  const list = readListed(readFileSync(FIXTURE, 'utf8'));
  assert.equal(LISTED.file, path.basename(FIXTURE));
  assert.equal(list.length, 22);
  assert.deepEqual(list.find(({ name }) => name === 'GPT-6.3 Astra')?.inputs, ['pictures', 'files', 'sound']);
  assert.deepEqual(list.find(({ name }) => name === 'GLM 5.4')?.inputs, []);
  assert.deepEqual(list.find(({ name }) => name === 'Muse Wonder')?.inputs, ['pictures', 'files', 'sound'], 'no video: Autark hands none to a model');
});

test('the feed carries the texts, for the apps from before them on every entry of ours; an app shows them before any other note', () => {
  const judgment = { version: '2026-12-24', categories: {}, models: [
    { match: 'nova-6.3*', name: 'Nova 6.3', strengths: {} }, { match: 'vela-5*', name: 'Vela 5', strengths: {} },
    { match: 'some-embed*', name: 'Embed', strengths: {}, note: 'Embeddings for word search only: no chat.' },
  ] };
  const table = { rows: [], notes: { nova63: 'for leading; text only', 'broken key': 'x', newcomer2: 'for simple parts', empty1: '' } };
  const { feed } = buildFeed({ judgment, table });
  assert.deepEqual(feed.notes, { newcomer2: 'for simple parts', nova63: 'for leading; text only' });
  assert.deepEqual(feed.models.map(({ note }) => note), ['for leading; text only', '', 'Embeddings for word search only: no chat.']);

  const app = Priors.parse({ version: 'old', categories: {}, models: [
    { match: 'nova-6.3*', strengths: {}, note: 'weak at animation, written by hand' }, { match: 'vela-5*', strengths: {}, note: 'written by hand' },
  ] });
  app.adopt(Priors.parse(JSON.parse(JSON.stringify(feed))));
  const list = parseFeed({ data: [{ id: 'x/vela-5', description: 'A model for long documents.', pricing: { prompt: '0.000002', completion: '0.000006' } }] });
  const noteFor = (model: string) => buildModel({ provider: 'openrouter', engine: 'compatible', listed: { model, name: model, efforts: [] }, priors: app, feed: list }).note;
  assert.equal(noteFor('x/nova-6.3'), 'for leading; text only');
  assert.equal(noteFor('x/newcomer-2'), 'for simple parts', 'a model without an entry of ours');
  assert.equal(noteFor('x/vela-5'), 'OpenRouter says: "A model for long documents."', "an app's old hand-written text is gone");
  const local = buildModel({ provider: 'ollama', engine: 'compatible', listed: { model: 'nova-6.3:8b', name: 'nova-6.3:8b', efforts: [] }, priors: app });
  assert.notEqual(local.note, 'for leading; text only', 'measured on the hosted model, not on the small copy on this PC');
});

test('no text on what a model is good at stands in our own file: an entry\'s note says only what a thing is', () => {
  const noted = readJudgment().models.filter(({ note }) => note !== undefined).map(({ match }) => String(match));
  assert.ok(noted.length > 0);
  for (const match of noted) assert.doesNotMatch(match, /^(claude|gpt-\d|gemini-[\d*]|grok|deepseek|kimi|glm|qwen\d*-max|muse)/, `${match}: about.mts writes this one`);
});
