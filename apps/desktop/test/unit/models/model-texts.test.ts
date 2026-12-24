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
import { buildFeed, readJudgment, SHIPPED } from '../../../../../scripts/model-priors/generate.mts';
import { keyOf, lineOf, LISTED, readListed, type First, type Listed } from '../../../../../scripts/model-priors/sources.mts';
import type { Row } from '../../../../../scripts/model-priors/table.mts';

const FIXTURE = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table-fixture/openrouter-models.json');
const keyFor = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const listedModel = (name: string, input: number, more: Partial<Listed> = {}): Listed => ({ name, released: '2026-11-01', price: { input, output: input * 5 }, max: true, inputs: [], places: [], ...more });
const rated = (name: string, overall: number, more: Partial<Row> = {}): Row => ({ key: keyFor(name), name, overall, sources: ['epoch', 'arena'], taskCosts: [], solved: [], ...more }) as Row;
const texts = (rows: Row[], listed: Listed[], firsts: First[] = []) => aboutTexts({ rows, listed, firsts, keyFor });
/** The same with the table's real keys: a snapshot's date stands behind the base ("novaflash 1214"). */
const keyedTexts = (rows: Array<[string, number]>, listed: Listed[]) => aboutTexts({ rows: rows.map(([name, overall]) => rated(name, overall, { key: keyOf(name) })), listed, firsts: [], keyFor: keyOf });
/** Boards of forty models each, on which a model takes these places. */
const on = (places: Record<string, number>) => Object.entries(places).map(([category, rank]) => ({ category, rank, of: 40 }));

test('the system sees by itself what a model is good at: its role, what it takes in, its first places and its weak side', () => {
  const written = texts([rated('Nova 6.3', 60), rated('Vela 5', 48), rated('Pico 1', 20)], [
    listedModel('Nova 6.3', 8, { inputs: ['pictures', 'files', 'sound'], places: on({ codetovideo: 1, gamedev: 1, pdf: 2, spreadsheet: 31 }) }),
    listedModel('Vela 5', 8, { inputs: ['pictures'] }), listedModel('Pico 1', 8),
  ]);
  assert.equal(written.nova63, 'for leading, hard decisions, final judgement; multimodal (pictures, files, sound); strong at (blind votes): 1st in animation by code, games, 2nd in PDF documents; weaker at spreadsheets (31st of 40+)');
  assert.equal(written.vela5, 'for most parts of a job, not final judgement; multimodal (pictures)');
  assert.equal(written.pico1, 'weak overall: only bulk work and tiny pieces with an example; text only');
  const later = texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { places: on({ codetovideo: 12, gamedev: 1 }) })]);
  assert.doesNotMatch(later.nova63, /animation/, 'the votes changed, and so did the text');
});

test('an area nobody has put into words yet still counts, under its own name; a small board says nothing', () => {
  const written = texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { places: [{ category: 'hologram-design', rank: 1, of: 40 }, { category: 'website', rank: 1, of: 9 }, { category: 'constructor', rank: 2, of: 40 }] })]);
  assert.match(written.nova63, /strong at \(blind votes\): 1st in hologram design, 2nd in constructor$/);
});

test('the price: an equal model for much less is named, and what is very cheap for how good it is', () => {
  const written = texts([rated('Deep 5', 58), rated('Best 5', 60), rated('Most 5', 50), rated('Tiny 5', 10)], [
    listedModel('Deep 5', 10), listedModel('Best 5', 5), listedModel('Most 5', 1), listedModel('Tiny 5', 0.1),
  ]);
  assert.match(written.deep5, /; Best 5 is as good or better overall at 50% of its list price$/);
  assert.match(written.most5, /; very cheap for how good it is$/);
  assert.doesNotMatch(written.best5, /list price|cheap/);
  assert.doesNotMatch(written.tiny5, /cheap/, 'a weak model is no bargain at any price');
  assert.match(texts([rated('Odd 5', 50)], [listedModel('Other 5', 1)]).odd5, /; list price not known$/);
});

test('the price never speaks against what a task cost in the same table', () => {
  const at = (overall: number, dollars: number, effort = 'high') => ({ overall, effort, taskCosts: [{ test: 'arena', dollars, effort }] }) as unknown as Partial<Row> & { overall: number };
  const row = (name: string, more: ReturnType<typeof at>) => rated(name, more.overall, more);
  const list = [listedModel('Deep 5', 10), listedModel('Best 5', 5), listedModel('Most 5', 1)];
  const written = texts([row('Deep 5', at(58, 2)), row('Best 5', at(60, 3)), row('Most 5', at(50, 5))], list);
  assert.doesNotMatch(written.deep5, /Best 5/, 'half the list price, but its tasks cost more');
  assert.match(written.most5, /; low list price, but a task at high cost 2\.5× as much as with Deep 5 \(Arena\)$/);
  assert.match(texts([row('Deep 5', at(58, 3)), row('Best 5', at(60, 2)), row('Most 5', at(50, 1))], list).most5, /; very cheap for how good it is$/, 'both prices agree');
  const efforts = texts([row('Deep 5', at(58, 2)), row('Best 5', at(60, 3)), row('Most 5', at(50, 5, 'max'))], list);
  assert.match(efforts.most5, /; low list price, but a task at max cost 2\.5× as much as with Deep 5 at high \(Arena\)$/, 'two efforts: both are named');
  const unpriced = texts([row('Deep 5', at(58, 2)), row('Best 5', at(60, 3)), row('Most 5', at(50, 5))], [listedModel('Deep 5', 10, { price: undefined }), ...list.slice(1)]);
  assert.match(unpriced.most5, /; low list price, but a task at high cost 2\.5× as much as with Deep 5 \(Arena\)$/, 'a measured cost counts without a list price too');
  assert.match(unpriced.deep5, /; list price not known$/);
  const close = texts([row('Deep 5', at(58, 3, 'max')), row('Best 5', at(57, 2))], list);
  assert.match(close.deep5, /; Best 5 is about as good overall at 50% of its list price$/, 'the 4 points for a model not tested at max are an estimate, no measurement');
});

test('a new version has its text from the day the public list names it, and takes the older one\'s place only once tests have rated it', () => {
  const written = texts([rated('Nova 6.2', 55), rated('Nova 6.1', 50), rated('Vela 5', 60)], [
    listedModel('Nova 6.3', 8, { released: '2026-12-20', inputs: ['pictures'], places: on({ gamedev: 1 }) }),
    listedModel('Nova 6.2', 8), listedModel('Nova 6.1', 4, { released: '2026-10-01' }), listedModel('Vela 5', 8), listedModel('Unheard 1', 8),
  ]);
  assert.equal(written.nova63, 'no test of the table has rated it yet; multimodal (pictures); Nova 6.2 before it: for leading, hard decisions, final judgement; strong at (blind votes): 1st in games');
  assert.equal(written.nova62, 'for leading, hard decisions, final judgement; newer: Nova 6.3, not tested yet; text only');
  assert.equal(written.nova61, 'older version: take Nova 6.2, newer and better, at a higher list price');
  assert.equal(written.unheard1, undefined, 'nothing is known of it: the list\'s own sentence serves (catalog-merge.ts)');

  const list = [listedModel('Nova 6.3', 8, { released: '2026-12-20' }), listedModel('Nova 6.2', 8)];
  const once = texts([rated('Nova 6.3', 60, { sources: ['epoch'] }), rated('Nova 6.2', 55)], list);
  assert.equal(once.nova62, 'for leading, hard decisions, final judgement; newer: Nova 6.3, rated by one test only; text only');
  assert.equal(once.nova63, 'for leading, hard decisions, final judgement (rated by one test only); text only');
  const twice = texts([rated('Nova 6.3', 60), rated('Nova 6.2', 55)], list);
  assert.equal(twice.nova62, 'older version: take Nova 6.3, newer and better, at the same list price');
  const both = texts([rated('Nova 6.3', 60, { sources: ['epoch'] }), rated('Nova 6.2', 55, { sources: ['epoch'] })], list);
  assert.equal(both.nova62, 'older version: take Nova 6.3, newer and better (rated by one test only), at the same list price', 'as many tests as the old one has, and the text says how few');
  assert.deepEqual(lineOf('Nova 6.2 2026-12-20'), lineOf('Nova 6.2'), 'the full date of a snapshot is no version');
});

test('a newer version that is weaker takes nobody\'s place, and "better" is said of measured scores alone', () => {
  const list = [listedModel('Nova 6.1', 5, { released: '2026-06-01' }), listedModel('Nova 6.2', 5, { released: '2026-09-01' }), listedModel('Nova 6.3', 5, { released: '2026-12-01' }), listedModel('Vela 5', 10)];
  const weaker = texts([rated('Nova 6.1', 52), rated('Nova 6.2', 60), rated('Nova 6.3', 50), rated('Vela 5', 58)], list);
  assert.equal(weaker.nova61, 'older version: take Nova 6.2, newer and better, at the same list price', 'the best newer one, not the newest');
  assert.match(weaker.nova62, /^for leading, hard decisions, final judgement; newer: Nova 6\.3, rated lower so far; /);
  assert.match(weaker.vela5, /; Nova 6\.2 is as good or better overall at 50% of its list price$/, 'it is still one to compare with');
  const once = texts([rated('Nova 6.1', 52, { sources: ['epoch'] }), rated('Nova 6.2', 60, { sources: ['epoch'] }), rated('Nova 6.3', 53, { sources: ['epoch'] })], list);
  assert.match(once.nova61, /^older version: take Nova 6\.2, newer and better/);
  const near = texts([rated('Nova 6.1', 52), rated('Nova 6.2', 60), rated('Nova 6.3', 59.6)], list);
  assert.match(near.nova61, /^older version: take Nova 6\.3, newer and better/, 'less than a point apart: the newest');
  assert.match(near.nova62, /^older version: take Nova 6\.3, newer and about as good/);
  // tested at high only, it stands above the older one in the order, though its measured score is lower
  const untested = texts([rated('Nova 6.2', 62, { effort: 'max' }), rated('Nova 6.3', 60, { effort: 'high' })], list);
  assert.equal(untested.nova62, 'older version: take Nova 6.3, newer and about as good, at the same list price');
  const close = texts([rated('Nova 6.2', 60, { effort: 'high' }), rated('Nova 6.3', 62, { effort: 'max' })], list);
  assert.match(close.nova62, /; newer: Nova 6\.3, about as good; /);
  // the older one's best score was measured above its rated effort: that one is compared
  const own = rated('Nova 6.2', 32.9, { effort: 'xhigh', efforts: [{ effort: 'max', overall: 37.5 }] });
  const at = (overall: number, effort: 'high' | 'max') => texts([own, rated('Nova 6.3', overall, { effort })], list).nova62;
  assert.equal(at(34, 'high'), 'older version: take Nova 6.3, newer and about as good, at the same list price');
  assert.match(at(32, 'max'), /; newer: Nova 6\.3, rated lower so far; /);
  assert.match(texts([own, rated('Vela 5', 34, { effort: 'high' })], [listedModel('Nova 6.2', 20), listedModel('Vela 5', 10)]).nova62, /; Vela 5 is about as good overall at 50% of its list price$/);
});

test('no text sends an agent to a dated snapshot: the app would show it as the model without the date', () => {
  const list = [listedModel('Flow 4 Flash', 2, { released: '2026-10-01' }), listedModel('Flow 4.1 Flash', 2), listedModel('Flow 4.1 Flash 1214', 1, { released: '2026-12-14' }), listedModel('Vela 5', 10), listedModel('Nova 6.3', 20)];
  const written = keyedTexts([['Flow 4 Flash', 30], ['Flow 4.1 Flash', 40], ['Flow 4.1 Flash 1214', 60], ['Vela 5', 55], ['Nova 6.3', 62]], list);
  assert.deepEqual(Object.keys(written).sort(), ['flow41flash', 'flow4flash', 'nova63', 'vela5'], 'and it gets none itself');
  assert.doesNotMatch(JSON.stringify(written), /1214/, 'better and cheaper than the others, and still named nowhere');
  assert.match(written.flow4flash, /^older version: take Flow 4\.1 Flash, newer and better/);
});

test('a model the list names with a date behind it is found by its id', () => {
  const list = [listedModel('Flow 4 Pro 0423', 2, { id: 'flow-4-pro', inputs: ['pictures'] }), listedModel('Nova 6.3', 20)];
  const written = keyedTexts([['Flow 4 Pro', 50], ['Nova 6.3', 62]], list);
  assert.match(written.flow4pro, /; multimodal \(pictures\); very cheap for how good it is$/);
});

test('one new line in the public list changes no other model\'s text, least of all under another maker\'s name', () => {
  const rows = [rated('Nova 6.2', 60), rated('Vela 5', 48), rated('Pico 1', 35)];
  const list = [listedModel('Nova 6.2', 8, { maker: 'nova-lab' }), listedModel('Vela 5', 8, { maker: 'vela' }), listedModel('Pico 1', 8, { maker: 'pico' })];
  const before = texts(rows, list);
  const other = texts(rows, [...list, listedModel('Nova 6.9', 1, { maker: 'other-lab', released: '2026-12-24' })]);
  assert.deepEqual(other, before, 'the same name from another maker is no version of it');
  const own = texts(rows, [...list, listedModel('Nova 6.9', 1, { maker: 'nova-lab', released: '2026-12-24' })]);
  assert.deepEqual([own.vela5, own.pico1], [before.vela5, before.pico1], 'the best model stays the measure of the others');
  assert.match(own.nova62, /^for leading, .*; newer: Nova 6\.9, not tested yet; /);
});

test('a cost SWE-rebench has not measured is estimated from Arena\'s: by the version before, else by the middle of five models', () => {
  const cost = (test: string, dollars: number, effort = 'high') => ({ test, dollars, effort });
  const both = (name: string, factor: number) => rated(name, 40, { effort: 'high', taskCosts: [cost('arena', 1), cost('swerebench', factor)] } as unknown as Partial<Row>);
  const only = (name: string, dollars: number) => rated(name, 60, { effort: 'high', taskCosts: [cost('arena', dollars)] } as unknown as Partial<Row>);
  const others = ['A 1', 'B 1', 'C 1', 'D 1', 'E 1'].map((name, index) => both(name, 0.1 * (index + 1)));
  const list = [listedModel('Nova 6.3', 8, { released: '2026-12-20' }), listedModel('Nova 6.2', 8), ...others.map(({ name }) => listedModel(name, 8))];
  assert.match(texts([only('Nova 6.3', 2), ...others], list).nova63, /; SWE-rebench not measured: ~\$0\.6 per task at high, estimated from Arena$/, 'the middle factor, 0.3');
  assert.match(texts([only('Nova 6.3', 2), both('Nova 6.2', 0.5), ...others], list).nova63, /~\$1 per task at high/, 'the version before it is the better guide');
  assert.doesNotMatch(texts([only('Nova 6.3', 2), ...others.slice(1)], list).nova63, /~/, 'four models are too few for a figure');
  assert.doesNotMatch(texts([both('Nova 6.3', 0.5), ...others], list).nova63, /~/, 'measured: no estimate');
});

test('no text is cut in the middle: a long one names fewer areas, then whole parts go, the last ones first', () => {
  const long = (length: number) => texts([rated('Nova 6.3', 60)], [listedModel('Nova 6.3', 8, { inputs: ['pictures', 'files', 'sound'],
    places: on(Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => [letter.repeat(length), 1]))) })]);
  const written = { fewer: long(40).nova63, one: long(120).nova63, none: long(200).nova63 };
  assert.equal(written.fewer, `for leading, hard decisions, final judgement; multimodal (pictures, files, sound); strong at (blind votes): 1st in ${'a'.repeat(40)}, ${'b'.repeat(40)}, ${'c'.repeat(40)}, ${'d'.repeat(40)} and 2 more`);
  assert.equal(written.one, `for leading, hard decisions, final judgement; multimodal (pictures, files, sound); strong at (blind votes): 1st in ${'a'.repeat(120)} and 5 more`);
  assert.equal(written.none, 'for leading, hard decisions, final judgement; multimodal (pictures, files, sound)');
  for (const text of Object.values(written)) assert.equal(noteText(text), text, 'the app takes it as it is');
  assert.ok(NOTE_MAX === 300, 'the workflow checks the same length');
});

test("without the public list there is no text at all: the feed's check then keeps the last good file", () => {
  assert.deepEqual(texts([rated('Nova 6.3', 60)], []), {});
});

test("OpenRouter's list: other routes and repeats of a model are left out, its inputs are the three a text names", async () => {
  const listing = (id: string, name: string) => ({ id, name, created: 1_797_000_000, pricing: { prompt: '0.000004', completion: '0.00002' }, architecture: { input_modalities: ['text'] } });
  const fetched = JSON.parse(await LISTED.text(async () => Buffer.from(JSON.stringify({ data: [
    listing('nova-lab/nova-6.3', 'Nova Lab: Nova 6.3'), listing('nova-lab/nova-6.3:batch', 'Nova Lab: Nova 6.3 (batch)'), listing('~nova-lab/nova-latest', 'Nova Lab: Nova Latest'),
  ] })))) as { models: Array<{ id: string }> };
  assert.deepEqual(fetched.models.map(({ id }) => id), ['nova-lab/nova-6.3']);

  const list = readListed(readFileSync(FIXTURE, 'utf8'));
  assert.equal(LISTED.file, path.basename(FIXTURE));
  assert.equal(list.length, 22);
  assert.deepEqual(list.find(({ name }) => name === 'GPT-6.3 Astra')?.inputs, ['pictures', 'files', 'sound']);
  assert.deepEqual(list.find(({ name }) => name === 'GLM 5.4')?.inputs, []);
  assert.deepEqual(list.find(({ name }) => name === 'Muse Wonder')?.inputs, ['pictures', 'files', 'sound'], 'no video: Autark hands none to a model');
  assert.equal(list.find(({ name }) => name === 'GPT-6.3 Astra')?.maker, 'openai');
  const models = JSON.parse(readFileSync(FIXTURE, 'utf8')).models as Array<Record<string, unknown>>;
  const astra = models.find(({ name }) => String(name).endsWith('GPT-6.3 Astra'))!;
  const lookalike = { ...astra, name: 'OpenAI: GPT-6.3 \u0410stra' }; // its first letter is Cyrillic
  assert.equal(readListed(JSON.stringify({ models: [...models, lookalike] })).length, 22, 'a name in letters that only look alike is no name');
  const copy = { ...astra, id: 'copycat/gpt-6.3-astra', name: 'Copycat: GPT-6.3 Astra', created: Number(astra.created) + 86_400, input: '0.000001' };
  const named = readListed(JSON.stringify({ models: [copy, ...models] })).filter(({ name }) => name === 'GPT-6.3 Astra');
  assert.deepEqual(named, list.filter(({ name }) => name === 'GPT-6.3 Astra'), 'of two makers\' models with one name the one listed first counts, wherever it stands');
  const free = readListed(JSON.stringify({ models: [...models, { ...astra, id: 'openai/gpt-free', name: 'OpenAI: GPT Free', input: '0', output: '0' }] })).find(({ name }) => name === 'GPT Free');
  assert.deepEqual([free?.price, free?.inputs, free?.places.length], [undefined, ['pictures', 'files', 'sound'], list.find(({ name }) => name === 'GPT-6.3 Astra')?.places.length], 'no price, and still known for what it takes and its places');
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
  const noted = readJudgment(SHIPPED).models.filter(({ note }) => note !== undefined).map(({ match }) => match);
  assert.deepEqual(noted, ['auto-gemini*', 'nimble*', 'tev1*', 'jev*', 'text-embedding-3-small', 'text-embedding-3-large', '*embed*', 'bge-m3*', 'gemma4*', 'qwen3.8*', 'granite4*', 'gpt-oss*',
    'gemini-cli:default', 'antigravity:default', 'copilot:default'], 'about.mts writes the text of every other model: a new entry here is a local model, an embedding or a plan\'s own choice');
});
