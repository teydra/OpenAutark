// Orders and answers whose known name stands for somebody else ("Call Hanna's brother"), and orders that hold themselves back at their end
// ("…, but don't send it yet"): runtime/calls/spoken-whose.ts, through spokenCommand as a phone uses it.
// Owns: these assertions only. Never: a real model (the reading is a fake that is sure of the known name, the case that rang the wrong person), a call or a message.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpokenAsk } from '../../../src/shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import type { ReadingAsk, SpokenReading, Want } from '../../../src/runtime/calls/spoken-reading.ts';

const chat = (id: string, title: string, agents: string[], settings: object = {}) => ({
  id, title, displayTitle: title, settings, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))],
}) as unknown as ConversationSummary;
const chats = [chat('c-thomas', 'Thomas', ['thomas']), chat('c-meyer', 'Anna Meyer', ['anna']), chat('c-hanna', 'Hanna', ['hanna']), chat('c-paul', 'Paul', ['paul']), chat('c-lea', 'Lea Brandt', ['lea']), chat('c-dev', 'Programmers', ['otto', 'mia'])];
const s = {
  chats: { send: () => { throw new Error('nothing is posted'); } },
  tasks: { list: () => [], todos: () => [] },
  clock: { now: () => Date.parse('2026-12-22T20:40:00Z') },
  log: { warn: (_line: string, data: { error: string }) => { throw new Error(data.error); } },
} as never;

/** The words at the last look (or at a pause), read as this wish for this name. */
async function read(words: string, want: Want, name?: string, final = true, among = chats, asked?: SpokenAsk, running: ReadonlySet<string> = new Set()) {
  const model = async (ask: ReadingAsk): Promise<SpokenReading> => {
    const place = ask.places.find((one) => one.name === name);
    if (name && !place) throw new Error(`not in the list: ${name}`);
    return { want, sure: 0.95, ...(place ? { place } : {}) };
  };
  return spokenCommand(s, { words, places: true, tasksDestination: true, final, ...(asked ? { asked } : {}) }, among, running, model);
}
/** Each line is read as a call or a message for the name ahead of it. */
async function rows(want: 'call' | 'tell', kind: string, list: Record<string, readonly string[]>) {
  for (const [name, lines] of Object.entries(list)) for (const words of lines) {
    const said = await read(words, want, name);
    assert.equal(said.kind, kind, `${words}: ${JSON.stringify(said)}`);
    if (said.kind === 'call') assert.equal(said.name, name, words);
    if (said.kind === 'note') assert.deepEqual([said.to?.name, said.text], [name, words], words);
    if (said.kind === 'request') assert.equal(said.text, words, 'every word stays');
    if (said.kind === 'ask') assert.deepEqual([said.action, said.among.map((one) => one.name), said.text], [want, [name], words], words);
  }
}

test('"Call Hanna\'s brother" does not ring Hanna: a known name that stands for somebody else is asked about', async () => {
  await rows('call', 'ask', {
    Hanna: [
      'Call Hanna\'s brother', 'Call Hanna’s brother', 'Call Hannas brother', 'Ruf Hannas Bruder an', 'Ruf Hannas Büro an', 'Call my friend Hanna\'s boss', 'Kannst du bitte Hannas Schwester anrufen?', 'Ich möchte mit Hannas Chefin sprechen',
      'Ruf Hannas Zahnarzt an', 'Call Hanna\'s landlord', 'Call Hannas landlord', // no word for family or work: it stands right behind the order
      'Ruf den Bruder von Hanna an', 'Ruf bitte mal den Chef von der Hanna an', 'Call the brother of Hanna', 'Ruf den Vermieter von Hanna an', 'Llama al hermano de Hanna', 'Appelle le frère de Hanna', 'Chiama il fratello di Hanna',
      'Ich möchte mit dem Bruder von Hanna sprechen', 'Ruf den Bruder von Hanna an, Hanna ist krank',
      'Ruf Hanna ihren Bruder an',
      'Call Hanna Smith', 'Ruf Hanna Schmidt an', 'Call Hanna Meyer', 'Ruf meine Kollegin Hanna Schmidt an', 'Hanna Schmidt anrufen',
      'Call Hanna. No, call Hanna\'s brother.',
    ],
    Thomas: ['Call Thomas\'s wife', 'Call Thomas’ brother', 'Ruf Thomas Frau an', 'Ruf die Frau von Thomas an', 'Ruf Thomas seine Frau an'],
    'Lea Brandt': ['Call Lea Smith'],
  });
  assert.equal((await read('Call Hanna\'s brother', 'call', 'Hanna', false)).kind, 'ask', 'nor at a pause');
});

test('"Tell Hanna\'s brother …" and "Tell Hanna Smith …" are not sent to Hanna unasked', async () => {
  await rows('tell', 'ask', {
    Hanna: [
      'Tell Hanna\'s brother I won\'t make it', 'Sag Hannas Bruder, dass ich später komme', 'Write to Hanna\'s mother that I am late', 'Let Hanna\'s landlord know that the heating is off',
      'Sag dem Bruder von Hanna, dass ich später komme', 'Dile al hermano de Hanna que ya voy',
      'Tell Hanna Smith the tiles are here', 'Sag Hanna Schmidt, dass die Fliesen da sind', 'Let Hanna Smith know that the tiles are here', 'Kannst du Hanna Schmidt sagen, dass die Fliesen da sind',
    ],
    Thomas: ['Sag Thomas seiner Frau, dass ich komme'],
  });
});

test('what is hers, what she is told and who is only mentioned still go to her at once', async () => {
  await rows('call', 'call', {
    Hanna: [
      'Call Hanna now please', 'Hanna\'s here, call her', 'Hanna’s sick, call her', 'Call Hanna about the tiles', 'Call Hanna Monday', 'Call Hanna I need her', 'Call my sister Hanna', 'Ruf mal bei Hanna an', 'Ruf Hanna wegen der Fliesen an',
      'Call Hanna\'s mobile', 'Call Hanna\'s new number', 'Ruf Hannas Diensthandy an', 'Ruf die Nummer von Hanna an', 'Ruf Hanna Zuhause an', 'Ruf Hanna Mobil an', 'Ruf das Handy von Hanna an',
      'Hanna\'s brother is here. Call Hanna.', 'Call Hanna\'s brother. No, call Hanna.', 'Der Termin von Hanna ist morgen, ruf sie an',
      'Call Hannas please', 'Call Hannas about the tiles', 'Call Hannas. Tiles are here.', // her name, heard with an s
      'Call Hanna Tell her I am late', // the mark was not heard
    ],
    Thomas: [
      'Ruf den Thomas bitte an', 'Ruf Thomas an, seine Frau ist krank', 'Ruf Thomas an und sag ihm, ich komme, aber nicht heute',
      'Call Thomas. Family is here.', 'Call Thomas, his wife is ill', 'Appelle Thomas pas de presse', 'Llama a Thomas más tarde', // a mark ends his name, and "pas" is no "pa"
    ],
    'Lea Brandt': ['Call Lea', 'Ruf die Lea Brandt an', 'Call Lea Brant'],
  });
  await rows('tell', 'note', {
    Hanna: [
      'Tell Hanna the tiles come on Monday', 'Tell Hanna Smith is ill', 'Tell Hanna Monday the tiles come', 'Tell Hanna Tomorrow the tiles come', 'Tell Hanna mom is here', 'Sag Hanna Mama ist da', 'Tell Hanna Paul is ill', 'Tell Hanna Paul the plumber is here', 'Tell Hanna dinner\'s ready', 'Sag Hanna Danke, dass du da warst', 'Sag Hanna Entschuldigung, dass ich zu spät bin',
      'Tell Hanna her brother called', 'Sag Hanna, ihre Mutter ist krank', 'Tell Hanna I met Hanna\'s brother', 'Tell Hanna Thomas\'s brother called', 'Schick Hanna die Nummer von Thomas', 'Remind Hanna of Thomas\'s birthday',
    ],
    Thomas: ['Tell Thomas the tiles are here', 'Sag Thomas, der Bruder von Hanna hat angerufen', 'Schick Thomas die Adresse von Hanna'],
  });
  const among = [...chats, chat('c-room', 'Hanna\'s room', [], { room: true })];
  const joined = await read('Join Hanna\'s room', 'join', 'Hanna\'s room', true, among);
  assert.ok(joined.kind === 'join' && joined.name === 'Hanna\'s room');
});

test('"…, but don\'t send it yet" keeps the words and sends nothing; where it may be meant for her, it is asked', async () => {
  await rows('tell', 'request', { Hanna: [
    'Tell Hanna the key is outside but don\'t send it yet', 'Tell Hanna the key is outside. No, don’t send it.', 'Sag Hanna, der Schlüssel liegt draußen, aber schick es noch nicht ab', 'Schreib Hanna, dass ich komme, aber schick die Nachricht noch nicht ab',
    'Sag Hanna den Code, aber nicht abschicken', 'Tell Hanna the key is outside. Wait a second.', 'Sag Hanna, der Schlüssel liegt draußen. Moment noch.',
  ] });
  await rows('tell', 'ask', { Hanna: [
    'Tell Hanna the parcel is wrong, don\'t send it', 'Tell Hanna the key is outside and don\'t send it yet', 'Sag Hanna, sie soll es unterschreiben, aber nicht abschicken', 'Tell Hanna to sign it but not send it',
  ] });
  await rows('tell', 'note', { Hanna: [
    'Tell Hanna don\'t send it yet', 'Sag Hanna, nicht abschicken', 'Tell Hanna don\'t send the parcel', 'Sag Hanna, sie soll das Paket nicht abschicken', 'Tell Hanna I won\'t send it yet', 'Tell Hanna wait a second', 'Sag Hanna, sie soll kurz warten', 'Sag Hanna, noch nicht',
  ] });
  assert.equal((await read('Tell Hanna the key is outside but don\'t send it yet', 'tell', 'Hanna', false)).kind, 'more', 'at a pause it listens on');
});

test('"…, but don\'t send it yet" that the model takes for a stop keeps the words, too; a plain stop stays one', async () => {
  for (const words of ['Sag Hanna, der Schlüssel liegt draußen, aber schick es noch nicht ab.', 'Tell Hanna the key is outside, but don\'t send it yet.', 'Tell Hanna the key is outside. Wait a second.']) {
    assert.deepEqual(await read(words, 'stop'), { kind: 'request', text: words });
    assert.equal((await read(words, 'stop', undefined, false)).kind, 'more', 'at a pause it listens on');
  }
  const asked: SpokenAsk = { action: 'tell', among: ['c-paul'], text: 'The tiles are here.' }, words = 'Tell Hanna the key is outside, but don\'t send it yet.';
  assert.deepEqual(await read(words, 'stop', undefined, true, chats, asked), { kind: 'request', text: `The tiles are here. ${words}` });
  for (const one of ['Ach nein, schick es nicht ab.', 'Don\'t send it yet.', 'Ruf Hanna an. Warte mal.', 'Tell Hanna the key is outside. Stop.', 'Tell Hanna the key is outside. Forget it.']) {
    assert.equal((await read(one, 'stop')).kind, 'stop', one);
  }
  assert.deepEqual(await read('Don\'t send it yet.', 'stop', undefined, true, chats, asked), { kind: 'stop' }, 'the waiting message stays with the phone');
});

test('"Call Hanna, but not yet" rings nobody, and "No, I mean Paul" is asked, not rung', async () => {
  await rows('call', 'request', { Hanna: ['Ruf Hanna an, aber noch nicht jetzt', 'Ruf Hanna an, aber nicht heute', 'Call Hanna but not yet', 'Call Hanna. Not yet.', 'Call Hanna but don\'t ring her yet', 'Call Hanna. Wait a second.', 'Ruf Hanna an, warte mal', 'Ruf Hanna an, es geht um die Fliesen. Warte mal.'] });
  await rows('call', 'call', { Hanna: ['Ruf Hanna an. Nun klappt es, warte.'] });
  assert.equal((await read('Ruf Hanna an, aber noch nicht jetzt', 'call', 'Hanna', false)).kind, 'more');
  for (const words of ['Call Hanna. No, I mean Paul.', 'Ruf Hanna an. Nein, ich meine Paul.']) for (const name of ['Hanna', 'Paul']) {
    assert.equal((await read(words, 'call', name)).kind, 'ask', `${words} read as ${name}`);
  }
});

test('the same in an answer: "No, Hanna\'s brother" neither rings Hanna nor sends her the old message', async () => {
  const old = 'Tell Thomas the tiles are here', about = (action: 'call' | 'tell', ...among: string[]): SpokenAsk => ({ action, among, ...(action === 'tell' ? { text: old } : {}) });
  const thomas = about('tell', 'c-thomas'), whom = about('tell'), hanna = about('tell', 'c-hanna'), call = about('call', 'c-thomas'), callHanna = about('call', 'c-hanna');
  const say = (asked: SpokenAsk, want: Want, words: string, final = true) => read(words, want, 'Hanna', final, chats, asked);
  for (const [asked, action, words] of [
    [thomas, 'call', 'No, call Hanna\'s brother'], [thomas, 'call', 'Nein, ruf Hannas Bruder an'], [thomas, 'call', 'No, call Hanna Smith'], [hanna, 'call', 'No, call Hanna\'s brother'],
    [thomas, 'tell', 'Nein, an Hannas Bruder'], [thomas, 'tell', 'No, to Hanna Smith'], [thomas, 'tell', 'No, tell Hanna Smith'],
    [whom, 'tell', 'Hanna\'s brother'], [whom, 'tell', 'To Hanna\'s brother'], [whom, 'tell', 'An Hannas Bruder'], [whom, 'tell', 'Hanna Smith'], [whom, 'tell', 'Hanna\'s landlord'],
    [call, 'call', 'No, Hanna\'s brother'], [call, 'call', 'No, call Hanna\'s brother'], [call, 'call', 'Nein, Hannas Bruder'], [call, 'call', 'No, Hanna\'s landlord'], [call, 'call', 'No, Hanna Smith'],
    [about('call', 'c-hanna', 'c-paul'), 'call', 'Hanna\'s brother'],
  ] as [SpokenAsk, 'call' | 'tell', string][]) {
    const said = await say(asked, action, words);
    assert.ok(said.kind === 'ask' && said.byModel, `${words}: ${JSON.stringify(said)}`);
    assert.deepEqual([said.action, said.among.map((one) => one.name), said.text], [action, ['Hanna'], asked.text ? `${old} ${words}` : words], words);
  }
  const fresh = 'No, tell Hanna Smith the tiles come tomorrow', own = await say(thomas, 'tell', fresh);
  assert.ok(own.kind === 'ask' && own.text === fresh, 'a message of its own leaves the old one out');
  for (const [asked, want, words] of [[callHanna, 'call', 'Hanna\'s brother'], [hanna, 'tell', 'To Hanna\'s brother'], [thomas, 'call', 'No, call Hanna, but not yet']] as [SpokenAsk, Want, string][]) {
    const said = await say(asked, want, words);
    assert.ok(said.kind === 'request' && said.text === (asked.text ? `${old} ${words}` : words), `not asked about her twice, and every word stays: ${JSON.stringify(said)}`);
    assert.equal((await say(asked, want, words, false)).kind, 'more', words);
  }
  for (const words of ['No, Hanna', 'Nein, ruf Hanna an', 'No, Hanna\'s phone', 'No, my sister Hanna', 'No, Hanna\'s flowers are here, call her']) assert.equal((await say(call, 'call', words)).kind, 'call', words);
  for (const words of ['Yes, Hanna', 'Yes, Hanna Smith', 'Yes, her brother is ill']) assert.equal((await say(callHanna, 'call', words)).kind, 'call', words);
  for (const [asked, words] of [[whom, 'Hanna'], [whom, 'An Hanna'], [whom, 'Hannas'], [whom, 'Hanna Danke'], [hanna, 'Yes, Hanna Smith'], [hanna, 'Yes, to Hanna Smith'], [thomas, 'No, tell Hanna']] as [SpokenAsk, string][]) {
    const said = await say(asked, 'tell', words);
    assert.ok(said.kind === 'send' && said.to?.name === 'Hanna' && said.text === old, `${words}: ${JSON.stringify(said)}`);
  }
  assert.equal((await say(thomas, 'tell', 'No, tell Hanna her brother called')).kind, 'note');
});

test('while Hanna is in a call, "Call Hanna\'s brother" does not join it', async () => {
  const say = (words: string, want: Want, asked?: SpokenAsk) => read(words, want, 'Hanna', true, chats, asked, new Set(['c-hanna']));
  for (const said of [await say('Call Hanna\'s brother', 'call'), await say('Join Hanna\'s brother\'s call', 'join'), await say('No, Hanna\'s brother', 'call', { action: 'call', among: ['c-thomas'] })]) assert.ok(said.kind === 'ask' && said.action === 'join', JSON.stringify(said));
  for (const [words, want] of [['Call Hanna', 'call'], ['Join Hanna\'s call', 'join']] as const) assert.equal((await say(words, want)).kind, want, words);
});

test('a quoted order rings nobody and posts nothing, however the model reads it', async () => {
  const words = 'Auf dem Zettel am Kühlschrank stand nur eine Zeile. Ruf Thomas an.';
  for (const [want, name] of [['request'], ['call', 'Thomas'], ['note'], ['task']] as [Want, string?][]) {
    const said = await read(words, want, name);
    assert.ok(said.kind === 'request' && said.text === words, `${want}: ${JSON.stringify(said)}`);
    assert.equal((await read(words, want, name, false)).kind, 'more', want);
  }
});
