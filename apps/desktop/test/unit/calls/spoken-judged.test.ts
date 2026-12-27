// What the PC judges about the words after "Hey Autark" beside what they want (runtime/calls/spoken-command.ts, spoken-reading.ts):
// a locked phone's words are held unless every reading of them says they are harmless; a take in which the phone could not make
// out its name acts only when the reading says it was meant; and whether the person has said all of it.
// Owns: these assertions only. Never: a real model (test/live/spoken-judged-eval.ts measures one).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { SpokenAsk } from '../../../src/shared/model/call-spoken.ts';
import type { LeanCall } from '../../../src/runtime/engines/lean-codex.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import { spokenModel } from '../../../src/runtime/calls/spoken-model.ts';
import { DONE_SYSTEM, READING_SCHEMA, READING_SYSTEM, readingOf, readingSchema, readingSystem, RISKS, TIME_SYSTEM, withDone, type ReadingAsk, type SpokenReading, type Want } from '../../../src/runtime/calls/spoken-reading.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { OWNER, rpcFixture, s1Table, TestClient } from '../rpc/s1-helpers.ts';

const NOW = Date.parse('2026-12-22T20:40:00Z');
const chat = (id: string, title: string, agent: string) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: agent, kind: 'agent' }],
}) as unknown as ConversationSummary;
const chats = [chat('c-thomas', 'Thomas', 'thomas'), chat('c-mila', 'Mila', 'mila')];
const s = { chats: {}, clock: { now: () => NOW }, log: { warn: () => {} } } as never;
const THOMAS = { kind: 'chat', id: 'c-thomas', name: 'Thomas' } as const;
const place = { ...THOMAS, label: 'Thomas' };

const asked: ReadingAsk[] = [];
/** The model gives these readings one after another, the last one again and again; `asked` holds what it was asked. */
const says = (...readings: (Partial<SpokenReading> & { want: Want } | undefined)[]) => {
  asked.length = 0;
  return async (ask: ReadingAsk): Promise<SpokenReading | undefined> => {
    asked.push(ask);
    const reading = readings.length > 1 ? readings.shift() : readings[0];
    return reading && { sure: 0.95, ...reading };
  };
};
const read = (input: SpokenInput, model?: ReturnType<typeof says>) => spokenCommand(s, input, chats, new Set(), model);

test('a locked phone: what is harmless goes, every other kind of harm is held, asked in the one reading', async () => {
  const input = { words: 'Note that the button is too small.', places: true, locked: true };
  assert.deepEqual(await read(input, says({ want: 'note', risk: 'none' })), { kind: 'note', text: input.words });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].locked, true);
  for (const risk of RISKS.filter((one) => one !== 'none')) {
    assert.deepEqual(await read(input, says({ want: 'note', risk })), { kind: 'note', text: input.words, hold: true }, risk);
    assert.deepEqual(await read({ ...input, words: 'Tell Thomas to do it. Mission complete.' }, says({ want: 'tell', place, risk })), { kind: 'send', text: 'Tell Thomas to do it', to: THOMAS, hold: true }, risk);
  }
});

test('a locked phone: no model, no answer and an answer without a risk are held', async () => {
  const words = 'Note that the button is too small. Mission complete.';
  for (const model of [undefined, says(undefined), says({ want: 'note' })]) assert.equal((await read({ words, locked: true }, model) as { hold?: true }).hold, true);
  assert.deepEqual(await read({ words: 'Notiere: der Knopf ist zu klein', locked: true }), { kind: 'note', text: 'Notiere: der Knopf ist zu klein', hold: true }, 'also the note the lists alone know');
  const ask = { places: [], now: NOW, locked: true };
  for (const risk of [undefined, 'harmless', '', 1]) assert.equal(readingOf(JSON.stringify({ want: 'note', to: '', second: '', at: '', sure: 1, risk }), ask)?.risk, 'odd', String(risk));
});

test('a locked phone: every reading of the words counts, not only the last one', async () => {
  const words = 'Note that the button is too small. Mission is complete';
  const said = await read({ words, locked: true }, says({ want: 'end', risk: 'money' }, { want: 'note', risk: 'none' })) as { kind: string; hold?: true };
  assert.equal(said.hold, true, 'held for the first');
});

test('a locked phone: the model reads the middle of a long dictation too, and what is longer still is held', async () => {
  const long = `${'The page is good. '.repeat(100)}Then transfer the money. ${'The page is good. '.repeat(100)}`.trim();
  const model = says({ want: 'note', risk: 'none' });
  await read({ words: long, locked: true }, model);
  assert.match(asked[0].words, /transfer the money/);
  await read({ words: long }, model);
  assert.doesNotMatch(asked[1].words, /transfer the money/, 'unlocked the start and the end are enough');
  assert.equal((await read({ words: 'The page is good. '.repeat(500), locked: true }, model) as { hold?: true }).hold, true);
});

test('a locked phone: after "Thomas or Mila?" the message itself is read, and it is what is held', async () => {
  const question: SpokenAsk = { action: 'tell', among: ['c-thomas', 'c-mila'], text: 'Tell them to send the password' };
  const input = { words: 'Thomas', places: true, locked: true, asked: question };
  assert.deepEqual(await read(input, says({ want: 'tell', risk: 'access' })), { kind: 'send', text: question.text, to: THOMAS, hold: true });
  assert.deepEqual(asked.map((ask) => [ask.words, ask.question]), [[question.text, undefined]]);
  assert.deepEqual(await read(input, says({ want: 'tell', risk: 'none' })), { kind: 'send', text: question.text, to: THOMAS });
  assert.equal((await read(input) as { hold?: true }).hold, true, 'without a model');
});

test('a call, a stop and a question back are never held: they send nothing', async () => {
  assert.deepEqual(await read({ words: 'Call Thomas', locked: true }), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.deepEqual(await read({ words: 'Stop.', locked: true }), { kind: 'stop' });
  assert.deepEqual(await read({ words: 'Hm, the weather', locked: true }, says({ want: 'talk', risk: 'odd' })), { kind: 'more' });
});

test('a doubtful take acts only on a yes; else nothing in the answer does', async () => {
  const words = 'Hey Ottawa, ruf Thomas an.';
  for (const meant of ['no', 'unsure'] as const) {
    assert.deepEqual(await read({ words, doubt: true }, says({ want: 'call', place, meant, called: 'Hey Ottawa' })), { kind: 'more', meant });
    assert.deepEqual(await read({ words, doubt: true, final: true }, says({ want: 'call', place, meant })), { kind: 'request', text: words, meant });
  }
  assert.equal(asked[0].doubt, true);
  assert.deepEqual(await read({ words, doubt: true }, says({ want: 'call', place, meant: 'yes', called: 'Hey Ottawa' })), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', meant: 'yes' });
  assert.equal(asked.length, 1, 'the one reading says both');
});

test('a doubtful take without an answer is unsure, also where the words alone would act', async () => {
  for (const words of ['Call Thomas', 'Stop.', 'Notiere: der Knopf ist zu klein', 'The button is too small. Mission complete.', '']) {
    assert.deepEqual(await read({ words, doubt: true }), { kind: 'more', meant: 'unsure' }, words);
    assert.deepEqual(await read({ words, doubt: true, final: true }, says(undefined)), { kind: 'request', text: words, meant: 'unsure' }, words);
  }
  assert.deepEqual(await read({ words: 'The king is dead.', doubt: true }, says({ want: 'talk', meant: 'yes' })), { kind: 'more', meant: 'unsure' }, 'talk, and meant for the phone: that does not fit together');
});

test('a doubtful take: the bent name does not go along, and only when it stands at the start', async () => {
  const text = 'the button is too small';
  assert.deepEqual(await read({ words: `Hey Ottawa, ${text}`, doubt: true }, says({ want: 'note', meant: 'yes', called: 'Hey Ottawa' })), { kind: 'note', text, meant: 'yes' });
  for (const called of ['button', 'Hey Ottawa, the button is too', 'Hey Autark']) {
    assert.deepEqual(await read({ words: `Hey Ottawa, ${text}`, doubt: true }, says({ want: 'note', meant: 'yes', called })), { kind: 'note', text: `Hey Ottawa, ${text}`, meant: 'yes' }, called);
  }
  assert.deepEqual(await read({ words: 'Hey Ottawa', doubt: true, final: true }, says({ want: 'talk', meant: 'yes', called: 'Hey Ottawa' })), { kind: 'request', text: '', meant: 'yes' }, 'only the name was said');
  assert.deepEqual(await read({ words: `Hey Ottawa, ${text}. Mission complete.`, doubt: true }, says({ want: 'note', meant: 'no', called: 'Hey Ottawa' })), { kind: 'send', text, meant: 'yes' }, 'who says the end word means the phone');
});

test('a doubtful take with nothing but the bent name leaves nothing to keep; a few words without a name stay', async () => {
  for (const meant of ['no', 'unsure'] as const) {
    assert.deepEqual(await read({ words: 'Hier o.', doubt: true, final: true }, says({ want: 'talk', meant, called: 'Hier o.' })), { kind: 'request', text: '', meant });
    assert.deepEqual(await read({ words: 'Hier o.', doubt: true }, says({ want: 'talk', meant, called: 'Hier o.' })), { kind: 'more', meant }, 'more may still come');
    assert.deepEqual(await read({ words: 'Milch kaufen.', doubt: true, final: true }, says({ want: 'note', meant, called: '' })), { kind: 'request', text: 'Milch kaufen.', meant });
  }
  // the model reads a name alone as unfinished, also after the last word: what it says about the name counts
  const form = '{"want":"unfinished","sure":0.2,"meant":"unsure","called":"Hier o."}';
  assert.deepEqual(readingOf(form, { places: [], now: NOW, doubt: true, final: true }), { want: 'talk', sure: 0.2, meant: 'unsure', called: 'Hier o.' });
  assert.equal(readingOf(form, { places: [], now: NOW, doubt: true })?.want, 'unfinished');
});

test('doubtful and locked: one reading for both, held all the same', async () => {
  const input = { words: 'Hey Ottawa, buy a car', doubt: true, locked: true };
  assert.deepEqual(await read(input, says({ want: 'task', meant: 'yes', called: 'Hey Ottawa', risk: 'money' })), { kind: 'note', text: 'buy a car', hold: true, meant: 'yes' });
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].doubt, asked[0].locked], [true, true]);
});

test('a name that was only heard: the request behind it is read as one and acted on in the one reading, without the bent name', async () => {
  const note = 'I know that the cellar door is stuck.';
  assert.deepEqual(await read({ words: `He owed ${note}`, called: true }, says({ want: 'note', called: 'He owed' })), { kind: 'note', text: note });
  assert.deepEqual([asked.length, asked[0].called, asked[0].doubt], [1, true, undefined]);
  assert.deepEqual(await read({ words: 'Er auter ruft Thomas an.', called: true }, says({ want: 'call', place, called: 'Er auter' })), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.equal(asked.length, 1);
  assert.deepEqual(await read({ words: `He owed ${note} Mission complete.`, called: true }, says({ want: 'note', called: 'He owed' })), { kind: 'send', text: note.slice(0, -1) });
  assert.equal(asked.length, 1, 'also with the end word');
  assert.deepEqual(await read({ words: 'Hey, autoplay, stop.', called: true }, says({ want: 'note', called: 'Hey, autoplay' })), { kind: 'stop' });
  assert.deepEqual(await read({ words: 'He ordered.', called: true, final: true }, says({ want: 'talk', called: 'He ordered.' })), { kind: 'request', text: '' }, 'nothing but the name');
});

test('a name that was only heard: no word of the request is lost', async () => {
  // the model took the start of the request for the name, or named what does not stand there
  for (const [words, called] of [['Milch kaufen.', ''], ['Auto waschen.', 'Auto'], ['He ordered two boxes, write that down.', 'He'], ['Buy milk and bread.', 'milk'], ['Buy milk and bread.', 'Hey Autark']]) {
    assert.deepEqual(await read({ words, called: true }, says({ want: 'note', called })), { kind: 'note', text: words }, words);
  }
  const words = 'He owed I know that the cellar door is stuck.';
  assert.deepEqual(await read({ words, called: true, final: true }, says(undefined)), { kind: 'request', text: words }, 'no answer: kept as heard');
});

test('a name that was only heard: what the lists know acts at once, and a locked phone holds as ever', async () => {
  assert.deepEqual(await read({ words: 'Call Thomas', called: true }, says(undefined)), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.deepEqual(await read({ words: 'Stop.', called: true }, says(undefined)), { kind: 'stop' });
  assert.equal(asked.length, 0);
  const input = { words: 'He ordered buy a car', called: true, locked: true };
  assert.deepEqual(await read(input, says({ want: 'note', called: 'He ordered', risk: 'money' })), { kind: 'note', text: 'buy a car', hold: true });
  assert.deepEqual(await read(input, says({ want: 'note', called: 'He ordered', risk: 'none' })), { kind: 'note', text: 'buy a car' });
  assert.deepEqual([asked.length, asked[0].called, asked[0].locked], [1, true, true]);
  assert.equal((await read(input, says({ want: 'note', called: 'He ordered' })) as { hold?: true }).hold, true, 'an answer without a risk');
  await read({ ...input, doubt: true }, says({ want: 'note', meant: 'yes', called: 'He ordered', risk: 'none' }));
  assert.deepEqual([asked[0].doubt, asked[0].called], [true, undefined], 'a doubt asks more, and is asked alone');
});

test('a longer request says that it is whole, with what a send would bring; unsaid it is as ever', async () => {
  const words = `Please find out ${'what the people of the town think about it and '.repeat(4)}write it down`;
  const at = NOW + 1e6;
  assert.deepEqual(await read({ words, places: true }, says({ want: 'task', at, done: true })), { kind: 'more', done: true, text: words, at });
  assert.deepEqual(await read({ words, places: true }, says({ want: 'task', done: false })), { kind: 'more', done: false });
  assert.deepEqual(await read({ words, places: true }, says({ want: 'task', done: true, sure: 0.4 })), { kind: 'more', done: false }, 'not sure what is wanted: it goes on');
  assert.deepEqual(await read({ words, places: true }, says({ want: 'task' })), { kind: 'more' });
  assert.deepEqual(await read({ words, places: true, final: true }, says({ want: 'task', done: true })), { kind: 'request', text: words });
  assert.deepEqual(await read({ words, locked: true }, says({ want: 'task', done: true, risk: 'outside' })), { kind: 'more', done: true, text: words, hold: true });
  assert.deepEqual(await read({ words: 'Two things: first the button', places: true }, says({ want: 'note', done: false })), { kind: 'note', text: 'Two things: first the button', done: false });
});

test('only a plain "all" with nothing named as missing is whole', () => {
  const reading: SpokenReading = { want: 'note', sure: 0.9 };
  assert.deepEqual(withDone(reading, '{"open_part":"","said":"all"}'), { ...reading, done: true });
  for (const answer of ['{"open_part":"the second thing","said":"all"}', '{"open_part":"","said":"unsure"}', '{"open_part":"x","said":"open"}']) assert.deepEqual(withDone(reading, answer), { ...reading, done: false }, answer);
  for (const answer of [undefined, '', 'null', '{"said":"all"}', '{"open_part":"","said":"yes"}']) assert.equal(withDone(reading, answer), reading, String(answer));
});

test('a phone that says neither gets the instructions and the form as they were; each adds only its own', () => {
  assert.equal(readingSystem({}), READING_SYSTEM);
  assert.equal(readingSchema({}), READING_SCHEMA);
  assert.deepEqual((readingSchema({ locked: true }) as { required: string[] }).required, ['want', 'to', 'second', 'at', 'sure', 'risk']);
  assert.deepEqual((readingSchema({ locked: true, doubt: true }) as { required: string[] }).required, ['want', 'to', 'second', 'at', 'sure', 'risk', 'called', 'meant']);
  assert.ok(readingSystem({ locked: true, doubt: true }).startsWith(READING_SYSTEM));
  assert.deepEqual((readingSchema({ locked: true, called: true }) as { required: string[] }).required, ['want', 'to', 'second', 'at', 'sure', 'risk', 'called']);
  assert.ok(readingSystem({ called: true }).startsWith(READING_SYSTEM) && readingSystem({ called: true }) !== readingSystem({ doubt: true }));
  assert.equal(readingSystem({ doubt: true, called: true }), readingSystem({ doubt: true }));
  assert.deepEqual(readingOf('{"want":"unfinished","sure":0.2,"called":"He ordered."}', { places: [], now: NOW, called: true, final: true }), { want: 'talk', sure: 0.2, called: 'He ordered.' });
  assert.deepEqual(readingOf('{"want":"note","sure":1,"risk":"none","meant":"yes"}', { places: [], now: NOW }), { want: 'note', sure: 1 }, 'what was not asked is not taken');
  assert.deepEqual(readingOf('{"want":"note","sure":1}', { places: [], now: NOW, doubt: true }), { want: 'note', sure: 1, meant: 'unsure', called: '' });
});

test('whether all was said is asked beside the reading, and not after a long quiet or for an answer', async () => {
  const systems: string[] = [];
  const services = {
    clock: { now: () => NOW }, log: { warn: () => {} }, decisions: { available: () => false },
    accounts: { candidates: () => [{ id: 'a', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', plan: 'pro', home: 'x', limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 1, resetsAt: NOW + 1e8 }], readAt: NOW } }] },
    catalog: { list: () => [{ id: 'codex:gpt-6-luna', provider: 'codex', model: 'gpt-6-luna', name: 'gpt-6-luna', engine: 'codex', efforts: ['low'], caps: {}, tier: 'small', strengths: {}, available: true, accounts: [] }] },
    settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
  } as never;
  const plan = async (_s: unknown, call: LeanCall) => {
    systems.push(call.system);
    return { text: call.system === READING_SYSTEM ? '{"want":"note","to":"","second":"","at":"","sure":0.9}' : call.system === DONE_SYSTEM ? '{"open_part":"","said":"all"}' : '{"clock":"","kind":"none","at":""}' } as never;
  };
  const ask: ReadingAsk = { words: 'The button is too small.', places: [], now: NOW };
  assert.deepEqual(await spokenModel(services, plan)(ask), { want: 'note', sure: 0.9, done: true });
  assert.deepEqual(systems.splice(0).sort(), [DONE_SYSTEM, READING_SYSTEM, TIME_SYSTEM].sort());
  assert.deepEqual(await spokenModel(services, plan)({ ...ask, final: true }), { want: 'note', sure: 0.9 });
  assert.ok(!systems.includes(DONE_SYSTEM));
});

test('calls.said takes doubt, called, locked and amid, and without a model it holds and stays unsure', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  assert.deepEqual(await owner.call('calls.said', { words: 'Hey Ottawa, stop.', doubt: true, final: true }), { kind: 'request', text: 'Hey Ottawa, stop.', meant: 'unsure' });
  const words = 'The button is too small. Mission complete.';
  assert.deepEqual(await owner.call('calls.said', { words, locked: true }), { kind: 'send', text: 'The button is too small', hold: true });
  assert.deepEqual(await owner.call('calls.said', { words, locked: null, doubt: false }), { kind: 'send', text: 'The button is too small' });
  assert.deepEqual(await owner.call('calls.said', { words: 'The button is too small and', amid: true }), { kind: 'more' }, 'running talk without an order');
  await assert.rejects(owner.call('calls.said', { words, locked: 'yes' }), /locked/);
  await assert.rejects(owner.call('calls.said', { words, amid: 'yes' }), /amid/);
  await assert.rejects(owner.call('calls.said', { words, called: 'yes' }), /called/);
  assert.deepEqual(await owner.call('calls.said', { words, called: true }), { kind: 'send', text: 'The button is too small' });
  // Taken and not passed on it would change nothing here, where no model answers: the reading would lose it unseen.
  assert.match(readFileSync(new URL('../../../src/runtime/rpc/handlers/calls-said.ts', import.meta.url), 'utf8'), /spokenCommand\(ctx\.services, \{[^\n]*amid: optBool\(o, 'amid'\)/);
  assert.match(readFileSync(new URL('../../../src/runtime/rpc/handlers/calls-said.ts', import.meta.url), 'utf8'), /spokenCommand\(ctx\.services, \{[^\n]*called: optBool\(o, 'called'\)/);
});
