// An order to call somebody with a harmless remark behind it (28.12.2026; runtime/calls/spoken-context.ts, spoken-words.ts): the small reader took
// "Call Thomas. There is no hurry, it is about the offer." for a task, and "Nee, der wartet schon." for a call taken back. Both ask now.
// Owns: these assertions only. Never: a real model (the reading is a fake), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import type { SpokenReading, Want } from '../../../src/runtime/calls/spoken-reading.ts';
import { aside, pieces, reasonToCall } from '../../../src/runtime/calls/spoken-words.ts';

const chat = (id: string, title: string) => ({
  id, chatRef: `proof:${id}`, title, displayTitle: title, settings: {}, unread: 0, openTasks: 0, members: [{ memberId: 'human', kind: 'human' }, { memberId: `agent-${id}`, kind: 'agent' }],
}) as unknown as ConversationSummary;
const chats = [chat('thomas', 'Thomas'), chat('clara', 'Clara'), chat('meyer', 'Anna Meyer'), chat('maier', 'Anna Maier'), chat('kurt', 'Kurt'), chat('bianca', 'Bianca')];
const s = { chats: { send: () => { throw new Error('nothing is posted'); } }, tasks: { list: () => [], todos: () => [] }, clock: { now: () => Date.parse('2026-12-28T08:00:00Z') }, log: { warn: () => {} } } as never;

/** Read as this wish. `back`: all of it was read as taken back, as the small reader does with a "Nee,". */
const hear = (words: string, want: Want, more: Partial<SpokenReading> = {}, input: Partial<SpokenInput> = {}, back = false) => {
  const own = pieces(words);
  return spokenCommand(s, { words, places: true, tasksDestination: true, final: true, ...input }, chats, new Set(), async (ask) => ({
    want, sure: 0.95, done: true, ...(want === 'call' || want === 'tell' ? { place: ask.places.find((one) => one.id === 'thomas') } : {}),
    ...(back ? { back: own.map((text, n) => ({ at: own.length - n, text })) } : {}), ...more,
  }) as SpokenReading);
};
const names = (result: Awaited<ReturnType<typeof hear>>) => (result.kind === 'ask' ? [result.action, ...result.among.map((one) => one.name)] : [result.kind]);

test('an order to call with a harmless remark, read as a task or a note, asks instead of a silent note', async () => {
  for (const words of [
    'Call Thomas. There is no hurry, it is about the offer.', 'Called Thomas. There is no hurry, it is about the offerer.', 'Cole Thomas. There is no hurry, it is about the offer.',
    'Call Thomas, there\'s no hurry.', 'Please call Thomas. It\'s about the offer.', 'Call Thomas. He is waiting.', 'Call Thomas. No rush.', 'Call Thomas. It is not urgent.',
    'Ruf Thomas an. Es geht um das Angebot.', 'Ruf bitte Thomas an. Es eilt nicht.', 'Ruf Thomas an. Der wartet schon.', 'Ruf Thomas an. Keine Eile.',
    'Ruf Thomas an. Eilt nicht.', 'Call Thomas. It is about the offer, the one with the tiles.',
  ]) for (const want of ['task', 'note'] as const) for (const final of [true, false]) {
    const result = await hear(words, want, {}, { final });
    assert.deepEqual(names(result), ['call', 'Thomas'], words);
    assert.equal(result.kind === 'ask' && result.text, words, 'a "no" must not lose the words');
  }
  assert.deepEqual(names(await hear('Call Anna. There is no hurry.', 'task')).sort(), ['Anna Maier', 'Anna Meyer', 'call']);
});

test('a badly heard name in such an order asks too, and never rings by itself', async () => {
  for (const words of [
    'Ruf klare an. Es geht um das Angebot, es eilt nicht.', 'Ruf bitte mal klar an. Es ist dringend.', 'Ruf die klare an. Es eilt nicht.', 'Call clear. It is about the offer.', 'Cole clear. He is waiting.', 'Call Claire. It is about the offer, there is no hurry.',
  ]) for (const want of ['task', 'note'] as const) for (const final of [true, false]) {
    const result = await hear(words, want, {}, { final });
    assert.deepEqual([...names(result), result.kind === 'ask' && result.text], ['call', 'Clara', words], `${words} ${want} ${final}`);
  }
  assert.deepEqual(names(await hear('Ruf klare an. Nee, die wartet schon.', 'stop')), ['call', 'Clara']);
  assert.deepEqual(names(await hear('Clear. It is about the offer.', 'tell', { called: 'Hey orr' })), ['call', 'Clara'], 'the bent name took the "call": nothing is posted');
  assert.deepEqual(names(await hear('Ruf klare an. Nee, lass es.', 'stop')), ['stop']);
  for (const words of [
    'Ruf an. Es eilt nicht.', 'Ruf mal an. Es eilt nicht.', 'Ruf kurz an. Es eilt nicht.', 'Ruf Paul an. Es eilt nicht.', 'Bank anrufen. Es eilt nicht.', 'Ruf die Bank an. Es eilt nicht.', 'Call the bank. There is no hurry.', 'Ruf klare an. Milch kaufen.', 'Ruf klare an. Es reicht morgen.',
    'Ruf klare Kunden an. Es eilt nicht.', 'Ich will klare anrufen. Es eilt nicht.', 'Called Claire. It was about the offer.', 'Klare Sache. Es eilt nicht.',
  ]) for (const want of ['task', 'note'] as const) assert.deepEqual(names(await hear(words, want)), ['note'], `${words} ${want}`);
});

test('what is a task stays one', async () => {
  for (const words of [
    'Call Thomas.  Buy milk.', 'Call Thomas. There is no hurry. Buy milk.', 'Ruf Thomas an. Die Fliesen bestellen.', 'Ruf Thomas an. Das Boot putzen.',
    'Call Thomas back tomorrow and send him the offer.', 'Call Thomas. There is no hurry, tomorrow is fine.', 'Call Thomas. It is fine to do it tomorrow.', 'Ruf Thomas an. Es reicht morgen.',
    'I have to call Thomas. There is no hurry.', 'I will call Thomas. There is no hurry.', 'Ich will Thomas anrufen. Es eilt nicht.', 'Remind me to call Thomas. There is no hurry.',
    'Called Thomas. It was about the offer.', 'Call Thomas and Clara. There is no hurry.', 'Call Thomas. That is not needed.', 'Ruf Thomas an. Das kann warten.', 'Ruf Thomas an. Das mit den Fliesen klären.',
    'Meeting with Thomas. It is about the offer.', 'The call with Thomas. It is about the offer.', 'Call Thomas about the tiles. There is no hurry.', 'Thomas angerufen.',
  ]) for (const want of ['task', 'note'] as const) assert.deepEqual(names(await hear(words, want)), ['note'], `${words} ${want}`);
  const words = 'Call Thomas. There is no hurry, it is about the offer.';
  assert.deepEqual(names(await hear(words, 'task', { at: Date.parse('2026-12-29T09:00:00Z') })), ['note'], 'a time was heard');
  assert.notEqual((await hear(words, 'task', {}, { amid: true })).kind, 'ask', 'in the middle of a dictation');
  assert.notEqual((await hear(words, 'task', {}, { places: false })).kind, 'ask', 'an older phone could not give the words back');
});

test('it asks at an open look too, when more may still come: the phone posts a note after five quiet seconds and does not look again', async () => {
  for (const done of [undefined, false, true]) for (const final of [false, true]) {
    const heard = async (words: string, want: Want) => names(await hear(words, want, { done }, { final }));
    for (const want of ['task', 'note'] as const) assert.deepEqual(await heard('Cole Thomas. There is no hurry. It is about the offer.', want), ['call', 'Thomas'], `${want} ${done} ${final}`);
    assert.deepEqual(await heard('Ruft Thomas an. Nee, der wartet schon.', 'stop'), ['call', 'Thomas'], `stop ${done} ${final}`);
    for (const words of ['Gruft Thomas an. Nee, der schläft schon.', 'Ruft Thomas an. Nein, lass es.', 'Call Thomas. No, don\'t.', 'Call Thomas. No, wait.']) assert.deepEqual(await heard(words, 'stop'), ['stop'], `${words} ${done} ${final}`);
    for (const words of ['Call Thomas. There is no hurry. Buy milk.', 'I have to call Thomas. There is no hurry.', 'Call Thomas. There is no hurry, tomorrow is fine.']) assert.notEqual((await heard(words, 'task'))[0], 'call', words);
  }
});

test('a "call" that went with the bent wake name: a name and only what it is about is no message', async () => {
  for (const final of [false, true]) for (const done of [false, true]) {
    const told = (words: string, called: string) => hear(words, 'tell', { called, done }, { final });
    for (const words of ['Thomas. It is about the offer.', 'Thomas, it’s about the offer.', 'Thomas. Es geht um das Angebot.', 'Thomas an. Es geht um das Angebot.']) {
      const result = await told(words, 'Hey orr');
      assert.deepEqual([...names(result), result.kind === 'ask' && result.text], ['call', 'Thomas', words]);
    }
    const whole = await hear('Hey orr, Thomas. It is about the offer.', 'tell', { called: 'Hey orr', meant: 'yes', done }, { final, doubt: true });
    assert.deepEqual([...names(whole), whole.kind === 'ask' && whole.text], ['call', 'Thomas', 'Thomas. It is about the offer.']);
    const stays = async (words: string, called = 'Hey orr') => {
      const result = await told(words, called);
      assert.deepEqual([result.kind, result.kind === 'note' && result.to?.name], ['note', 'Thomas'], `${words} ${called}`);
    };
    await stays('Thomas. It is about the offer.', '');
    for (const words of ['Thomas. It is about the offer. It is urgent.', 'Thomas. The tiles are here.', 'Thomas. There is no hurry.', 'Thomas. He is waiting.', 'Thomas. It is about to rain.', 'An Thomas. Es geht um das Angebot.', 'Tell Thomas. It is about the offer.', 'Thomas please. It is about the offer.']) await stays(words);
  }
});

test('a name and a sentence to him, read as a call, asks: nobody said "call"', async () => {
  for (const final of [false, true]) for (const [words, all, more] of [
    ['Thomas. It is about the offer, can you send it to me again?', 'Thomas. It is about the offer, can you send it to me again?', {}],
    ['Hey orr, Thomas. It is about the offer, can you send it to me again?', 'Thomas. It is about the offer, can you send it to me again?', { called: 'Hey orr', meant: 'yes' }],
    ['Thomas, kannst du mir das Angebot für die Fliesen noch einmal schicken?', 'Thomas, kannst du mir das Angebot für die Fliesen noch einmal schicken?', {}],
  ] as const) {
    const result = await hear(words, 'call', more, { final, doubt: 'called' in more });
    assert.deepEqual([...names(result), result.kind === 'ask' && result.text], ['call', 'Thomas', all], words);
  }
  for (const words of ['Okay. I want the voice of Thomas in my ear about the offer and the tiles.', 'Thomas brauche ich jetzt dringend persönlich am Apparat, wegen der Fliesen im Bad.', 'Call Thomas. It is about the offer, can he send it to me again?', 'Thomas anrufen. Es geht um das Angebot für die Fliesen.'])
    assert.deepEqual(names(await hear(words, 'call')), ['call'], words);
});

test('it answers an open question too, and words that wait for one stay', async () => {
  const asked = (action: 'call' | 'tell', text: string) => ({ asked: { action, text, among: ['thomas', 'clara'], chatRefs: ['proof:thomas', 'proof:clara'], names: ['Thomas', 'Clara'] } }) as Partial<SpokenInput>;
  for (const want of ['task', 'note'] as const) {
    assert.deepEqual(names(await hear('Call Thomas. There is no hurry.', want, {}, asked('call', ''))), ['call', 'Thomas'], want);
    const kept = await hear('Call Thomas. There is no hurry.', want, {}, asked('tell', 'The tiles are here.'));
    assert.match('text' in kept ? String(kept.text) : '', /The tiles are here\./, want);
  }
});

test('a "Nee," with a reason to call behind it asks, and never rings by itself', async () => {
  for (const words of ['Ruft Thomas an. Nee, der wartet schon.', 'Ruf Thomas an. Nein, er wartet schon.', 'Call Thomas. No, he is waiting.', 'Call Thomas. No, it is urgent.', 'Ruf Thomas an. Nee, es geht um das Angebot.'])
    for (const want of ['call', 'task', 'stop'] as const) for (const back of [true, false]) assert.deepEqual(names(await hear(words, want, {}, {}, back)), ['call', 'Thomas'], `${words} ${want} ${back}`);
  assert.deepEqual(names(await hear('Ruf Thomas an. Ne, der wartet schon.', 'stop')), ['call', 'Thomas']);
  assert.deepEqual(names(await hear('Call Thomas. He is waiting.', 'stop')), ['call', 'Thomas']);
  for (const words of ['Call Thomas. He is asleep.', 'Call Thomas. No. He is waiting.', 'Ruf Thomas an. Nein. Der wartet schon.']) assert.deepEqual(names(await hear(words, 'stop')), ['stop'], words);
});

test('a real no still ends the call without a question', async () => {
  for (const words of [
    'Ruf Thomas an. Nein, lass es.', 'Ruf Thomas an. Nee, das ist falsch.', 'Ruf Thomas an. Nee, das reicht nicht.', 'Ruf Thomas an. Nein.', 'Ruf Thomas an. Nee, Milch kaufen.', 'Ruf Thomas an. Nee, die Fliesen bestellen.',
    'Call Thomas. No, don\'t.', 'Call Thomas. No, forget it.', 'Call Thomas. No, buy milk.', 'Call Thomas. No, that is wrong.', 'Call Thomas. No, that isn\'t needed.', 'Call Thomas. No, it\'s fine.', 'Call Thomas. No, that is okay.', 'Ruf Thomas an. Nee, das passt schon.', 'Ruf Thomas an. Nee, es ist egal.', 'Ruf Thomas an. Nee, das kann warten.', 'Call Thomas. Never mind. There is no hurry.',
    'Call Thomas. No, there is no hurry.', 'Call Thomas. No, it is not urgent.', 'Ruf Thomas an. Nee, es eilt nicht.', 'Call Thomas. No, she is asleep.', 'Ruf Thomas an. Nee, der schläft schon.', 'Call Thomas. No, it is too late.', 'Call Thomas. No, he is about to leave.',
  ]) for (const want of ['call', 'task', 'stop'] as const) for (const back of [true, false]) {
    const { kind } = await hear(words, want, {}, {}, back);
    assert.ok(kind !== 'call' && kind !== 'ask', `${words} ${want} ${back}: ${kind}`);
  }
  for (const words of ['Call Thomas. No, wait.', 'Ruf Thomas an. Nein, warte.', 'Call Thomas. No, wait, he is waiting.']) for (const back of [true, false])
    assert.notEqual((await hear(words, 'call', {}, {}, back)).kind, 'call', words);
});

test('which remarks behind an order are asides', () => {
  for (const piece of ['There is no hurry.', 'there’s no rush', 'He’s waiting.', 'They’re at the office.', 'She wants to know.', 'It is not so urgent.', 'No hurry.', 'Es ist nicht dringend.', 'Er weiß Bescheid.', 'Sie soll es wissen.', 'Eilt nicht.'])
    assert.ok(aside(piece), piece);
  for (const piece of ['', 'Buy milk.', 'There were tiles.', 'It isn’t needed.', 'It is not him.', 'That’s enough.', 'Es war dringend.', 'Er ist nicht da.', 'Der Rest morgen.', 'Die Fliesen bestellen.', 'Das mit den Fliesen klären.', 'Send him the offer.', 'No.', 'Theresa is waiting.'])
    assert.ok(!aside(piece), piece);
  for (const piece of ['He is waiting.', 'Der erwartet dich.', 'It’s about the offer.', 'Es eilt.', 'It is urgent.', 'Es ist dringend.']) assert.ok(reasonToCall(piece), piece);
  for (const piece of ['', 'There is no hurry.', 'It is not so urgent.', 'Es ist nicht dringend.', 'Es eilt nicht.', 'He is about to leave.', 'Er wartet nicht.', 'Waiting.']) assert.ok(!reasonToCall(piece), piece);
});
