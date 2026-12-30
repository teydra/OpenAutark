// What was said behind a call, a different name than the one read, and an order that our bent name turned into a tale (spoken runs of 27. and
// 28.12.2026; runtime/calls/spoken-behind.ts). The words are the ones the recognizer wrote.
// Owns: these assertions only. Never: a real model (the reading is a fake), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import type { SpokenReading, Want } from '../../../src/runtime/calls/spoken-reading.ts';

const chat = (title: string) => ({
  id: title.toLowerCase(), chatRef: `proof:${title}`, title, displayTitle: title, settings: {}, unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: `agent-${title}`, kind: 'agent' }],
}) as unknown as ConversationSummary;
const s = { chats: { send: () => { throw new Error('nothing is posted'); } }, tasks: { list: () => [], todos: () => [] }, clock: { now: () => Date.parse('2026-12-28T08:00:00Z') }, log: { warn: () => {} } } as never;

/** Read as this wish for `who`. */
const hear = (words: string, want: Want, who = 'Clara', { sure = 0.9, input = {}, names = ['Thomas', 'Clara', 'Hanna'], read = {} }: { sure?: number; input?: Partial<SpokenInput>; names?: string[]; read?: Partial<SpokenReading> } = {}) => spokenCommand(
  s, { words, places: true, tasksDestination: true, final: true, ...input }, [...new Set([...names, who])].map(chat), new Set(),
  async (ask) => ({ want, sure, done: true, ...read, ...(want === 'call' ? { place: ask.places.find((one) => one.id === who.toLowerCase()) } : {}) }) as SpokenReading,
);
const seen = (result: Awaited<ReturnType<typeof hear>>) => [result.kind, 'name' in result ? result.name : 'among' in result ? result.among.map((one) => one.name).join() : '', 'text' in result ? result.text ?? '' : ''];

test('what is said behind a call stays on the phone, also when nothing was said before it', async () => {
  for (const [words, text] of [
    ['Ruf klare an. mich kaufen.', 'mich kaufen.'], ['Ruf Klare an. Es geht um das Angebot. Es eit nicht.', 'Es geht um das Angebot. Es eit nicht.'],
    ['Ruf die klare an. Es eilt nicht.', 'Es eilt nicht.'], ['Ruf Clara an. Milch kaufen.', 'Milch kaufen.'], ['Call Clara. Buy milk.', 'Buy milk.'],
    ['Ruf Clara an. Mein Auto abholen.', 'Mein Auto abholen.'],
  ]) for (const final of [true, false]) assert.deepEqual(seen(await hear(words, 'call', 'Clara', { sure: 0.86, input: { final } })), ['call', 'Clara', text], words);
  const asked = await hear('Her auter krufklare an. mich kaufen.', 'call', 'Clara', { sure: 0.7 });
  assert.deepEqual(seen(asked), ['ask', 'Clara', 'Her auter krufklare an. mich kaufen.'], 'beside a question back all of it');
});

test('a correction, a thank-you, a "no" and a television leave nothing behind', async () => {
  for (const words of ['Ruf Clara an.', 'Ruf Clara an. Danke.', 'Call Clara. Thank you.', 'Ruf Clara an. Bitte.', 'Call Clara. Tell her no.']) assert.deepEqual(seen(await hear(words, 'call')), ['call', 'Clara', ''], words);
  for (const words of ['Ruf Thomas an. Mein lieber Hanna, bitte.', 'Call Thomas. No, way klarer.', 'Call Thomas. No, Hanna.']) assert.equal(seen(await hear(words, 'call', 'Thomas'))[2], '', words);
  assert.equal(seen(await hear('Call Clara. And now the sport.', 'call', 'Clara', { input: { amid: true, final: false } }))[2], '');
  assert.equal(seen(await hear('Ruf klare an. mich kaufen.', 'call', 'Clara', { input: { places: false } }))[2], '', 'an older phone could not give it back');
});

test('another real name than the one read asks first', async () => {
  for (const sure of [0.83, 0.91, 0.99]) assert.deepEqual(seen(await hear('Call Claire. There is no hurry.', 'call', 'Clara', { sure })), ['ask', 'Clara', 'Call Claire. There is no hurry.']);
  for (const [words, who] of [
    ['Call Claire.', 'Clara'], ['Ruf Martin an.', 'Martina'], ['Call Paula.', 'Paul'], ['Ruf Jan an.', 'Jana'], ['Call Andrea.', 'Andreas'], ['Ruf Daniela an.', 'Daniel'], ['Ruf Stefan an.', 'Thomas'], ['Llama a Paula.', 'Paul'],
  ]) assert.deepEqual(seen(await hear(words, 'call', who)).slice(0, 2), ['ask', who], words);
});

test('no name, the same name written otherwise, with an ending or short goes on ringing', async () => {
  for (const [words, who] of [
    ['Ruf klare an.', 'Clara'], ['Ruf die Klara an.', 'Clara'], ['Ruft die Klara an. Es eit nicht.', 'Clara'], ['Call Klara.', 'Clara'], ['Call clear.', 'Clara'], ['Zadzwoń do Thomasa.', 'Thomas'], ['Zadzwoń do Daniela.', 'Daniel'],
    ['Zadzwoń do Jana.', 'Jan'], ['Call Tom.', 'Thomas'], ['Call Alex.', 'Alexander'], ['Call Tomas.', 'Thomas'], ['Ruf Philip an.', 'Philipp'], ['Call the tax guy.', 'Steuerberater'], ['Ruf Anna Meier an.', 'Anna Meyer'],
  ]) assert.deepEqual(seen(await hear(words, 'call', who)).slice(0, 2), ['call', who], words);
});

test('an order that our bent name turned into a tale is asked about; what was told stays a note and never rings', async () => {
  const called = { called: true };
  for (const words of ['Hey, I\'d called Claire. It is about the offer, there is no hurry.', 'Hey, I called Clara. There is no hurry.', 'Hey, I\'d called Claire. It\'s about the offer.']) for (const want of ['task', 'note'] as const) for (const final of [true, false])
    assert.deepEqual(seen(await hear(words, want, 'Clara', { sure: 0.95, input: { ...called, final } })), ['ask', 'Clara', words], words);
  for (const words of [
    'Hey, I called Claire. It was about the offer.', 'Hive called Claire. It was about the offer.', 'Hey, I called Claire yesterday.', 'I called Claire yesterday.', 'Hey, I called Claire.', 'Hey, I called Clara. She is waiting.', 'Hey, I called Clara. It is fine.',
    'Hey, I called Clara. It is about the offer. Buy milk.', 'Hey, I\'d called Claire. It was about the offer, there is no hurry.', 'Hey, I called Clara yesterday. It is about the offer.', 'Hey, I called the bank. There is no hurry.',
  ]) for (const want of ['task', 'note'] as const) assert.equal((await hear(words, want, 'Clara', { sure: 0.95, input: called })).kind, 'note', words);
  assert.equal((await hear('Hey, I called Clara. It is about the offer.', 'note', 'Clara', { sure: 0.95 })).kind, 'note', 'the phone did not hear its name bent there');
});

test('so is one the model cut the bent name from, or whose name the phone doubted (30.12.2026)', async () => {
  const tale = (words: string, name: string, input: Partial<SpokenInput>, final = true) => hear(words, 'note', 'Clara', { sure: 0.95, input: { ...input, final }, read: { called: name, ...(input.doubt ? { meant: 'yes' as const } : {}) } });
  for (const final of [true, false]) for (const [words, name, input] of [
    ['Herauttarkuf Klara an. Es geht um das Angebot, es eilt nicht.', 'Herauttark', { called: true }], ['Hey, I\'d call Claire. It is about the offer, there is no hurry.', 'Hey,', { doubt: true }],
    ['Hey, I ought to call Claire. It is about the offer.', 'Hey, I ought', { called: true }], ['Er outerkruf klare an. Es geht um das Angebot, es eilt nicht.', 'Er outerk', { called: true }], ['Hey, I\'d called Claire. It is about the offer.', 'Hey, I\'d', { called: true }],
  ] as const) assert.deepEqual(seen(await tale(words, name, input, final)).slice(0, 2), ['ask', 'Clara'], words);
  for (const [words, name, input] of [
    ['Herauttarkuf Klara an. Milch kaufen.', 'Herauttark', { called: true }], ['Hey, I\'d call Claire. Buy milk.', 'Hey,', { doubt: true }], ['Hey, I\'d call Claire tomorrow. There is no hurry.', 'Hey,', { doubt: true }],
    ['Hey, I called Claire. It was about the offer.', 'Hey,', { called: true }], ['Hey, I\'d call the bank. There is no hurry.', 'Hey,', { doubt: true }], ['Herauttarkuf die Bank an. Es eilt nicht.', 'Herauttark', { called: true }],
    ['Heyo, das Paket kam bei Klara an. Es eilt nicht.', 'Heyo,', { called: true }],
  ] as const) assert.equal((await tale(words, name, input)).kind, 'note', words);
});