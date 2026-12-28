// "Hey Autark, Moonwalk, …": named first or last, an order starts a job (on legacy clients it goes to Tasks);
// what only speaks of Moonwalk is not sent by itself (runtime/calls/spoken-command.ts, spoken-words.ts moonwalk).
// Owns: these assertions only. Never: a real model (the reading is a fake), an agent, a browser or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import { READING_SYSTEM, readingRules, readingSystem, type SpokenReading, type Want } from '../../../src/runtime/calls/spoken-reading.ts';
import { moonwalk } from '../../../src/runtime/calls/spoken-words.ts';

const chats = [{ id: 'c-thomas', title: 'Thomas', displayTitle: 'Thomas', unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: 'thomas', kind: 'agent' }] }] as unknown as ConversationSummary[];
const s = {
  chats: { send: () => { throw new Error('nothing is posted'); } },
  tasks: { list: () => [], todos: () => [] },
  clock: { now: () => Date.parse('2026-12-27T10:40:00Z') },
  log: { warn: (_line: string, data: { error: string }) => { throw new Error(data.error); } },
} as never;
const read = (words: string, input: Partial<SpokenInput> = {}, reading: Partial<SpokenReading> & { want?: Want } = {}) =>
  spokenCommand(s, { words, final: true, places: true, tasksDestination: true, ...input }, chats, new Set<string>(), async () => ({ want: 'task', sure: 0.9, ...reading }) as SpokenReading);
const LONG = `Moonwalk, open the page with the opening hours and ${'then look at the next line and '.repeat(6)}tell me what it says`;

test('Moonwalk said first or last is the way to do it, also as a recognizer bends it', () => {
  for (const words of ['Moonwalk, bitte geh auf die Seite mit den Preisen.', 'Ich bitte, klick da hin, Moonwalk.', 'Moonwalk, open the page with the prices.', 'Click the blue button, Moonwalk, please.',
    'Moonwork, open the prices', 'Moon walk, open the prices', 'Okay, Moon Work, öffne die Preise', 'Google the prices, Moonwalk', 'Open the prices with Moonwalk', 'Öffne die Preise mit Moonwalk.', 'Mit Moonwalk die Preise öffnen']) assert.equal(moonwalk(words), true, words);
  for (const words of ['Moonwalk', 'Moonwalk, bitte.', 'Hey, Moonwalk!', 'Write a post about Moonwalk.', 'Schreib einen Beitrag über Moonwalk', 'Tell me the price of Moonwalk', 'Google Moonwalk', 'Explain Moonwalk', 'Suche bitte nach Moonwalk', 'Erklär mir bitte Moonwalk', 'The Moonwalk page needs a new picture',
    'Open the prices', 'Fix the moon and walk home', 'Take a walk']) assert.equal(moonwalk(words), false, words);
});

test('only an immediate order from a clear wake can go straight to work', async () => {
  const direct = { moonwalk: true };
  for (const [words, text] of [
    ['Okay, Moon work, öffne die Preise!', 'öffne die Preise!'],
    ['Munwolk, öffne die Preise', 'öffne die Preise'],
    ['Mondwerk, zeig mir die Größe', 'zeig mir die Größe'],
    ['Moonwalk, open the prices.', 'open the prices.'],
    ['Open the prices with Moonwalk, please.', 'Open the prices'],
    ['Klick das, Moon walk', 'Klick das'],
  ] as const) {
    assert.deepEqual(await read(words, direct), { kind: 'moonwalk', text });
    for (const flag of ['locked', 'doubt', 'called', 'draft', 'amid']) {
      assert.notEqual((await read(words, { ...direct, [flag]: true }, { meant: 'yes' })).kind, 'moonwalk', flag);
    }
    for (const reading of [{ sure: 0.6 }, { want: 'talk' }, { at: 123 }, { done: false }] as const) {
      assert.deepEqual(await read(words, direct, reading), { kind: 'request', text: words });
    }
  }
  assert.deepEqual(await read('Moonwork, open the prices in the browser', direct), { kind: 'moonwalk', text: 'open the prices in the browser', browser: true });
  // the name alone opens the session, which hears the job itself; nothing is asked of the model for it
  for (const words of ['Moonwalk', 'Moon walk, please.', 'Hey Autark, Moonwork!', 'Start Moonwalk']) {
    assert.deepEqual(await read(words, direct, { want: 'talk' }), { kind: 'moonwalk', text: '' }, words);
    for (const flag of ['locked', 'doubt', 'called', 'draft', 'amid']) assert.notEqual((await read(words, { ...direct, [flag]: true }, { meant: 'yes' })).kind, 'moonwalk', flag);
    assert.notEqual((await read(words, { ...direct, final: false })).kind, 'moonwalk', 'he may still go on');
  }
  for (const words of ['I read about Moonwalk', 'Schreib etwas über Moonwalk', 'In the video they say Moonwalk open the prices']) {
    assert.notEqual((await read(words, direct)).kind, 'moonwalk');
  }
});

const suffixes = ['Scroll up, Moonwalk', 'Klick das, Moonwalk', 'Mach das Fenster zu, Moonwalk', 'Turn it on, Moonwalk'];

test('both word orders go to Tasks on legacy clients', async () => {
  for (const words of ['Moonwalk, open the page with the prices.', 'Klick auf den blauen Knopf, Moonwalk.', ...suffixes, LONG]) {
    assert.deepEqual(await read(words), { kind: 'note', text: words, tasks: true }, `final: ${words}`);
    assert.deepEqual(await read(words, { final: false }, { done: true }), { kind: 'note', text: words, tasks: true, done: true }, `at a pause: ${words}`);
  }
});

test('while more may come, or the model is not sure, nothing goes out by the word alone', async () => {
  for (const words of [LONG, 'Moonwalk, open the prices']) {
    assert.deepEqual(await read(words, { final: false }, { done: false }), { kind: 'more', done: false });
    assert.equal('tasks' in await read(words, { final: false }), false);
  }
  assert.deepEqual(await read('Moonwalk, open the prices', {}, { sure: 0.4 }), { kind: 'request', text: 'Moonwalk, open the prices' });
  for (const want of ['talk', 'unfinished'] as const) assert.deepEqual(await read('Moonwalk, open the prices', {}, { want }), { kind: 'request', text: 'Moonwalk, open the prices' }, want);
});

test('a topic or a doubtful mention cannot send an implicit note into the open chat', async () => {
  for (const words of ['Google Moonwalk', 'Look up Moonwalk', 'Ein Artikel zu Moonwalk', 'A post on Moonwalk', 'Write about Moonwalk', 'Find the Moonwalk video']) {
    assert.equal(moonwalk(words), false, words);
    assert.deepEqual(await read(words), { kind: 'request', text: words });
    assert.deepEqual(await read(words, { draft: true, final: false }, { done: true }), { kind: 'more' });
  }
  for (const words of suffixes) {
    assert.deepEqual(await read(words, { draft: true }, { want: 'note' }), { kind: 'request', text: words });
    assert.deepEqual(await read(words, { amid: true, final: false }, { done: true }), { kind: 'more' });
  }
});

test('ordinary dictation, a topic, a time and a client without the tasks do not get a new destination', async () => {
  const kept: [string, Partial<SpokenInput>, Partial<SpokenReading>][] = [
    ['Open the page with the prices.', {}, {}],
    ['Write a post about Moonwalk.', {}, {}], ['Google Moonwalk', {}, {}], ['Explain Moonwalk', {}, {}],
    ['Moonwalk, open the prices', { tasksDestination: false }, {}],
    ['Moonwalk, open the prices at nine', {}, { at: Date.parse('2026-12-28T08:00:00Z') }],
  ];
  for (const [words, input, reading] of kept) assert.equal('tasks' in await read(words, input, reading), false, words);
});

test('a visible Tasks draft or attachment is not part of a Moonwalk order', async () => {
  for (const words of ['Moonwalk, open the prices', 'Click the button, Moonwalk', ...suffixes]) {
    assert.deepEqual(await read(words, { draft: true, final: false }, { done: true }), { kind: 'more' });
    assert.deepEqual(await read(words, { draft: true }), { kind: 'request', text: words });
  }
  assert.deepEqual(await read('Send to Tasks', { draft: true }), { kind: 'note', text: '', tasks: true, done: true });
});

test('from a locked phone it is held unless the reading says it is harmless', async () => {
  const words = 'Moonwalk, open the page with the prices.';
  assert.deepEqual(await read(words, { locked: true }), { kind: 'note', text: words, tasks: true, hold: true });
  assert.deepEqual(await read(words, { locked: true }, { risk: 'outside' }), { kind: 'note', text: words, tasks: true, hold: true });
  assert.deepEqual(await read(words, { locked: true }, { risk: 'none' }), { kind: 'note', text: words, tasks: true });
});

test('only such an order tells the model what Moonwalk is; every other sentence is read by the measured text alone', () => {
  const [rule, ...more] = readingRules({ words: 'Click on the blue button, Moonwalk.' });
  assert.ok(rule?.startsWith('"Moonwalk"') && !more.length);
  assert.equal(readingSystem({ words: 'Moonwalk, open the prices' }), `${READING_SYSTEM}\n\n${rule}`);
  assert.deepEqual(readingRules({ words: 'Moonwalk, open the prices', locked: true }).slice(0, 1), [rule], 'and before what a locked phone needs');
  assert.equal(readingRules({ words: 'Moonwalk, open the prices', locked: true }).length, 2);
  for (const words of ['Open the page with the prices.', 'Write a post about Moonwalk.', 'Moonwalk']) assert.equal(readingSystem({ words }), READING_SYSTEM, words);
});
