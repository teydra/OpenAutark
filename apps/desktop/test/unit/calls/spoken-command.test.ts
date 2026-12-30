// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026; runtime/calls/spoken-command.ts): call, join, send, stop,
// a question back, or listen on – German and English, as a recognizer writes them, with names that sound alike.
// Owns: these assertions only. Never: a real model (the reading is a fake; test/live/spoken-reading-eval.ts measures a real one), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import type { ReadingAsk, SpokenReading, Want } from '../../../src/runtime/calls/spoken-reading.ts';
import { bareOrder, tailOf } from '../../../src/runtime/calls/spoken-closing.ts';
import { ended, nearlyEnded, soundOf } from '../../../src/runtime/calls/spoken-words.ts';
import { END_WORD } from '../../../src/shared/model/call-spoken.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { OWNER, rpcFixture, s1Table, TestClient } from '../rpc/s1-helpers.ts';

const chat = (id: string, title: string, agents: string[], extra: Partial<ConversationSummary> = {}) => ({
  id, title, displayTitle: title, settings: {}, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))],
  ...extra,
}) as unknown as ConversationSummary;
const room = (id: string, title: string) => chat(id, title, [], { settings: { room: true } } as Partial<ConversationSummary>);

const chats = [
  chat('c-thomas', 'Thomas', ['thomas']),
  chat('c-meyer', 'Anna Meyer', ['anna-1']),
  chat('c-maier', 'Anna Maier', ['anna-2']),
  chat('c-hanna', 'Hanna', ['hanna']),
  chat('c-dev', 'Programmers', ['otto', 'mia', 'lena']),
  room('c-blue', 'Blue room'),
  room('c-daily', 'Daily standup'),
  room('c-monday', 'Montagsrunde'),
];

const NOW = Date.parse('2026-12-22T20:40:00Z');
const tasks = [{ id: 't-phone', title: 'Phone: the second screen goes black', assigneeId: 'otto', updatedAt: 2 }, { id: 't-own', title: 'Fetch the parcel', assigneeId: 'per_12345678', updatedAt: 1 }];
const s = {
  chats: { send: () => { throw new Error('nothing is posted'); } },
  tasks: { list: () => tasks.slice(0, 1), todos: () => tasks.slice(1) },
  clock: { now: () => NOW },
  log: { warn: (_line: string, data: { error: string }) => { throw new Error(data.error); } },
} as never;

type Model = (ask: ReadingAsk) => Promise<SpokenReading | undefined>;
/** A model that must not be asked. */
const nobody: Model = async (ask) => { throw new Error(`no model needed: ${ask.words}`); };
/** No model answers now. */
const none: Model = async () => undefined;
/** The model reads this wish, for the place of this name. */
const says = (want: Want, name?: string, extra: { sure?: number; second?: string; at?: number; back?: SpokenReading['back'] } = {}): Model => async (ask) => {
  const placeOf = (which?: string) => { const place = ask.places.find((one) => one.name === which); if (which && !place) throw new Error(`not in the list: ${which}`); return place; };
  const place = placeOf(name), second = placeOf(extra.second);
  return { want, sure: extra.sure ?? 0.95, ...(place ? { place } : {}), ...(second ? { second } : {}), ...(extra.at ? { at: extra.at } : {}), ...(extra.back ? { back: extra.back } : {}) };
};
/** The pieces that belong to an order taken back, the last ones of the words. */
const taken = (...texts: string[]): SpokenReading['back'] => texts.map((text, n) => ({ at: texts.length - n, text }));
const read = (input: SpokenInput | string, model: Model = nobody, running: string[] = [], among = chats) =>
  spokenCommand(s, typeof input === 'string' ? { words: input } : input, among, new Set(running), model);
const MEYER = { conversationId: 'c-meyer', name: 'Anna Meyer' }, MAIER = { conversationId: 'c-maier', name: 'Anna Maier' };

test('a name said with nothing else around it is called at the first pause, without a model – German and English', async () => {
  for (const words of ['Call Thomas.', 'call Tomas', 'Please call Thomas now', 'Ruf Thomas an', 'Ruft Thomas an.', 'Ruf bitte mal Thomas an.', 'Ich möchte Thomas anrufen', 'Kannst du Thomas anrufen?', 'I want to talk to Thomas', 'Ich will mit Thomas sprechen.']) {
    assert.deepEqual(await read(words), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, words);
  }
});

test('spoken calls and joins keep the selected chat reference, including a model pick', async () => {
  const targets = [
    chat('1.1.1', 'Thomas', ['thomas'], { chatRef: 'ref-thomas' }),
    chat('1.1.2', 'Programmers', ['otto', 'mia'], { chatRef: 'ref-dev' }),
    { ...room('1.1.3', 'Blue room'), chatRef: 'ref-blue' },
  ];
  assert.deepEqual(await read('Call Thomas.', nobody, [], targets), { kind: 'call', conversationId: '1.1.1', chatRef: 'ref-thomas', name: 'Thomas' });
  assert.deepEqual(await read('Join the blue room', nobody, [], targets), { kind: 'join', conversationId: '1.1.3', chatRef: 'ref-blue', name: 'Blue room' });
  assert.deepEqual(await read('Ruf die Entwickler an', says('call', 'Programmers'), [], targets), { kind: 'call', conversationId: '1.1.2', chatRef: 'ref-dev', name: 'Programmers' });
});

test('a meeting is joined by its name, or by "the meeting" when one runs', async () => {
  for (const words of ['Join meeting Blue Room', 'Join the blue room', 'Tritt dem Meeting Blue Room bei']) {
    assert.deepEqual(await read(words), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' }, words);
  }
  assert.deepEqual(await read('Join the Daily Standup.'), { kind: 'join', conversationId: 'c-daily', name: 'Daily standup' });
  assert.deepEqual(await read('Join the meeting', undefined, ['c-dev']), { kind: 'join', conversationId: 'c-dev', name: 'Programmers' });
  assert.deepEqual(await read('Join the meeting'), { kind: 'more' }, 'the name may still come');
});

test('the question about a call with a topic follows the chat, not its old number', async () => {
  const first = chat('1.1.1', 'Thomas', ['thomas'], { chatRef: 'original' });
  const moved = { ...first, id: '1.1.3' }, replacement = { ...first, chatRef: 'other' };
  for (const words of ['Ruf Thomas an und sag ihm, die Fliesen kommen am Montag.', 'Call Thomas and tell him the tiles come on Monday.']) {
    const question = await read({ words, places: true, final: true }, says('tell', 'Thomas'), [], [first]);
    assert.ok(question.kind === 'ask' && question.action === 'call');
    assert.deepEqual(question.among, [{ conversationId: first.id, name: first.title, chatRef: first.chatRef }]);
    assert.equal(question.text, words);
    const asked = {
      action: question.action, text: question.text, among: question.among.map((one) => one.conversationId),
      chatRefs: question.among.map((one) => one.chatRef!), names: question.among.map((one) => one.name),
    };
    const reply = { words: 'Yes', asked, places: true, final: true };
    assert.deepEqual(await read(reply, nobody, [], [replacement, moved]),
      { kind: 'call', conversationId: moved.id, name: moved.title, chatRef: first.chatRef, text: words });
    assert.equal((await read(reply, nobody, [], [replacement])).kind, 'request');
  }
});

test('a yes to a question about two people asks it again, and is no message of its own', async () => {
  const people = [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-thomas', name: 'Thomas' }], among = people.map((one) => one.conversationId);
  for (const words of ['Ja.', 'Yes.', 'Ja, bitte.']) for (const asked of [{ action: 'call' as const, among }, { action: 'tell' as const, among, text: 'The tiles come on Monday' }]) {
    assert.deepEqual(await read({ words, asked, places: true, final: true }, nobody), { kind: 'ask', action: asked.action, among: people, ...('text' in asked ? { text: asked.text } : {}) }, words);
    assert.deepEqual(await read({ words, asked, places: true }, nobody), { kind: 'more' }, 'and it may go on: which one');
  }
  assert.equal((await read({ words: 'Ja, Hanna.', asked: { action: 'call', among }, places: true, final: true }, nobody)).kind, 'call', 'with a name it says which');
});

test('names that sound alike are asked back, never guessed; one that only looks close is not', async () => {
  assert.equal(soundOf('Maier'), soundOf('Meyer'));
  assert.equal(soundOf('Thomas'), soundOf('Tomas'));
  assert.notEqual(soundOf('Anna'), soundOf('Hanna'));
  for (const words of ['Call Anna Meier', 'Ruf Anna an']) {
    assert.deepEqual(await read(words), { kind: 'ask', action: 'call', among: [MEYER, MAIER] }, words);
  }
  for (const words of ['Ruf die Anna Maier an.', 'Die Anna Maier, ruf sie jetzt an.']) { // the model is sure of the one it reads; which was said, nobody can hear
    const got = await read(words, says('call', 'Anna Maier', { sure: 0.99 }));
    assert.ok(got.kind === 'ask' && got.action === 'call', words);
    assert.deepEqual(got.among.map((one) => one.conversationId).sort(), ['c-maier', 'c-meyer'], words);
  }
  for (const sure of [0.55, 0.99]) { // only the first name was said, and the model picks one of the two
    assert.deepEqual(await read('Can you ruf mal Anna an, I need to talk to her.', says('call', 'Anna Meyer', { sure })), { kind: 'ask', action: 'call', among: [MEYER, MAIER] }, String(sure));
  }
  assert.deepEqual(await read('Call Hanna'), { kind: 'call', conversationId: 'c-hanna', name: 'Hanna' });
  const more = [...chats, chat('c-project', 'Projekt Thomas', ['otto', 'mia']), chat('c-berger', 'Paul Berger', ['paul'])];
  assert.deepEqual(await read('Ruf Thomas an', nobody, [], more), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, 'the end of another name does not get in the way');
  assert.deepEqual(await read('Ruf Berger an', nobody, [], more), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-berger', name: 'Paul Berger' }] }, 'only its end: asked, not called');
});

test('the answer to a question back: one of the names, which one, yes, no', async () => {
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'] };
  assert.deepEqual(await read({ words: 'The second one', asked }), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier' });
  assert.deepEqual(await read({ words: 'Die erste', asked }), { kind: 'call', conversationId: 'c-meyer', name: 'Anna Meyer' });
  assert.deepEqual(await read({ words: 'Nein, Thomas', asked }), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.deepEqual(await read({ words: 'Ja', asked: { action: 'join', among: ['c-blue'] } }), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' });
  assert.deepEqual(await read({ words: 'Nein.', asked }), { kind: 'stop' });
  assert.deepEqual(await read({ words: 'Anna', asked }, none), { kind: 'more' }, 'still both');
  const both = { kind: 'ask', action: 'call', among: [MEYER, MAIER] };
  assert.deepEqual(await read({ words: 'Anna Meyer.', asked: { action: 'call', among: [] }, final: true }), both, '"Call whom?" – a name two of them have');
  for (const words of ['Anna Meyer, the second one', 'Nein, die zweite', 'I mean the second one, please']) assert.deepEqual(await read({ words, asked }), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier' }, words);
});

test('an answer that says more than a name, a number or yes is read by the model, and rings nobody by itself', async () => {
  const both = { action: 'call' as const, among: ['c-meyer', 'c-maier'] }, one = { action: 'call' as const, among: ['c-thomas'] };
  const answers = [
    ...['nicht die erste', 'Not the first one', 'die zweite, aber erst morgen'].map((words) => ({ words, asked: both })),
    ...['Ja, aber nicht jetzt', 'Yes, but later', 'Nein, nicht Thomas', 'Not Thomas', 'No, Thomas', 'Bloß nicht Thomas anrufen'].map((words) => ({ words, asked: one })),
    ...['Nein, nicht Thomas', "Don't call Thomas", 'Thomas ist krank'].map((words) => ({ words, asked: both })),
  ];
  for (const { words, asked } of answers) {
    assert.deepEqual(await read({ words, asked }, none), { kind: 'more' }, `${words}: nothing is guessed without a model`);
    assert.deepEqual(await read({ words, asked }, says('stop')), { kind: 'stop' }, words);
  }
  assert.deepEqual(await read({ words: 'Not the first one', final: true, asked: both }, says('call', 'Anna Maier')), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier', byModel: true }, 'the model hears which one that leaves');
});

test('names that sound alike stay a question in the answer too, however sure the model is', async () => {
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'] };
  assert.deepEqual(await read({ words: 'Anna Meyer', asked }, says('call', 'Anna Maier')), { kind: 'more' }, 'it still names both');
  assert.deepEqual(await read({ words: 'the one who does the taxes', asked }, says('call', 'Anna Maier')), { kind: 'more' }, 'a description may go on');
  assert.deepEqual(await read({ words: 'the one who does the taxes', final: true, asked }, says('call', 'Anna Maier')), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier', byModel: true }, 'said to the end, it is hers');
  assert.deepEqual(await read({ words: 'La segunda', asked }, says('call', 'Anna Maier')), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier', byModel: true });
  assert.deepEqual(await read({ words: 'Quisiera hablar con Anna Meyer', asked: { action: 'call', among: [] } }, says('call', 'Anna Maier')), { kind: 'ask', action: 'call', among: [MAIER, MEYER], byModel: true }, 'whom? – one of two again');
});

test('an answer that is a wish of its own is read as one: who is to be told is not rung', async () => {
  const whom = { action: 'call' as const, among: [] }, words = 'Tell Hanna I am late';
  const questions: (string | undefined)[] = [];
  const tells: Model = async (ask) => { questions.push(ask.question?.text); return says('tell', 'Hanna')(ask); };
  assert.deepEqual(await read({ words, final: true, places: true, asked: whom }, tells), { kind: 'note', text: words, to: { kind: 'chat', id: 'c-hanna', name: 'Hanna' } });
  assert.deepEqual(questions, ['Call whom?', undefined], 'read once as the answer, once by itself');
  const at = Date.parse('2026-12-23T08:00:00Z');
  assert.deepEqual(await read({ words: 'Remind me tomorrow at nine to call Hanna', final: true, places: true, asked: whom }, says('task', undefined, { at })), { kind: 'note', text: 'Remind me tomorrow at nine to call Hanna', at });
  assert.deepEqual(await read({ words, final: true, places: true, asked: { ...whom, text: 'The offer is ready.' } }, says('tell', 'Hanna')), { kind: 'request', text: `The offer is ready. ${words}` }, 'with a dictation before the question nothing of either goes');
  for (const want of ['tell', 'add', 'talk', 'unfinished'] as const) {
    const said = await read({ words: 'Hanna, dinner is ready', final: true, asked: { action: 'call', among: ['c-thomas'] } }, says(want, want === 'tell' ? 'Hanna' : undefined));
    assert.notEqual(said.kind, 'call', want);
  }
});

test('an answer that wants somebody else is a call to them, or a meeting when it is a room', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' };
  assert.deepEqual(await read({ words: 'No, call Thomas instead', final: true, asked: { action: 'join', among: ['c-blue', 'c-daily'] } }, says('call', 'Thomas')), { kind: 'call', ...thomas, byModel: true });
  assert.deepEqual(await read({ words: 'Nein, Blue Room', asked: { action: 'call', among: ['c-thomas'] } }), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' });
  const tell = { action: 'tell' as const, among: ['c-meyer', 'c-maier'], text: 'Tell Anna the train is late' };
  assert.deepEqual(await read({ words: 'No, call Thomas instead', final: true, asked: tell }, says('call', 'Thomas')), { kind: 'call', ...thomas, text: tell.text }, 'the phone keeps the message as a draft');
  assert.deepEqual(await read({ words: 'the one who does the taxes', final: true, asked: tell }, says('tell', 'Anna Meyer')), { kind: 'send', text: tell.text, to: { kind: 'chat', id: 'c-meyer', name: 'Anna Meyer' }, byModel: true }, 'described, she gets it');
  assert.deepEqual(await read({ words: 'the second one', final: true, asked: tell }), { kind: 'send', text: tell.text, to: { kind: 'chat', id: 'c-maier', name: 'Anna Maier' } }, 'only whom was said');
});

test('"Send it to Thomas?" – an order with words of its own counts, not the old message under a new name', async () => {
  const text = 'Call Thomas about the tiles', thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  const chatOf = ({ conversationId: id, name }: typeof thomas) => ({ kind: 'chat', id, name });
  for (const among of [['c-thomas'], ['c-thomas', 'c-hanna']]) for (const final of [false, true]) {
    const asked = { action: 'tell' as const, among, text }, input = { places: true, final, asked };
    for (const [words, who] of [['Tell Hanna the tiles are here', hanna], ['Tell Thomas the tiles are here', thomas], ['No, tell Hanna the tiles are here', hanna], ['Sag Hanna, die Fliesen sind da.', hanna]] as const) {
      assert.deepEqual(await read({ ...input, words }, says('tell', who.name)), { kind: 'note', text: words, to: chatOf(who) }, words);
      assert.deepEqual(await read({ ...input, words }, none), final ? { kind: 'request', text: `${text} ${words}` } : { kind: 'more' }, `${words}: unread, nothing goes`);
    }
    assert.deepEqual(await read({ ...input, words: 'Call Hanna about the tiles' }, says('call', 'Hanna')), { kind: 'call', ...hanna, text: `${text} Call Hanna about the tiles`, byModel: true }, 'the new words stand beside the old message, and nothing is posted');
    // only whom, however it is said: the old message is still the one that goes, or stays beside the call
    for (const words of ['No, tell Hanna', 'Tell Hanna', 'Nein, sag es Hanna.', 'No, send it to Hanna please.', 'Tell Hanna too', 'Tell Hanna as well', 'Tell Hanna the same thing', 'Tell Hanna about that', 'Tell Hanna right away', 'Sag Hanna auch Bescheid', 'Tell Hanna from accounting', 'Send Hanna the message', 'Tell Hanna, the one with the taxes']) {
      const said = await read({ ...input, words }, says('tell', 'Hanna'));
      if (!final && among.length > 1 && said.kind === 'more') continue; // one of the two in a longer sentence: heard to its end
      assert.ok(said.kind === 'send' && said.text === text && said.to?.id === 'c-hanna', `${words}: ${JSON.stringify(said)}`);
    }
    const other = await read({ ...input, words: 'Tell Hanna instead of Thomas' }, says('tell', 'Hanna'));
    assert.ok(other.kind === 'more' ? !final : (other.kind === 'send' || other.kind === 'ask') && other.text === text, `two names, and these words are no message: ${JSON.stringify(other)}`);
    // while somebody still speaks, an unclear answer may go on
    const asks = async (words: string, who: string, names: readonly typeof thomas[], kept: string) => {
      const said = await read({ ...input, words }, says('tell', who));
      if (final || said.kind !== 'more') assert.deepEqual(said, { kind: 'ask', action: 'tell', among: names, text: kept, byModel: true }, words);
    };
    // one word may be an answer or a misheard name: it is asked once more, and nothing goes
    await asks('Tell Hanna yes', 'Hanna', [hanna], `${text} Tell Hanna yes`);
    // the words name one, the model another: asked with the new words; "him" is who it was asked about, and of two nobody knows which
    const other2 = 'Yes, tell Thomas the tiles are here', him = 'Tell him the tiles are here';
    await asks(other2, 'Hanna', among.length > 1 ? [hanna, thomas] : [thomas, hanna], other2);
    if (among.length > 1) await asks(him, 'Thomas', [thomas, hanna], him);
    else assert.deepEqual(await read({ ...input, words: him }, says('tell', 'Thomas')), { kind: 'note', text: him, to: chatOf(thomas) });
    const same = await read({ ...input, words: 'Yes, tell him that' }, says('tell', 'Thomas'));
    if (among.length > 1) await asks('Yes, tell him that', 'Thomas', [thomas, hanna], text);
    else assert.ok(same.kind === 'send' && same.text === text && same.to?.id === 'c-thomas', JSON.stringify(same));
    const instead = await read({ ...input, words: 'No, call Hanna instead' }, says('call', 'Hanna'));
    assert.ok(instead.kind === 'call' && instead.conversationId === 'c-hanna' && instead.text === text, JSON.stringify(instead));
  }
});

test('"Send it to Thomas?" – only a clean new order is a new message: what is unclear is asked, and posted to nobody', async () => {
  const text = 'Call Thomas about the tiles';
  const on = (words: string, who = 'Thomas', among = ['c-thomas'], more: { want?: 'tell' | 'call'; locked?: boolean } = {}) =>
    read({ words, places: true, final: true, ...(more.locked ? { locked: true } : {}), asked: { action: 'tell' as const, among, text } }, says(more.want ?? 'tell', who));
  // somebody else is named, it is turned down, or taken back behind it
  for (const words of ['No, Hanna. Tell her the tiles are here', 'Nein, Hanna. Sag ihr die Fliesen sind da', 'Hanna! Tell her the tiles are here', 'Hanna not Thomas. Tell her the tiles are here',
    'Not Thomas. Tell her the tiles are here', 'Tell him the tiles are here, not Thomas', 'Dis-lui que tout va bien, pas à Thomas.', 'Don\'t tell him the tiles are here', 'No, don\'t tell him the tiles are here',
    'Don\'t tell Thomas the tiles are here', 'Sag ihm nicht, dass die Fliesen da sind', 'Sag ihm die Fliesen sind da, nein, doch nicht', 'Tell him the tiles are here. No, wait.', 'Tell him the tiles are here. No, cancel that.',
    'Tell Thomas the tiles are here, no, wait.']) {
    const said = await on(words);
    assert.equal(said.kind, 'ask', `${words}: ${JSON.stringify(said)}`);
  }
  for (const words of ['Tell Thomas, I mean Hanna, the tiles are here', 'Tell Thomas or Hanna the tiles are here', 'Tell Thomas and Hanna the tiles are here', 'Tell him the tiles are here']) {
    const said = await on(words, 'Thomas', ['c-thomas', 'c-hanna']);
    assert.ok(said.kind === 'ask' && said.text === words && said.among.length === 2, `${words}: ${JSON.stringify(said)}`);
  }
  // new words with a doubt beside them are asked with the new words
  for (const [words, who] of [['Tell Hanna that Thomas is ill', 'Hanna'], ['Tell Hanna to call Thomas', 'Hanna'], ['Tell him not to come', 'Thomas'], ['Tell Hanna the tiles are here instead', 'Hanna'], ['I wanted to tell Hanna the tiles are here', 'Hanna']] as const) {
    const said = await on(words, who);
    assert.ok(said.kind === 'ask' && said.text === words, `${words}: ${JSON.stringify(said)}`);
  }
  // short, or with the verb behind her name: a message all the same
  for (const [words, who] of [['Tell him to call me', 'Thomas'], ['Tell Hanna to wait', 'Hanna'], ['Tell him it is urgent', 'Thomas'], ['Sag Hanna ich komme nicht', 'Hanna'], ['Frag ihn wann die Fliesen kommen', 'Thomas'],
    ['Kannst du Hanna sagen, dass die Fliesen da sind', 'Hanna'], ['Yes, and tell him I am late', 'Thomas']] as const) {
    const said = await on(words, who);
    assert.ok(said.kind === 'note' && said.text === words && said.to?.name === who, `${words}: ${JSON.stringify(said)}`);
  }
  // they point at the message that is there: it is never dropped for these words
  for (const words of ['Tell Hanna the exact same thing', 'Tell Hanna the very same thing', 'Tell Hanna what I just said', 'Tell Hanna what I told you', 'Tell Hanna and nobody else', 'Tell only Hanna', 'Tell Hanna instead of him',
    'Tell Hanna from the sales department', 'Tell Hanna from customer support', 'Tell Hanna, the one I was talking to', 'Send Hanna a copy of that', 'Send Hanna this very message', 'Send Hanna the message I just dictated',
    'Tell Hanna but please don\'t mention Thomas', 'Sag Hanna genau das Gleiche', 'Sag Hanna was ich gerade gesagt habe', 'Sag Hanna aus der Personalabteilung Bescheid', 'Sag Hanna aus dem Büro Bescheid',
    'Sag Hanna, die in der Buchhaltung arbeitet', 'Sag Hanna einfach nur Bescheid', 'Sag es Hanna, nicht ihm', 'Dile a Hanna lo que acabo de decir', 'Dile a Hanna lo mismo, por favor', 'Dile a Hanna lo mismo que antes',
    'Tell Hanna nothing', 'Tell Hanna with the red hair', 'Tell Hanna at the office', 'Tell Hanna my sister', 'Tell Hanna via WhatsApp', 'Tell Hanna Thomas is ill', 'Yes, send it, and tell Hanna the tiles are here',
    'Dile a Hanna en vez de a Thomas', 'Dis à Hanna la même chose', 'Dis à Hanna ce que je viens de dire', 'Dis à Hanna elle aussi', 'Dis à Hanna, pas à Thomas']) {
    const said = await on(words, 'Hanna');
    assert.ok((said.kind === 'send' || said.kind === 'ask') && said.text?.startsWith(text), `${words}: ${JSON.stringify(said)}`);
  }
  const more = 'Tell Hanna the same thing and that the van is late', kept = await on(more, 'Hanna');
  assert.ok(kept.kind === 'ask' && kept.text === `${text} ${more}`, `both messages are kept: ${JSON.stringify(kept)}`);
  // only whom to ring: nothing is added to what waits
  for (const words of ['Call Hanna instead of Thomas', 'Call Hanna, not Thomas', 'No, call Hanna, not him', 'Llama a Hanna en vez de Thomas', 'Appelle Hanna à la place']) {
    const said = await on(words, 'Hanna', ['c-thomas'], { want: 'call' });
    assert.ok((said.kind === 'call' || said.kind === 'ask') && said.text === text, `${words}: ${JSON.stringify(said)}`);
  }
  // locked, only the old words were judged: new ones for "him" are asked, and the yes to them is judged by itself
  const him = 'Tell him the tiles are here', locked = await on(him, 'Thomas', ['c-thomas'], { locked: true });
  assert.ok(locked.kind === 'ask' && locked.text === him, JSON.stringify(locked));
});

test('"Send it to Thomas?" – the old message goes only when nothing else is said beside whom, and no word of either is lost', async () => {
  const text = 'Call Thomas about the tiles', T = ['c-thomas'], TH = ['c-thomas', 'c-hanna'], ANNAS = ['c-meyer', 'c-maier'];
  type More = { among?: string[]; want?: 'tell' | 'call'; locked?: boolean; at?: number; action?: 'tell' | 'call' };
  const on = (words: string, who: string, { among = T, want = 'tell', locked, at, action = 'tell' }: More = {}) =>
    read({ words, places: true, final: true, ...(locked ? { locked: true } : {}), asked: { action, among, text } }, says(want, who, at ? { at } : {}));
  const rows = async (kind: string, kept: (words: string) => string, list: readonly (readonly [string, string, More?])[]) => {
    for (const [words, who, more] of list) {
      const said = await on(words, who, more);
      assert.ok(said.kind === kind && 'text' in said && said.text === kept(words), `${words}: ${kind} was wanted, came ${JSON.stringify(said)}`);
      if (said.kind === 'note' || said.kind === 'send') assert.equal(said.to?.name, who, words);
      if (said.kind === 'ask' && more?.among === TH) assert.equal(said.among.length, 2, `${words}: nobody knows which of the two`);
    }
  };
  // too short, for somebody else as well, or about what was said before: asked, with both
  await rows('ask', (words) => `${text} ${words}`, [
    ['Tell Hanna call me', 'Hanna'], ['Sag Hanna ich warte', 'Hanna'], ['Tell Hanna stop', 'Hanna'], ['Sag Hanna ruf an', 'Hanna'], ['Tell Hanna thanks', 'Hanna'], ['Tell Hanna 5:30', 'Hanna'],
    ['Tell Hanna tomorrow at nine', 'Hanna'], ['Tell Hanna the one who called yesterday I quit', 'Hanna'], ['Hanna, I\'ll be late', 'Hanna'], ['An Hanna: die Fliesen sind fertig', 'Hanna'], ['Hanna, sag bitte ab', 'Hanna'],
    ['Tell Paul to call Hanna', 'Hanna'], ['Sag Paul er soll Hanna anrufen', 'Hanna'], ['Tell Hanna just what you were going to send', 'Hanna'], ['Tell Hanna what I just told Thomas', 'Hanna'], ['Tell Hanna about Thomas', 'Hanna'],
    ['Dile a Hanna lo de ayer', 'Hanna'], ['Dis à Hanna de m\'appeler', 'Hanna'], ['Zeg tegen Hanna precies hetzelfde', 'Hanna'], ['Diga a Hanna aquilo que falei', 'Hanna'], ['Post in Blue room that the door is open', 'Blue room'],
    ['Tell him what we talked about', 'Thomas'], ['Send it to him and say I am late', 'Thomas'], ['Sag es ihm, ich komme später', 'Thomas'], ['Díselo, ya voy', 'Thomas'], ['Díselo, que ya voy', 'Thomas'], ['Sag ihm das von vorhin', 'Thomas'], ['Die zweite, ich komme gleich', 'Anna Maier', { among: ANNAS }], ['The first one, please bring milk', 'Anna Meyer', { among: ANNAS }],
    ['Hanna Smith', 'Hanna'], ['The tiles are here. Tell Hanna', 'Hanna'], ['The tiles are here, Hanna', 'Hanna'], ['Sag dass ich später komme', 'Hanna'], ['Send that to Hanna and tell her I\'m late', 'Hanna'],
    ['Don\'t tell Hanna. Tell Thomas the van is late', 'Thomas'], ['Don\'t tell him that, tell Hanna the van is late', 'Hanna'],
  ]);
  // a message of its own, but turned down, taken back, or for somebody who may be another: asked, with the new words
  await rows('ask', (words) => words, [
    ['Tell Hanna\'s brother I won\'t make it', 'Hanna'], ['Sag Hanna den Code, aber nicht abschicken', 'Hanna'], ['Tell Hanna the key is outside but don\'t send it yet', 'Hanna'],
    ['Dile a Hanna que ya llegué pero no lo mandes todavía', 'Hanna'], ['Dis à Hanna que je suis arrivé', 'Hanna'], ['Zeg tegen Hanna dat ik onderweg ben', 'Hanna'], ['Dile que ya voy', 'Thomas'],
    ['Tell him I agree. Wait a second.', 'Thomas'], ['Sag ihm die Fliesen sind da halt stopp', 'Thomas'], ['Tell him I can\'t make it. I mean Peter.', 'Thomas'], ['Sag ihm ich bin zu Hause. Nein, behalt das für dich.', 'Thomas'],
    ['The van is late, tell Hanna I\'m coming home', 'Hanna'], ['Tell Hanna the tiles are for Thomas', 'Hanna'], ['Sag Hanna nichts von den Fliesen', 'Hanna'], ['Tell Thomas the tiles are here', 'Hanna'], ['Tell him I am late', 'Thomas', { among: TH }],
    ['Dile que ya voy', 'Thomas', { locked: true }],
  ]);
  // turned down with nothing behind it, or "him" of two: only the old message is there to ask about
  await rows('ask', () => text, [['Tell him too', 'Thomas', { among: TH }], ['Yes, send it to him', 'Thomas', { among: TH }], ['Ja, sag es ihm', 'Thomas', { among: TH }], ['Díselo', 'Thomas', { among: TH }], ['No, don\'t tell him', 'Thomas']]);
  await rows('note', (words) => words, [
    ['Tell Hanna I quit', 'Hanna'], ['Sag Hanna ich komme', 'Hanna'], ['Tell Hanna I\'ll call', 'Hanna'], ['Tell him to wait', 'Thomas'], ['Kannst du ihm sagen, dass die Fliesen da sind', 'Thomas'], ['Frag sie ob alles passt', 'Thomas'],
    ['Ask him what we need', 'Thomas'], ['Schreib an Hanna dass ich komme', 'Hanna'], ['Richte Hanna aus, dass ich später komme', 'Hanna'],
  ]);
  await rows('send', () => text, [
    ['Hanna from work', 'Hanna'], ['Hanna, I think', 'Hanna'], ['Hanna, bestimmt nicht Thomas', 'Hanna'], ['No, I said send it to Hanna', 'Hanna'], ['I meant Hanna', 'Hanna'], ['Kannst du das an Hanna schicken', 'Hanna'],
    ['Can you forward and send it to Hanna', 'Hanna'], ['Tell him that too please', 'Thomas'], ['Sag Hanna das bitte auch', 'Hanna'], ['Dile lo mismo a Hanna', 'Hanna'], ['Dis à Hanna, pas à Thomas', 'Hanna'],
    ['Yes, send it to him', 'Thomas'], ['Tell it to him', 'Thomas'], ['Ja, sag es ihm', 'Thomas'], ['Schick das ihm bitte', 'Thomas'], ['Dis-le-lui', 'Thomas'], ['Díselo', 'Thomas'], ['Hanna, sag es ihr', 'Hanna'], ['Richte es ihm bitte aus', 'Thomas'],
  ]);
  // a call keeps what else was said beside the message that waits
  const ring = { want: 'call' } as const;
  await rows('call', (words) => `${text} ${words}`, [['The tiles arrived. Call Hanna instead of Thomas.', 'Hanna', ring], ['Wegen der Fliesen ruf Hanna an statt Thomas', 'Hanna', ring], ['Call Hanna about Thomas', 'Hanna', ring], ['About the tiles, call Hanna', 'Hanna', ring]]);
  await rows('call', () => text, [['Call Hanna now', 'Hanna', ring], ['No, call Hanna instead', 'Hanna', ring]]);
  // … and one for later rings nobody now, whether the words or only the model say so
  for (const action of ['tell', 'call'] as const) {
    await rows('ask', (words) => `${text} ${words}`, [['Call Hanna on Friday', 'Hanna', { ...ring, action }], ['Tomorrow call Hanna', 'Hanna', { ...ring, action }], ['Call Hanna next week', 'Hanna', { ...ring, action }],
      ['Hanna, tomorrow at nine', 'Hanna', { ...ring, action }], ['Call Hanna when you can', 'Hanna', { ...ring, action, at: Date.parse('2026-12-23T08:00:00Z') }]]);
  }
});

test('"Call Thomas next week" does not ring him now, also when the model gives no time', async () => {
  for (const words of ['Call Thomas next week', 'Ruf Thomas nächste Woche an', 'Call Thomas next Friday']) {
    const said = await read({ words, final: true, places: true }, says('call', 'Thomas'));
    assert.notEqual(said.kind, 'call', `${words}: ${JSON.stringify(said)}`);
  }
});

test('"Send it to Thomas or Hanna?" – "call him" posts nothing, and a name two of them have rings nobody', async () => {
  const text = 'Tell him the train is late', tell = { action: 'tell' as const, among: ['c-thomas', 'c-hanna'], text };
  const thomas = { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text };
  for (const words of ['No, call Thomas instead', 'Ruf Thomas an', 'No, call the first one']) {
    assert.deepEqual(await read({ words, final: true, asked: tell }, says('call', 'Thomas')), thomas, words);
    assert.deepEqual(await read({ words, asked: tell }, none), { kind: 'more' }, `${words}: nothing is posted without a model either`);
  }
  assert.deepEqual(await read({ words: 'Join the blue room', final: true, asked: tell }, says('join', 'Blue room')), { kind: 'join', conversationId: 'c-blue', name: 'Blue room', text });
  for (const picked of ['Anna Meyer', 'Anna Maier']) for (const among of [tell.among, ['c-meyer', 'c-maier']]) {
    const said = await read({ words: 'No, call Anna Meyer instead', final: true, asked: { ...tell, among } }, says('call', picked));
    assert.deepEqual(said, { kind: 'ask', action: 'call', among: picked === 'Anna Meyer' ? [MEYER, MAIER] : [MAIER, MEYER], text, byModel: true }, `${picked} of ${among.join()}`);
  }
  const phone = chat('c-phone', 'Phone Builder', ['builder']);
  for (const words of ['Thomas', 'the first one, please']) assert.deepEqual(await read({ words, asked: tell }), { kind: 'send', text, to: { kind: 'chat', id: 'c-thomas', name: 'Thomas' } }, words);
  assert.deepEqual(await read({ words: 'Phone Builder', asked: { ...tell, among: ['c-phone', 'c-hanna'] } }, nobody, [], [...chats, phone]), { kind: 'send', text, to: { kind: 'chat', id: 'c-phone', name: 'Phone Builder' } }, 'in a name it is no verb');
});

test('one request has one limit: a second reading gets what the first one left, and without it the words go all the same', async () => {
  const limits: (number | undefined)[] = [];
  const near = `Build the page. ${NEAR}.`;
  const slow: Model = async (ask) => { limits.push(ask.by); return limits.length === 1 ? { want: 'end', sure: 0.95 } : undefined; };
  assert.deepEqual(await read(near, slow), { kind: 'send', text: 'Build the page' });
  assert.equal(limits.length, 2);
  assert.ok(limits[0]! > NOW && limits[0]! < NOW + 10_000, 'before the phone gives up (WakeTalk.READ_MS)');
  assert.equal(limits[1], limits[0]);
});

test('a task whose room somebody else reads is marked, also when it is an agent\'s', async () => {
  const add = 'Schick das an die Aufgabe mit dem Handy: der Ton fehlt auch', name = 'Phone: the second screen goes black';
  const own = { id: 't-phone', title: name, assigneeKind: 'agent', assigneeId: 'otto', createdBy: 'human' };
  const at = (get: () => unknown, members: object[] = []) => ({ ...(s as object), chats: { members: () => members }, tasks: { ...(s as { tasks: object }).tasks, get }, db: { get: () => undefined, all: () => [] }, log: { warn: () => {} } }) as never;
  const placed = async (deps: never) => { const said = await spokenCommand(deps, { words: add, places: true }, chats, new Set(), says('add', name)); return said.kind === 'note' ? said.to : said; };
  const to = { kind: 'task', id: 't-phone', name };
  assert.deepEqual(await placed(at(() => own, [{ memberId: 'human', kind: 'human' }, { memberId: 'otto', kind: 'agent' }])), to);
  assert.deepEqual(await placed(at(() => own, [{ memberId: 'per_12345678', kind: 'human' }])), { ...to, people: true });
  assert.deepEqual(await placed(at(() => { throw new Error('closed'); })), { ...to, people: true }, 'not known counts as read by others');
  assert.deepEqual(await placed(at(() => undefined)), undefined, 'a task that is gone: the words go without a place');
});

/** The end word as recognizers bent it when it was said (the runs in apps/android/hotword/README.md), and something that only sounds like it. */
const BENT = ['Mission compete', 'Mischen komplett', 'Mischen Kompit', 'Mischenkomplit', 'mischen complite', 'Mission, komplett', 'Mission completed'];
const NEAR = 'Nischen kommen';
/** The end word as a recognizer starts a sentence with it. */
const End = `${END_WORD[0].toUpperCase()}${END_WORD.slice(1)}`;

test('the end word as the last one finishes a dictation, in German and English; the old send words are only words', async () => {
  for (const [words, text] of [
    [`I want this to be built, the button should be blue. ${End}.`, 'I want this to be built, the button should be blue'],
    [`Bau mir bitte eine Seite für den Laden ${END_WORD}`, 'Bau mir bitte eine Seite für den Laden'],
    [`Bau mir eine Seite, ${END_WORD}!`, 'Bau mir eine Seite'],
    [`-k, ich brauche eine Übersicht über alle offenen Rechnungen. ${End}`, 'ich brauche eine Übersicht über alle offenen Rechnungen'],
  ]) {
    for (const final of [false, true]) assert.deepEqual(await read({ words, final }, none), { kind: 'send', text }, words);
    assert.deepEqual(await read(words, says('task')), { kind: 'send', text }, words);
  }
  for (const words of ['I want this to be built. Send to Autark.', 'Bau mir eine Seite. Schick das an Autark!', 'Bau mir eine Seite, send to task', 'Bau mir eine Seite. Als Aufgabe senden']) {
    assert.deepEqual(await read(words, says('unfinished')), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, final: true }, none), { kind: 'request', text: words }, 'every word of it stays');
  }
  assert.deepEqual(await read(`${End}, the word that ends it, should be green`, says('unfinished')), { kind: 'more' }, 'inside a sentence it is a word');
  assert.deepEqual(await read(End), { kind: 'more' }, 'nothing said yet');
  assert.deepEqual(await read({ words: End, final: true }), { kind: 'request', text: '' }, 'and it is no request itself');
});

test('a pause to think is no end: a request goes on until the end word or a long silence', async () => {
  assert.deepEqual(await read('Ich möchte, dass das gebaut wird, und zwar', says('unfinished')), { kind: 'more' });
  const long = 'I want you to call Thomas back tomorrow and ask him about the offer and then write down what he says about it';
  assert.deepEqual(await read(long, says('task', undefined, { sure: 0.7 })), { kind: 'more' });
  assert.deepEqual(await read({ words: long, final: true }, says('task', undefined, { sure: 0.7 })), { kind: 'request', text: long }, 'a long text with a call in it is no call');
});

test('one word stops it', async () => {
  for (const words of ['Stopp', 'Stop.', 'Abbrechen', 'Ruf Thomas an. Nein, abbrechen!', 'Cancel, please', 'Stopp Stopp', 'Ruf Thomas an. Stop stop stop!']) assert.deepEqual(await read(words), { kind: 'stop' }, words);
  assert.notDeepEqual(await read('Stop the server at night and', says('unfinished')), { kind: 'stop' });
  const long = 'Bau mir eine Seite für den Laden mit allen offenen Rechnungen und schick sie mir';
  assert.deepEqual(await read(`${long}. Stopp.`), { kind: 'stop' }, 'a sentence of its own');
  for (const words of [`${long}, und wenn das nicht geht, stopp`, 'Build a page for the shop with all the open invoices, send it to me, and if it fails, stop.']) {
    assert.deepEqual(await read(words, says('task')), { kind: 'note', text: words }, words);
    assert.deepEqual(await read(words, none), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, final: true }, none), { kind: 'request', text: words }, 'nothing dictated is dropped');
  }
});

test('what the rules do not settle the model reads, with the people, rooms and open tasks in front of it', async () => {
  const asked: ReadingAsk[] = [];
  assert.deepEqual(await read('Ruf die Entwickler an', async (ask) => { asked.push(ask); return says('call', 'Programmers')(ask); }), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].now, NOW);
  for (const name of ['Thomas', 'Blue room', 'Phone: the second screen goes black', 'Fetch the parcel']) assert.ok(asked[0].places.some((place) => place.name === name), name);
  for (const words of ['Ich will mit den Entwicklern reden', 'llama a los programadores', 'Programcıları ara', 'Zadzwoń do programistów']) {
    assert.deepEqual(await read(words, says('call', 'Programmers')), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' }, words);
  }
  assert.deepEqual(await read('Únete a la reunión azul', says('join', 'Blue room')), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' });
  assert.deepEqual(await read('Ich will zu den Entwicklern', says('call', 'Programmers'), ['c-dev']), { kind: 'join', conversationId: 'c-dev', name: 'Programmers' }, 'they already talk: into that call');
});

test('"call Thomas back tomorrow" is the model\'s to judge: a short thing to do is kept, one it is not sure of goes on', async () => {
  const words = 'Call Thomas back tomorrow at nine';
  assert.deepEqual(await read(words, says('task')), { kind: 'note', text: words });
  assert.deepEqual(await read(words, says('task', undefined, { sure: 0.6 })), { kind: 'more' });
  assert.deepEqual(await read({ words, final: true }, says('task', undefined, { sure: 0.6 })), { kind: 'request', text: words });
  assert.deepEqual(await read('Call the people from', says('unfinished')), { kind: 'more' });
  const long = `${'I want the page to be blue and to load faster and '.repeat(4)}then show it to me`;
  assert.deepEqual(await read(long, says('task')), { kind: 'more' }, 'a longer request waits for its end word');
});

test('a model that is not sure calls nobody: it is asked back at once', async () => {
  const unsure = says('call', 'Hanna', { sure: 0.4, second: 'Anna Meyer' });
  const both = { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, MEYER] };
  assert.deepEqual(await read('Call Jana', unsure), both);
  assert.deepEqual(await read({ words: 'Call Jana', final: true }, unsure), both);
  assert.deepEqual(await read('Call Xaver', says('call')), { kind: 'ask', action: 'call', among: [] }, 'at the first pause, not after twenty seconds');
  assert.deepEqual(await read('Call and a mayor.', says('call', 'Anna Maier')), { kind: 'ask', action: 'call', among: [MAIER, MEYER] }, 'however sure the model is, nobody hears which Anna');
  assert.deepEqual(await read('Ich hätte gern die Anna am Telefon', says('call', 'Anna Maier')), { kind: 'ask', action: 'call', among: [MAIER, MEYER] });
});

test('a message goes to the agent or group it names, words for a task into that task – where the phone can send there', async () => {
  const tell = 'Dile a los programadores que el botón no funciona';
  assert.deepEqual(await read({ words: tell, places: true }, says('tell', 'Programmers')), { kind: 'note', text: tell, to: { kind: 'chat', id: 'c-dev', name: 'Programmers' } });
  assert.deepEqual(await read({ words: `${tell}. ${End}.`, places: true }, says('tell', 'Programmers')), { kind: 'send', text: tell, to: { kind: 'chat', id: 'c-dev', name: 'Programmers' } }, 'with the end word at once');
  const add = 'Schick das an die Aufgabe mit dem Handy: der Ton fehlt auch';
  assert.deepEqual(await read({ words: add, places: true }, says('add', 'Phone: the second screen goes black')), { kind: 'note', text: add, to: { kind: 'task', id: 't-phone', name: 'Phone: the second screen goes black' } });
  assert.deepEqual(await read({ words: add, places: true }, says('add', 'Fetch the parcel')), { kind: 'note', text: add, to: { kind: 'task', id: 't-own', name: 'Fetch the parcel', people: true } }, 'a person reads it there too');
  for (const words of [tell, add]) assert.deepEqual(await read(words, says(words === tell ? 'tell' : 'add')), { kind: 'note', text: words }, 'an older phone sends it without a place');
  assert.deepEqual(await read({ words: add, places: true }, says('add', 'Phone: the second screen goes black', { sure: 0.4 })), { kind: 'note', text: add }, 'not sure which task: no title is said aloud, the router finds it');
});

test('a message for one of two that sound alike is asked back, and its words come back with the answer', async () => {
  const words = 'Sag Anna Meier, dass ich später komme';
  assert.deepEqual(await read({ words, places: true }, says('tell', 'Anna Meyer')), { kind: 'ask', action: 'tell', among: [MEYER, MAIER], text: words });
  assert.deepEqual(await read({ words: 'Die zweite', places: true, asked: { action: 'tell', among: ['c-meyer', 'c-maier'], text: words } }), { kind: 'send', text: words, to: { kind: 'chat', id: 'c-maier', name: 'Anna Maier' } });
  assert.deepEqual(await read({ words: 'hm, weiß nicht', final: true, places: true, asked: { action: 'tell', among: ['c-meyer', 'c-maier'], text: words } }, none), { kind: 'request', text: `${words} hm, weiß nicht` }, 'no answer drops nothing');
  const long = `Tell Anna Meier ${'that the first page needs a blue button and a larger text, '.repeat(3)}please`;
  assert.deepEqual(await read({ words: long, places: true }, says('tell', 'Anna Meyer')), { kind: 'note', text: long }, 'a longer dictation is not interrupted');
});

test('a reminder carries its time, a message does not', async () => {
  const at = NOW + 3_600_000, words = 'Rappelle-moi dans une heure de sortir le gâteau';
  assert.deepEqual(await read({ words, places: true }, says('task', undefined, { at })), { kind: 'note', text: words, at });
  assert.deepEqual(await read(words, says('task', undefined, { at })), { kind: 'note', text: words }, 'an older phone keeps the words, the time stands in them');
  assert.deepEqual(await read({ words: 'Tell the programmers I come in an hour', places: true }, says('tell', 'Programmers', { at })), { kind: 'note', text: 'Tell the programmers I come in an hour', to: { kind: 'chat', id: 'c-dev', name: 'Programmers' } });
});

test('an order in the middle of talk: only a very sure one acts, nothing is asked back, and the dictation before it is kept', async () => {
  const before = 'The meeting with the printer is on Monday, and we still need two boxes of paper for the office.';
  const after = 'And now the sport. The team won in the last minute yesterday.';
  const call = { kind: 'call' as const, conversationId: 'c-thomas', name: 'Thomas' };
  let asked: ReadingAsk | undefined;
  const reads: Model = async (ask) => { asked = ask; return says('call', 'Thomas')(ask); };
  assert.deepEqual(await read({ words: `${before} Call Thomas. ${after}`, amid: true }, reads), { ...call, text: `${before} ${after}` });
  assert.equal(asked?.amid, true, 'the reading knows that the words are cut off');
  assert.deepEqual(await read({ words: `Call Thomas. ${after}`, amid: true }, says('call', 'Thomas')), call, 'alone, what a television says behind it is no draft');
  assert.deepEqual(await read({ words: `${before} Call Thomas.` }, says('call', 'Thomas')), { ...call, text: before }, 'and at a pause it is as ever');
  assert.deepEqual(await read({ words: `Okay, so. Call Thomas. ${after}`, amid: true }, says('call', 'Thomas')), call, 'nor with two empty words before it');
  assert.deepEqual(await read({ words: 'Please call our Thomas now. The weather', amid: true }, says('call', 'Thomas', { sure: 0.7 })), { kind: 'more' });
  assert.deepEqual(await read({ words: 'Please call our friend now. The weather', amid: true }, says('call')), { kind: 'more' }, 'nobody is asked "Call whom?" while they speak');
});

test('an order taken back for another name: its words and its reason are not kept, what was dictated before it is', async () => {
  const hanna = { conversationId: 'c-hanna', name: 'Hanna' }, correction = ['No, ', 'wait, ', 'Hanna.'];
  const bent = says('call', 'Hanna', { back: taken('Groov Thomas an. ', 'Es geht um das Angebot für die neue Küche. ', 'Nein, ', 'warte, ', 'Hanna.') });
  const german = 'Groov Thomas an. Es geht um das Angebot für die neue Küche. Nein, warte, Hanna.';
  assert.deepEqual(await read({ words: german, places: true }, bent), { kind: 'call', ...hanna });
  assert.deepEqual(await read({ words: german, amid: true }, bent), { kind: 'call', ...hanna }, 'also while somebody still speaks');
  const milk = says('call', 'Hanna', { back: taken('Call Thomas. ', ...correction) });
  for (const words of ['Buy milk. Call Thomas. No, wait, Hanna.', 'Buy milk. Call Thomas. No, wait, Hanna. Mission complete']) assert.deepEqual(await read(words, milk), { kind: 'call', ...hanna, text: 'Buy milk.' }, words);
  const paper = 'The meeting with the printer is on Monday, and we still need two boxes of paper.';
  assert.deepEqual(await read(`${paper} Call Thomas. It is about the offer. No, wait, Hanna.`, says('call', 'Hanna', { back: taken('Call Thomas. ', 'It is about the offer. ', ...correction) })), { kind: 'call', ...hanna, text: paper });
  // four sentences of the spoken proof (24.12.2026), in both languages
  for (const [ahead, order, reason, no] of [
    ['The tiles come on Monday and the plumber needs the plan.', 'Call Thomas. ', 'It is about the offer for the new kitchen. ', ['No, ', 'Hanna.']],
    ['Die Fliesen kommen am Montag, und der Installateur braucht den Plan.', 'Ruf Thomas an. ', 'Es geht um das Angebot für die neue Küche. ', ['Nein, ', 'Hanna.']],
  ] as const) {
    assert.deepEqual(await read(order + reason + no.join(''), says('call', 'Hanna', { back: taken(order, reason, ...no) })), { kind: 'call', ...hanna }, order);
    assert.deepEqual(await read(`${ahead} ${order}${no.join('')}`, says('call', 'Hanna', { back: taken(order, ...no) })), { kind: 'call', ...hanna, text: ahead }, ahead);
  }
  for (const [ahead, order] of [
    ['Yesterday I told the phone. Call Thomas. And it called somebody else.', 'Now call Hanna.'], ['Ask Thomas whether he has the key.', 'Then call Hanna.'], ['Thomas called about the offer.', 'Call Hanna.'],
    ['Gestern habe ich zum Telefon gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen.', 'Ruf jetzt Hanna an.'], ['Frag Thomas, ob er den Schlüssel hat.', 'Dann ruf Hanna an.'],
  ]) assert.deepEqual(await read(`${ahead} ${order}`, says('call', 'Hanna')), { kind: 'call', ...hanna, text: ahead }, `${ahead}: nothing was taken back, so all of it stays`);
  // the recognizer wrote other words for our name too, and the phone knew it by the sound (24.12.2026)
  for (const [name, words, ...pieces] of [
    ['Hey Opa', 'Hey Opa ruft Thomas an. Es geht um das Angebot für die neue Küche. Nein, warte, Hanna.', 'Hey Opa ruft Thomas an. ', 'Es geht um das Angebot für die neue Küche. ', 'Nein, ', 'warte, ', 'Hanna.'],
    ['Hey, all,', 'Hey, all, I called Thomas. It is about the offer for the new kitchen. No, wait, Hanna.', 'I called Thomas. ', 'It is about the offer for the new kitchen. ', ...correction],
  ]) for (const called of [name, 'Hey', '']) for (const way of ['called', 'doubt']) {
    const heard: Model = async (ask) => ({ ...(await says('call', 'Hanna', { back: taken(...pieces) })(ask))!, called, meant: 'yes' });
    const { meant, ...said } = await read({ words, places: true, [way]: true }, heard);
    assert.deepEqual(said, { kind: 'call', ...hanna }, `${way}, ${JSON.stringify(called)}: ${words}`);
  }
  const plumber = 'Die Fliesen kommen am Montag, und der Installateur braucht den Plan.';
  assert.deepEqual(await read(`${plumber} Ruf Thomas an. Nein, Hanna.`, says('call', 'Hanna', { back: taken('und der Installateur braucht den Plan. ', 'Ruf Thomas an. ', 'Nein, ', 'Hanna.') })), { kind: 'call', ...hanna, text: plumber }, 'half a sentence ahead of the order is not taken with it');
  const anna = says('call', 'Anna Meyer', { back: taken('Call Thomas. ', 'No, ', 'wait, ', 'Anna.') }), words = 'Buy milk. Call Thomas. No, wait, Anna.';
  assert.deepEqual(await read({ words, places: true }, anna), { kind: 'ask', action: 'call', among: [MEYER, MAIER], text: 'Buy milk.' }, 'two have that name: the dictation waits with the question');
  assert.deepEqual(await read(words, anna), { kind: 'more' }, 'a phone that could not give it back is not asked');
});

test('a name nobody said is called only when the model is very sure; else it is asked back', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, asks = { kind: 'ask', action: 'call', among: [thomas] };
  for (const words of ['Hejoter kalla.', 'Hejoter kalla. Mission complete']) {
    assert.deepEqual(await read(words, says('call', 'Thomas', { sure: 0.55 })), asks, words);
    assert.deepEqual(await read(words, says('call', 'Thomas', { sure: 0.83 })), asks, 'and with no word of calling in it, however sure the model is');
  }
  assert.deepEqual(await read('Hol mir bitte unseren Verkäufer ans Telefon.', says('call', 'Thomas', { sure: 0.83 })), { kind: 'call', ...thomas }, 'described, it is still a call');
  assert.deepEqual(await read('Hejoter kalla.', says('call', 'Thomas', { sure: 0.6, second: 'Hanna' })), { ...asks, among: [thomas, { conversationId: 'c-hanna', name: 'Hanna' }] });
  assert.deepEqual(await read('Could you get our Tomas on the line', says('call', 'Thomas', { sure: 0.6 })), { kind: 'call', ...thomas }, 'a name that was heard needs no more than before');
  const whom = { action: 'call' as const, among: [] }, message = { action: 'tell' as const, among: ['c-meyer', 'c-maier'], text: 'Tell Anna the train is late' };
  assert.deepEqual(await read({ words: 'Hejoter kalla doch', asked: whom }, says('call', 'Thomas', { sure: 0.6 })), { ...asks, byModel: true }, 'an answer is held to the same');
  assert.deepEqual(await read({ words: 'Hejoter kalla doch', asked: whom }, says('call', 'Thomas', { sure: 0.83 })), { kind: 'call', ...thomas, byModel: true });
  assert.deepEqual(await read({ words: 'Hejoter kalla doch', asked: message }, says('tell', 'Thomas', { sure: 0.6 })), { kind: 'ask', action: 'tell', among: [thomas], text: message.text, byModel: true }, 'and a message is not sent there');
  assert.deepEqual(await read({ words: 'the one with the taxes', asked: message }, says('tell', 'Anna Meyer', { sure: 0.6 })), { kind: 'more' }, 'described, one of those it was asked about waits for the rest of the answer');
  assert.deepEqual(await read({ words: 'the one with the taxes', final: true, asked: message }, says('tell', 'Anna Meyer', { sure: 0.6 })), { kind: 'ask', action: 'tell', among: [MEYER], text: message.text, byModel: true }, 'and is then asked about alone, where the model is not very sure');
});

// Spoken run 15, rounds 50.1, 50.2 and 54.1 (28.12.2026): "Anna Meyer or Anna Maier?" – "To Clara." was heard as below, and the message went to the one the model picked.
test('"Anna Meyer or Anna Maier?" – one word that shows neither sends and rings nobody on the word of the model: the one it picked is asked about', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', among = ['c-meyer', 'c-maier'];
  const answer = (words: string, name: string, extra: Partial<SpokenInput> = {}, want: Want = 'tell', sure = 0.99) => read({ words, final: true, places: true, asked: { action: 'tell', among, text }, ...extra }, says(want, name, { sure }));
  for (const [words, name, who, sure] of [['Ein klar.', 'Anna Meyer', MEYER, 0.99], ['Ein Klar.', 'Anna Meyer', MEYER, 0.76], ['De cara.', 'Anna Maier', MAIER, 0.99], ['Die andere.', 'Anna Maier', MAIER, 0.99], ['Two clear.', 'Anna Maier', MAIER, 0.99], ['Klar, mach das.', 'Anna Meyer', MEYER, 0.99]] as const) {
    assert.deepEqual(await answer(words, name, {}, 'tell', sure), { kind: 'ask', action: 'tell', among: [who], text, byModel: true }, words);
    assert.deepEqual(await answer(words, name, { final: false }, 'tell', sure), { kind: 'more' }, `${words}: not while the answer may go on`);
    assert.deepEqual(await answer(words, name, { asked: { action: 'call', among } }, 'call', sure), { kind: 'ask', action: 'call', among: [who], byModel: true }, `${words}: nor is anybody rung`);
  }
});

test('"Anna Meyer or Anna Maier?" – an answer of more than one word says who is meant, and the model reads it', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', among = ['c-meyer', 'c-maier'];
  const answer = (words: string, name: string, who = among) => read({ words, final: true, places: true, asked: { action: 'tell', among: who, text } }, says('tell', name));
  const sent = (who: typeof MEYER) => ({ kind: 'send', text, to: { kind: 'chat', id: who.conversationId, name: who.name }, byModel: true });
  assert.deepEqual(await answer('Ich glaube, die zweite war es.', 'Anna Maier'), sent(MAIER));
  assert.deepEqual(await answer('I guess it was the first one', 'Anna Meyer'), sent(MEYER));
  assert.deepEqual(await answer('It was not the first one, it was the second', 'Anna Maier'), sent(MAIER));
  assert.deepEqual(await answer('the one with the taxes', 'Anna Meyer'), sent(MEYER));
  assert.deepEqual(await answer('Nicht Thomas.', 'Hanna', ['c-thomas', 'c-hanna']), sent({ conversationId: 'c-hanna', name: 'Hanna' }));
});

// Found by the reader of the smaller rule (30.12.2026): the place that was turned down counted as the one that was meant.
test('"Anna Meyer or Anna Maier?" – a place that is turned down sends to nobody, and beside a second one the answer is heard to its end', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', among = ['c-meyer', 'c-maier'];
  const answer = (words: string, name: string, final: boolean, sure = 0.99) => read({ words, final, places: true, asked: { action: 'tell', among, text } }, says('tell', name, { sure }));
  for (const words of ['Not the first one.', 'It was not the first one, it was the second.', 'Nicht die erste.', 'Pas la première.', 'No la primera.', 'No a la primera.', 'Non la prima.', 'Why not the first one?']) {
    for (const sure of [0.6, 0.99]) {
      assert.deepEqual(await answer(words, 'Anna Meyer', false, sure), { kind: 'more' }, words);
      assert.deepEqual(await answer(words, 'Anna Meyer', true, sure), { kind: 'ask', action: 'tell', among: [MEYER], text, byModel: true }, words);
    }
  }
  const sent = { kind: 'send', text, to: { kind: 'chat', id: 'c-maier', name: 'Anna Maier' }, byModel: true };
  for (const words of ['It was not the first one, it was the second.', 'The first one, sorry, the second one, I think.']) {
    assert.deepEqual(await answer(words, 'Anna Maier', false), { kind: 'more' }, words);
    assert.deepEqual(await answer(words, 'Anna Maier', true), sent, words);
  }
  const { byModel: _, ...bare } = sent;
  for (const words of ['The second one', 'Die zweite']) assert.deepEqual(await answer(words, 'Anna Maier', false), bare, `${words}: the bare place, at once`);
  assert.deepEqual(await answer('I think it was the second one', 'Anna Maier', false), { kind: 'more' }, 'a whole sentence is heard to its end');
  assert.deepEqual(await answer('I think it was the second one', 'Anna Maier', true), sent);
});

// Found by a second reader (30.12.2026): a list of the ways to say no is never whole, so while somebody still speaks only the bare place or name counts.
test('"Anna Meyer or Anna Maier?" – a no in other words, a name that is turned down, and a yes that names nobody send to nobody', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', among = ['c-meyer', 'c-maier'];
  const answer = (words: string, name: string, final: boolean, sure: number, who = among) => read({ words, final, places: true, asked: { action: 'tell', among: who, text } }, says('tell', name, { sure }));
  for (const words of ["It wasn't the first one.", "Don't pick the first one.", 'Não foi a primeira.', 'The first one, I mean the second one.']) assert.deepEqual(await answer(words, 'Anna Meyer', false, 0.99), { kind: 'more' }, words);
  for (const words of ['No a Thomas.', 'Non Thomas.', 'Não Thomas.', 'Nicht Thomas.']) assert.deepEqual(await answer(words, 'Thomas', true, 0.99, ['c-thomas', 'c-hanna']), { kind: 'ask', action: 'tell', among: [{ conversationId: 'c-thomas', name: 'Thomas' }], text, byModel: true }, words);
  for (const words of ['Yes, that sounds good.', 'Ja, mach das bitte so.', 'Sí, eso está bien.']) assert.deepEqual(await answer(words, 'Anna Meyer', true, 0.99), { kind: 'ask', action: 'tell', among: [MEYER], text, byModel: true }, words);
});

// Found by a second reader of the repair (28.12.2026): with each of these the word of the model alone still chose.
test('"Anna Meyer or Anna Maier?" – a "second" that is a time, or a "Prima", sends to nobody', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', among = ['c-meyer', 'c-maier'];
  for (const [words, name, who] of [['Un segundo.', 'Anna Maier', MAIER], ['Une seconde.', 'Anna Maier', MAIER], ['Un secondo.', 'Anna Maier', MAIER], ['One second.', 'Anna Maier', MAIER], ['Prima.', 'Anna Meyer', MEYER]] as const) {
    assert.deepEqual(await read({ words, final: true, places: true, asked: { action: 'tell', among, text } }, says('tell', name, { sure: 0.99 })), { kind: 'ask', action: 'tell', among: [who], text, byModel: true }, words);
  }
  assert.deepEqual(await read({ words: 'The second one, please.', final: true, places: true, asked: { action: 'tell', among, text } }, nobody), { kind: 'send', text, to: { kind: 'chat', id: 'c-maier', name: 'Anna Maier' } }, 'and "the second one" is still a place');
});

test('an everyday word is no name on offer, a small word rings nobody, and "send it to" is no part of the message', async () => {
  const chat2 = (id: string, name: string) => chat(id, name, [id.slice(2)]), who = (id: string, name: string) => ({ conversationId: id, name });
  const known = [...chats, ...[['c-clara', 'Clara'], ['c-carla', 'Carla'], ['c-klaus', 'Klaus'], ['c-karl', 'Karl'], ['c-nico', 'Nico'], ['c-ann', 'Ann'], ['c-dan', 'Dan'], ['c-kurt', 'Kurt']].map(([id, name]) => chat2(id, name))];
  const answer = (words: string, among: string[], name: string, people = known, action: 'tell' | 'call' = 'call') => read({ words, final: true, places: true, asked: { action, among, ...(action === 'tell' ? { text: 'The tiles come on Monday.' } : {}) } }, says(action, name, { sure: 0.99 }), [], people);
  for (const [words, id, name] of [['Klasse.', 'c-klaus', 'Klaus'], ['Cool.', 'c-karl', 'Karl'], ['Nice.', 'c-nico', 'Nico']]) {
    assert.deepEqual(await answer(words, [id, 'c-thomas'], name), { kind: 'ask', action: 'call', among: [who(id, name)], byModel: true }, words);
  }
  const clara = who('c-clara', 'Clara'), thomas = who('c-thomas', 'Thomas'), only = (...ids: string[]) => known.filter((one) => chats.includes(one) || ids.includes(one.id));
  assert.deepEqual(await answer('De cara.', ['c-carla'], 'Carla', only('c-clara', 'c-carla')), { kind: 'ask', action: 'call', among: [clara, who('c-carla', 'Carla')], byModel: true }, 'somebody else sounds near, too');
  for (const words of ['Okay, de cara.', 'Ja, aber an klar.', 'Das soll bitte an klar gehen.', 'It should go to clear, please.', 'It is clear.']) assert.deepEqual(await answer(words, ['c-thomas'], 'Thomas', only('c-clara')), { kind: 'ask', action: 'call', among: [clara, thomas], byModel: true }, words);
  assert.deepEqual(await answer('Two good.', ['c-thomas'], 'Thomas', only('c-kurt')), { kind: 'ask', action: 'call', among: [who('c-kurt', 'Kurt'), thomas], byModel: true });
  for (const words of ['Ja, klar.', 'Yes, that is a very good idea.', 'Sehr gute Idee.', 'Nur zu.', 'That one.', 'Just send it.']) assert.deepEqual(await answer(words, ['c-thomas'], 'Thomas', only('c-clara', 'c-kurt')), { kind: 'call', ...thomas, byModel: true }, words);
  for (const [words, id, name] of [['Ruf an.', 'c-ann', 'Ann'], ['Dann ja.', 'c-dan', 'Dan']]) assert.notDeepEqual(await answer(words, ['c-thomas'], 'Thomas', only(id)), { kind: 'call', ...who(id, name) }, `${words} rings nobody else`);
  for (const words of ['Send it to clear.', 'Schick es an klar.']) assert.deepEqual(await answer(words, ['c-meyer'], 'Anna Meyer', only('c-clara'), 'tell'), { kind: 'ask', action: 'tell', among: [clara, MEYER], text: 'The tiles come on Monday.', byModel: true }, `${words} adds nothing to the message`);
});

test('"Send it to Anna Meyer?" – a badly heard name of somebody else is no yes: both are asked about', async () => {
  const text = 'Sag Anna, die Fliesen kommen am Montag.', clara = { conversationId: 'c-clara', name: 'Clara' }, thomas = { conversationId: 'c-thomas', name: 'Thomas' };
  const known = [...chats, chat('c-clara', 'Clara', ['clara'])];
  const answer = (words: string, action: 'tell' | 'call' | 'join', among: string[], name: string, final = true) =>
    read({ words, final, places: true, asked: { action, among, ...(action === 'tell' ? { text } : {}) } }, says(action, name, { sure: 0.99 }), [], known);
  for (const words of ['Ein klar.', 'Ein Klar.', 'De cara.', 'Two clear.', 'To clear up.', 'Klar.', 'Nein, klar.']) for (const final of [false, true]) {
    for (const among of [['c-meyer'], ['c-meyer', 'c-maier']]) {
      assert.deepEqual(await answer(words, 'tell', among, 'Anna Meyer', final), { kind: 'ask', action: 'tell', among: [clara, MEYER], text, byModel: true }, `${words} (${among.length})`);
    }
    for (const action of ['call', 'join'] as const) assert.deepEqual(await answer(words, action, ['c-thomas'], 'Thomas', final), { kind: 'ask', action, among: [clara, thomas], byModel: true }, `${words}: ${action}`);
  }
  assert.deepEqual(await answer('Ein klar.', 'tell', ['c-clara', 'c-meyer'], 'Clara'), { kind: 'send', text, to: { kind: 'chat', id: 'c-clara', name: 'Clara' }, byModel: true }, 'with her on offer, what is left of her name is enough');
  for (const words of ['Na klar.', 'Alles klar.', 'Das geht klar.', 'Klar, mach das.', 'Klar, kein Problem.', 'Mach das.', 'Ja, klar.', 'Do it.', 'Passt.', 'Ano.', 'Claro que sí.']) {
    assert.deepEqual(await answer(words, 'call', ['c-thomas'], 'Thomas'), { kind: 'call', ...thomas, byModel: true }, `${words} is a yes, also where a Clara is known`);
  }
  assert.deepEqual(await read({ words: 'Ein klar.', final: true, asked: { action: 'call', among: ['c-thomas'] } }, says('call', 'Thomas', { sure: 0.99 })), { kind: 'call', ...thomas, byModel: true }, 'nobody is known whose name it could be');
  // everyday words of a yes sound near short names, too; only behind a "to" they may be one
  const short = [...chats, chat('c-mark', 'Mark', ['mark']), chat('c-kurt', 'Kurt', ['kurt']), chat('c-oskar', 'Oskar', ['oskar'])];
  const near = (words: string) => read({ words, final: true, places: true, asked: { action: 'call', among: ['c-thomas'] } }, says('call', 'Thomas', { sure: 0.99 }), [], short);
  for (const words of ['Mach das.', 'Jo, mach.', 'Mach mal.', 'Sehr gut.', 'Sounds good.', 'Great.', 'Sicher.']) assert.deepEqual(await near(words), { kind: 'call', ...thomas, byModel: true }, `${words} is a yes, whoever is known`);
  assert.deepEqual(await near('To good.'), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-kurt', name: 'Kurt' }, thomas], byModel: true }, 'what is left of "To Kurt."');
});

test('what keeps an everyday answer from sounding like a name: small words, short names, rooms, and longer answers', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, add = (...names: string[]) => [...chats, ...names.map((name) => chat(`c-${name.toLowerCase()}`, name, [name.toLowerCase()]))];
  const answer = (words: string, people: ConversationSummary[], among = ['c-thomas'], name = 'Thomas') => read({ words, final: true, places: true, asked: { action: 'call', among } }, says('call', name, { sure: 0.99 }), [], people);
  const rings = async (words: string, people: ConversationSummary[]) => assert.deepEqual(await answer(words, people), { kind: 'call', ...thomas, byModel: true }, words);
  await rings('Please call.', add('Karl'));
  await rings('Dann los.', add('Lisa'));
  await rings('Klar.', [...chats, room('c-desk', 'Clear desk')]);
  await rings('Well, that sounds very clear to me.', add('Clara'));
  await rings('Yes, a good idea.', add('Kurt'));
  // both on offer sound like it: the model alone does not choose
  const picked = (name: string) => ({ kind: 'ask', action: 'call', among: [{ conversationId: `c-${name.toLowerCase()}`, name }], byModel: true });
  assert.deepEqual(await answer('Ja, claro.', add('Clara', 'Carla'), ['c-clara', 'c-carla'], 'Carla'), picked('Carla'));
});

test('a "no" behind the last place the name was heard: that person is not called straight away', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  const call = says('call', 'Thomas'), asks = (...among: object[]) => ({ kind: 'ask', action: 'call', among });
  for (const words of ['Ruf Thomas an. Ach nein, warte, klar.', 'Call Thomas no wait', 'Call Thomas. No, wait, klarer. Mission complete']) {
    assert.deepEqual(await read(words, call), asks(thomas), words);
    assert.deepEqual(await read({ words, amid: true }, call), { kind: 'more' }, `${words}: nobody is asked while they speak`);
  }
  for (const [words, question] of [['Call Thomas. It is about the offer. No, way klarer.', asks(thomas)], ['Call Thomas. It is about the offer. No, wait, Hanna.', asks(hanna, thomas)]] as const) {
    assert.deepEqual(await read({ words, places: true }, call), { ...question, text: words }, 'the topic stays, and who was named behind it comes first');
    assert.deepEqual(await read({ words, amid: true }, call), { kind: 'more' });
    assert.deepEqual(await read(words, call), { kind: 'more' }, 'an older phone cannot keep the topic with the question');
    assert.deepEqual(await read({ words, final: true }, call), { kind: 'request', text: words });
  }
  const long = 'Call Thomas. It is about the offer for the new kitchen on Main Street, and he waits for it. No, way klarer.';
  assert.deepEqual(await read(long, call), { kind: 'more' });
  assert.deepEqual(await read({ words: long, final: true }, call), { kind: 'request', text: long });
  for (const words of ['No, call Thomas.', 'Not Hanna. No, call Thomas.', 'Call Thomas. There is no hurry, it is about the offer.', 'Ruf Thomas an, ich habe keine Eile.']) assert.deepEqual(await read(words, call), { kind: 'call', ...thomas }, words);
  assert.deepEqual(await read({ words: 'Thomas bitte, nein, klarer', asked: { action: 'call', among: ['c-thomas', 'c-hanna'] } }, call), { ...asks(thomas), byModel: true }, 'nor in an answer');
  // a correction of something told is read as a call to whom it names: only an order that was taken back makes it one (24.12.2026)
  for (const words of ['Yesterday I called Thomas. It was about the offer. No, wait, it was Hanna.', 'Gestern habe ich Thomas angerufen. Nein, warte, es war Hanna.']) {
    const text = words.slice(0, words.lastIndexOf('. ') + 1);
    assert.deepEqual(await read({ words, places: true }, says('call', 'Hanna')), { ...asks(hanna, thomas), text }, words);
    assert.deepEqual(await read(words, says('call', 'Hanna')), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, final: true }, says('call', 'Hanna')), { kind: 'request', text: words });
    assert.deepEqual(await read({ words, amid: true }, says('call', 'Hanna')), { kind: 'more' });
  }
  assert.deepEqual(await read('No, wait, Hanna.', says('call', 'Hanna')), asks(hanna), 'the order itself was not heard');
  for (const words of ['Thomas is ill. No, call Hanna.', 'I saw Thomas on Monday. No, wait, on Tuesday. Call Hanna.']) assert.equal((await read(words, says('call', 'Hanna'))).kind, 'call', words);
  const french = says('call', 'Thomas', { back: taken('Appelle Thomas. ', 'Non, ', 'attends, ', 'Hanna.') });
  assert.deepEqual(await read('Appelle Thomas. Non, attends, Hanna.', french), asks(hanna, thomas), 'taken back in a language whose "no" the code does not know');
});

test('an answer that is no yes to them reaches nobody, however sure the model is of it', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' }, text = 'The tiles come on Monday.';
  const one = ['c-thomas'], two = ['c-thomas', 'c-hanna'], sure = { sure: 0.95 };
  const other = ['Mein lieber Hanna.', 'Nein, lieber Hanna.', 'Nah, Hanna.', 'Non, Hanna.', 'Nie, Hanna.', 'Hayır, Hanna.', 'No, mejor Hanna.', 'Okay, lieber Hanna.', 'Nicht Thomas, Hanna.', 'Hannah was.', 'Nein, hannawarte.'];
  const refusal = ['Kein Thomas.', 'Nicht Thomas.', 'Thomas nicht.', 'Thomas, non.', 'Ruf Thomas nicht an.', "Don't call Thomas.", 'Mein.', 'Nie.', 'Hayır.', 'Not now.', 'Lieber nicht.', 'Ne, lass.', 'Why? No.', 'Ihn? Nein.', 'Ja, aber nicht jetzt.',
    "Ok, don't call him.", "Ok, don't ask him.", "Ok, don't worry about calling him.", "Don't call him.", 'Ja, ruf ihn nicht an.', 'Yes, but not yet.', 'Ja, aber nicht heute.', 'Forget it.', 'Vergiss es.', 'Okay, lass es.', 'Wrong person.', 'Falsch.', 'Someone else.', 'Neither.', 'Keinen von beiden.', 'Nobody.'];
  for (const [list, among] of [[other, [hanna, thomas]], [refusal, [thomas]]] as const) for (const words of list) for (const asked of [one, two]) {
    assert.deepEqual(await read({ words, asked: { action: 'call', among: asked } }, says('call', 'Thomas', sure)), { kind: 'ask', action: 'call', among, byModel: true }, `${words} (${asked.length})`);
    assert.deepEqual(await read({ words, final: true, asked: { action: 'tell', among: asked, text } }, says('tell', 'Thomas', sure)), { kind: 'ask', action: 'tell', among, text, byModel: true }, `${words}: a message (${asked.length})`);
  }
  for (const words of ['Na klar.', 'Ja, ruf ihn an.', 'Ruf ihn an, ne?', 'Why not.', 'Warum nicht Thomas?', 'Thomas, nicht Hanna.', 'Nicht Hanna.', 'Yes, no rush.', 'Ja, wegen Hanna.', 'Evet.', 'Mach das.',
    'Klar, kein Problem.', 'No problem, call him.', 'Oui, pas de problème.', 'Sí, no hay problema.', 'Tak, nie ma problemu.', 'Ja, keine Eile.', 'Yes, no doubt.',
    'Ja, kein Thema.', 'Ja, kein Stress.', 'Klar, kein Ding.', "Yes, don't worry.", 'Yeah, no biggie.', 'Yes, not a problem.', 'Ja, ist nicht schlimm.', 'Yes, no one else.', 'Ja, sonst niemand.', 'Yes, and nobody else.', "Yes, don't ask again.", 'Ja, warum denn nicht.', 'Sí, no pasa nada.', 'Oui, pas grave.']) {
    assert.deepEqual(await read({ words, asked: { action: 'call', among: one } }, says('call', 'Thomas', sure)), { kind: 'call', ...thomas, ...(words === 'Evet.' ? {} : { byModel: true }) }, words); // "Evet" is a yes the code knows itself
  }
  for (const words of ['Yes. No. Hanna is the one I need today.', 'Ja, Thomas. Nein, Hanna.', 'Yes, Thomas. No, I said Hanna.', 'Thomas, yes. No. It is Hanna I want.']) assert.deepEqual(await read({ words, asked: { action: 'call', among: one } }, says('call', 'Thomas', sure)), { kind: 'ask', action: 'call', among: [hanna, thomas], byModel: true }, words);
  for (const words of ['Nein, nicht Hanna.', 'Not the second one.', 'Thomas, not the other one.']) {
    assert.deepEqual(await read({ words, final: true, asked: { action: 'call', among: two } }, says('call', 'Thomas', sure)), { kind: 'call', ...thomas, byModel: true }, words);
  }
  for (const words of ['No, call him.', 'Nein, ruf ihn an.']) assert.deepEqual(await read({ words, final: true, asked: { action: 'tell', among: one, text } }, says('call', 'Thomas', sure)), { kind: 'call', ...thomas, text }, `${words}: the message is turned down, not he`);
});

test('a harmless "no" behind a clear order rings at once', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  const long = 'Call Thomas. No rush, it is only about the offer for the new kitchen on Main Street and the tiles.';
  for (const words of [
    'Call Thomas. No rush.', 'Call Thomas, no hurry.', 'Call Thomas. No problem if he is busy.', 'Call Thomas. No idea why he does not answer.', 'Call Thomas. Tell him no.', 'Ruf Thomas an. Nein sagen kann er ja immer noch.', long,
    'Ruf Thomas an, ne?', 'Ruf Thomas an, es eilt nicht, ne?', 'Ruf Thomas an. Ne, der wartet schon.', 'Llama a Thomas, no es urgente.', 'Llama a Thomas. No contesta desde el lunes.', 'Appelle Thomas. Ne traîne pas.', 'Liga para o Thomas, no celular.', "Thomas'ı ara, ne yaptığını sor.",
  ]) {
    const said = await read(words, says('call', 'Thomas'));
    assert.deepEqual([said.kind, 'conversationId' in said && said.conversationId], ['call', 'c-thomas'], words);
  }
  for (const words of ['Thomas, please, no rush', 'Der Thomas natürlich, ne']) assert.equal((await read({ words, final: true, asked: { action: 'call', among: ['c-thomas', 'c-hanna'] } }, says('call', 'Thomas'))).kind, 'call', words);
  for (const words of ['Thomas está enfermo. No puede venir, llama a Hanna.', 'Thomas is ill. No chance that he comes to the meeting with the printer on Monday, so call Hanna.']) assert.equal((await read(words, says('call', 'Hanna'))).kind, 'call', words);
  const why = says('call', 'Hanna', { back: taken('Call Thomas. ', 'No, ', 'wait, ', 'Hanna. ', 'It is about the offer.') });
  assert.deepEqual(await read('Call Thomas. No, wait, Hanna. It is about the offer.', why), { kind: 'call', ...hanna }, 'the reason behind the correction is for the new name');
  assert.deepEqual(await read('Call Thomas. No klarer.', says('call', 'Thomas', { sure: 0.55 })), { kind: 'ask', action: 'call', among: [thomas] }, 'any "no" counts when the model is not very sure');
  // read as a message: what stands behind the order is too short to be one
  for (const words of ['Call Thomas. Tell him no.', 'Ruf Thomas an. Sag ihm nein.', 'Call Thomas. Tell him no. Mission complete']) assert.deepEqual(await read({ words, places: true }, says('tell', 'Thomas')), { kind: 'call', ...thomas }, words);
  for (const words of ['Call Thomas. Tell him the tiles come on Monday.', 'Tell Thomas no.', 'Thomas. Tell him no.']) assert.equal((await read({ words, places: true, final: true }, says('tell', 'Thomas'))).kind, 'note', words);
  // A correction can need clarification. A cancellation offers nobody to call.
  for (const [order, ...no] of [['Appelle Thomas. ', 'Non, ', 'laisse tomber.'], ['Call Thomas. ', 'Actually, ', 'forget it.'], ['Zadzwoń do Thomas. ', 'Nie, ', 'czekaj, ', 'do Clary.'], ['Llama a Thomas. ', 'Mejor no.']]) {
    const words = order + no.join('');
    const found = await read(words, says('call', 'Thomas', { back: taken(order, ...no) }));
    assert.deepEqual(found, words.includes('czekaj') ? { kind: 'ask', action: 'call', among: [thomas] } : { kind: 'more' }, words);
  }
});

test('a "no" of another language, or giving it up, rings nobody also when nothing said what was taken back', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  const call = says('call', 'Thomas'); // the question what was taken back got no answer, or a wrong one: `back` is missing
  for (const words of ['Appelle Thomas. Non, laisse tomber.', 'Appelle Thomas. Ah non, c’est trop tard.', 'Zadzwoń do Thomas. Nie, zostaw.', 'Liga para o Thomas. Não, deixa.', 'Ring Thomas. Nej, glöm det.', 'Thomas’ı ara. Hayır, boş ver.', 'Позвони Thomas. Нет, не надо.',
    'Call Thomas. Actually, forget it.', 'Call Thomas. Never mind.', 'Ruf Thomas an. Ach, vergiss es.', 'Ruf Thomas an, lass mal.', 'Llama a Thomas. Olvídalo.',
    'Ruf Thomas an. Lass gut sein.', 'Ruf Thomas an. Lieber doch nicht.', 'Ruf Thomas an. Hat sich erledigt.', 'Call Thomas. Don’t bother.', 'Call Thomas. Scratch that.', 'Appelle Thomas. En fait non.', 'Appelle Thomas. Oublie ça.', 'Zadzwoń do Thomas. Jednak nie.', 'Llama a Thomas. Mejor no.', 'Chiama Thomas. Lascia stare.', 'Bel Thomas. Laat maar.',
    'Call Thomas. Actually, forget it. Thomas is busy.', 'Ruf Thomas an. Vergiss es. Thomas hat keine Zeit.',
    // with an ending his name is not found
    'Zadzwoń do Thomasa. Nie, zostaw.', 'Zadzwoń do Thomasa. Jednak nie.', 'Позвони Томасу. Нет.', 'Позвони Томасу. Не надо.', 'Call the tax guy. Never mind, tomorrow.', 'Call the tax guy. Don’t call him.']) {
    for (const places of [false, true]) {
      assert.deepEqual(await read({ words, places }, call), { kind: 'more' }, words);
      assert.deepEqual(await read({ words, places, final: true }, call), { kind: 'request', text: words }, words);
    }
    assert.deepEqual(await read({ words, amid: true }, call), { kind: 'more' }, words);
  }
  for (const words of ['Appelle Thomas non, c’est trop tard.', 'Call Thomas. No, Thomas is busy.', 'Call the tax guy. No, wait.', 'Zadzwoń do Thomasa. Nie, zadzwoń do Clary.']) {
    const { text, ...found }: { kind: string; text?: string } = await read({ words, places: true }, call);
    assert.deepEqual(found, { kind: 'ask', action: 'call', among: [thomas] }, words);
    assert.deepEqual(await read(words, call), text ? { kind: 'more' } : found, `${words}: an older phone is asked only when no word is lost over it`);
    assert.deepEqual(await read({ words, amid: true }, call), { kind: 'more' }, `${words}: he still speaks`);
  }
  for (const words of ['Call Thomas. Actually, forget it.', 'Okay, call Thomas. Never mind.', 'Ruf Thomas an. Lieber doch nicht.', 'Appelle Thomas. En fait non.', 'Zadzwoń do Thomasa. Nie, zostaw.', 'Позвони Томасу. Нет.']) {
    assert.deepEqual(await read({ words, places: true }, call), { kind: 'more' }, words);
  }
  for (const words of ['Call Thomas. Actually, forget it. The tiles for the new kitchen come tomorrow morning.', 'Call Thomas. No, never mind. Buy milk.', 'Call Thomas. Never mind. Milk.',
    'Buy milk. Call Thomas. No, just forget about that.', 'Milk. Call Thomas. Never mind.']) {
    assert.deepEqual(await read({ words, places: true, final: true }, call), { kind: 'request', text: words }, words);
  }
  const other = 'Appelle Thomas. Non, je voulais dire Hanna.';
  assert.deepEqual(await read({ words: other, places: true }, call), { kind: 'ask', action: 'call', among: [hanna, thomas], text: other }, 'who was named then comes first');
  for (const words of ['Appelle Thomas, non ?', 'Zadzwoń do Thomas, nie?', 'Zadzwoń do Thomas. Nie ma pośpiechu.', 'Liga para o Thomas. Não há pressa.', 'Appelle Thomas. Pas de presse.', 'Ruf Thomas an, lass es klingeln.', 'Call Thomas. Never mind the time.', 'Call Thomas, forget the tiles.', 'Call Thomas. Don’t call him Tom.',
    'Call Thomas. Never mind. Call Thomas.', 'Ruf Thomas an. Vergiss es. Ruf Thomas an.', 'Zadzwoń do Thomasa.', 'Zadzwoń do Thomasa. Nie ma pośpiechu.', 'Zadzwoń do Clary. Nie, zadzwoń do Thomasa.', 'Call the tax guy. No rush.', 'Call the tax guy.']) {
    assert.equal((await read(words, call)).kind, 'call', words);
  }
});

test('giving it up in other words, or an order not to call, rings nobody either', async () => {
  const asks = { kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }] }, call = says('call', 'Thomas');
  for (const words of ['Call Thomas. Do not call him.', 'Call Thomas. Don’t call Thomas.', 'Ruf Thomas an. Ruf Thomas bitte nicht an.', 'Call Thomas. Please don’t.', 'Call Thomas. Cancel the call.', 'Call Thomas. Actually no.', 'Call Thomas. Never mind that.', 'Call Thomas. Um, never mind.', 'Call Thomas. Please forget it.',
    'Ruf Thomas an. Vergiss es einfach.', 'Ruf Thomas an. Nicht anrufen.', 'Ruf Thomas an. Ähm, lass mal.', 'Llama a Thomas. Cancela.', 'Chiama Thomas. Annulla.', 'Zadzwoń do Thomasa. Nie dzwoń.', 'Ring Thomas. Nej tack.', 'Thomas’ı ara. Vazgeç.', 'Thomas’ı ara. Boşver.']) {
    assert.deepEqual(await read({ words, places: true }, call), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, places: true, final: true }, call), { kind: 'request', text: words }, words);
  }
  for (const words of ['Don’t call Thomas.', 'Please never call Thomas again.', 'Ruf Thomas nicht an.', 'Bitte nicht Thomas anrufen.']) {
    assert.deepEqual(await read({ words, places: true }, call).then(({ text, ...found }: { kind: string; text?: string }) => found), asks, words);
  }
  for (const words of ['Call Thomas. Actually, no rush.', 'Call Thomas. Never mind the noise.', 'Don’t forget to call Thomas.', 'Vergiss nicht, Thomas anzurufen.', 'Don’t call Hanna, call Thomas.', 'Ruf nicht Hanna an, ruf Thomas an.', 'Why don’t you call Thomas?']) assert.equal((await read({ words, places: true }, call)).kind, 'call', words);
});

test('a "no" or a "wait" behind the answer to a question back takes it back: nobody is rung, and nothing is sent', async () => {
  const hanna = { conversationId: 'c-hanna', name: 'Hanna' }, thomas = { conversationId: 'c-thomas', name: 'Thomas' }, text = 'The tiles come on Monday.';
  for (const asked of [{ action: 'call' as const, among: ['c-thomas', 'c-hanna'] }, { action: 'tell' as const, among: ['c-thomas', 'c-hanna'], text }]) {
    for (const words of ['The second one. No.', 'The second one, no.', 'Die zweite. Nein.', 'Hanna. No.', 'Hanna. Nein, bitte.']) {
      assert.deepEqual(await read({ words, places: true, asked }, says('stop')), { kind: 'stop' }, `${asked.action}: ${words}`);
      assert.equal((await read({ words, places: true, asked }, says(asked.action, 'Hanna'))).kind, 'ask', `${asked.action}: ${words}, also when the model misses it`);
    }
    for (const words of ['No, the second one.', 'Nein, die zweite.', 'No, no, the second one.', 'No, no, Hanna.', 'Nein, Hanna.']) assert.equal((await read({ words, final: true, places: true, asked }, /Hanna/.test(words) ? says(asked.action, 'Hanna') : nobody)).kind, asked.action === 'call' ? 'call' : 'send', `${words}: ahead of the name it only corrects`);
  }
  assert.deepEqual(await read({ words: 'Hanna. No.', places: true, asked: { action: 'call', among: ['c-thomas'] } }, says('call', 'Hanna')), { kind: 'ask', action: 'call', among: [hanna], byModel: true }, 'somebody the question was not about');
  const one = { action: 'call' as const, among: ['c-thomas'] };
  for (const asked of [one, { ...one, action: 'tell' as const, text }]) {
    for (const words of ['Yes, Thomas. Wait.', 'Ja, Thomas. Moment.', 'Thomas. Wait.', 'Okay, Thomas, wait.']) {
      assert.deepEqual(await read({ words, places: true, asked }, says(asked.action, 'Thomas')), { ...asked, kind: 'ask', among: [thomas], byModel: true }, `${asked.action}: ${words}`);
    }
    assert.deepEqual(await read({ words: 'Okay, Thomas, stop.', places: true, asked }, says(asked.action, 'Thomas')), { kind: 'stop' });
    assert.equal((await read({ words: 'Yes, Thomas.', places: true, asked })).kind, asked.action === 'tell' ? 'send' : 'call');
  }
  for (const words of ['Yes. Wait.', 'Ja, lass.', 'Ja. Moment.', 'Okay, stop.']) assert.notEqual((await read({ words, places: true, asked: one }, says('call', 'Thomas'))).kind, 'call', words);
  for (const words of ['Yes.', 'Ja, bitte.', 'Yes, Thomas.']) assert.deepEqual(await read({ words, places: true, asked: one }), { kind: 'call', ...thomas }, words);
});

test('a note beside a cancelled call stays in the draft instead of becoming a call topic', async () => {
  const call = says('call', 'Thomas');
  const words = 'Call Thomas. Never mind. Buy milk.';
  const marked = says('call', 'Thomas', { back: [{ at: 3, text: 'Call Thomas. ' }, { at: 2, text: 'Never mind. ' }] });
  assert.deepEqual(await read({ words, places: true }, marked), { kind: 'more' });
  assert.deepEqual(await read(words, marked), { kind: 'more' });
  assert.deepEqual(await read({ words, final: true }, marked), { kind: 'request', text: words });
  for (const words of ['Buy milk. Call Thomas. No.', 'Call Thomas. No. Buy milk.', 'Call Thomas. No, buy milk.', 'Milch kaufen. Ruf Thomas an. Nein.', 'Kup mleko. Zadzwoń do Thomasa. Nie, zostaw.']) {
    assert.deepEqual(await read({ words, places: true }, call), { kind: 'more' }, words);
    assert.deepEqual(await read(words, call), { kind: 'more' }, `${words}: an older phone would lose it over the question`);
    assert.deepEqual(await read({ words, final: true }, call), { kind: 'request', text: words }, `${words}: and it goes back whole`);
  }
  for (const words of ['Call Thomas. No.', 'Call Thomas, no', 'Ruf Thomas an, nein.', 'Ruf Thomas an. Nein.', 'Zadzwoń do Thomasa. Nie, zostaw.']) for (const places of [true, false]) assert.deepEqual(await read({ words, places }, call), { kind: 'more' }, words);
});

test('a dictation before an order that has to be asked back goes along with the question', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, asks = { kind: 'ask', action: 'call', among: [thomas] };
  const words = 'Die Fliesen für die neue Küche kommen morgen früh. Ruf Thomas an. Nein, klar.', text = 'Die Fliesen für die neue Küche kommen morgen früh. Nein, klar.';
  assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { ...asks, text });
  assert.deepEqual(await read({ words: 'Ja', places: true, asked: { action: 'call', among: ['c-thomas'], text } }), { kind: 'call', ...thomas, text }, 'and yes calls him with it');
  assert.deepEqual(await read({ words: 'Die Fliesen für die Küche kommen morgen. Ruf Thomas an.', places: true }, says('call', 'Thomas', { sure: 0.5 })), { ...asks, text: 'Die Fliesen für die Küche kommen morgen.' }, 'also when the model is not sure');
  assert.deepEqual(await read({ words: 'Die Fliesen für die Küche kommen morgen. Ruf Thomas an.', places: true, final: true }, none), { kind: 'request', text: 'Die Fliesen für die Küche kommen morgen. Ruf Thomas an.' }, 'and when none answers');
  for (const [short, sure] of [['Call Thomas. No, way klarer.', 0.95], ['Hejoter kalla.', 0.55]] as const) assert.deepEqual(await read({ words: short, places: true }, says('call', 'Thomas', { sure })), asks, short);
  assert.deepEqual(await read(words, says('call', 'Thomas')), { kind: 'more' }, 'an older phone could not give it back: it is not asked');
});

test('a message goes to nobody the words only say was called: told, it stays; corrected, it is asked back', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  for (const words of [
    'Gestern habe ich dem Handy gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen.', 'Gestern habe ich dem Handy gesagt. Uf Thomas an. Das hat jemand anderen angerufen.', 'Yesterday I said to the phone. Call Thomas. And it called somebody else.', 'Im Film sagt der Mann dann. Ruf Thomas an.', 'Gestern sagte sie zu mir. Ruf Thomas an.', 'In the film he says then. Call Thomas.', 'I told my mother about it. It called Thomas at night.',
    'Ayer le dije al teléfono. Llama a Thomas. Y llamó a otra persona.', 'Wczoraj powiedziałem do telefonu. Zadzwoń do Thomasa. I zadzwonił do kogoś innego.', "Hier j'ai parlé au téléphone. Appelle Thomas. Et il a appelé quelqu'un d'autre.",
  ]) for (const [want, name] of [['tell', 'Thomas'], ['add', 'Thomas'], ['tell']] as const) {
    const tell = says(want, name);
    assert.deepEqual(await read({ words, places: true }, tell), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, places: true, amid: true }, tell), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, places: true, final: true }, tell), { kind: 'request', text: words }, 'it stays in the line it was said in');
    assert.deepEqual(await read({ words: `${words} Mission complete`, places: true }, tell), { kind: 'send', text: words.replace(/\.$/, '') }, 'the end word sends it, but not to him');
  }
  const last = { words: 'Er sagt, er ist jetzt frei. Ruf Thomas an.', places: true };
  assert.deepEqual(await read(last, says('tell', 'Thomas')), { kind: 'ask', action: 'call', among: [thomas], text: 'Er sagt, er ist jetzt frei.' }, 'an order with nothing behind it may be one');
  assert.deepEqual(await read({ ...last, amid: true }, says('tell', 'Thomas')), { kind: 'more' });
  const called = 'called Thomas. It is about the offer for the new kitchen no, wait, Hanna.';
  for (const words of [called, `Hey, Oliver, ${called}`]) for (const way of ['called', 'doubt', 'places']) {
    const heard: Model = async (ask) => ({ ...(await says('tell', 'Hanna')(ask))!, called: words === called ? '' : 'Hey, Oliver,', meant: 'yes' });
    const { meant, ...said } = await read({ words, places: true, [way]: true }, heard);
    assert.deepEqual(said, { kind: 'ask', action: 'call', among: [hanna, thomas] }, `${way}: ${words}`);
    assert.equal((await read({ words, places: true, [way]: true, amid: true }, heard)).kind, 'more', 'nobody is asked while they speak');
  }
  assert.deepEqual(await read({ words: 'Thomas, the tiles come on Monday. No, wait, Hanna.', places: true }, says('tell', 'Hanna')), { kind: 'ask', action: 'tell', among: [hanna, thomas], text: 'Thomas, the tiles come on Monday. No, wait, Hanna.' });
});

test('a call whose "no, wait" was lost is no message to the first one: both are asked about', async () => {
  for (const words of ['kalde Thomas Snow. Hanna.', 'Call Thomas Snow. Hanna.', 'Call Thomas Snow. The one from work. Hanna.']) {
    const { kind, action, among } = await read({ words, places: true }, says('tell', 'Thomas')) as { kind: string; action?: string; among?: { name: string }[] };
    assert.deepEqual({ kind, action, among: among?.map((one) => one.name).sort() }, { kind: 'ask', action: 'call', among: ['Hanna', 'Thomas'] }, words);
    assert.equal((await read({ words, places: true, amid: true }, says('tell', 'Thomas'))).kind, 'more', `nobody is asked while they speak: ${words}`);
  }
  // a message that only names somebody at its end still goes out
  for (const words of ['Tell Thomas the tiles are here. Hanna.', 'Thomas, the tiles come on Monday. Hanna.']) assert.deepEqual(await read({ words, places: true }, says('tell', 'Thomas')), { kind: 'note', text: words, to: { kind: 'chat', id: 'c-thomas', name: 'Thomas' } }, words);
});

test('a "call" that was taken for the end of our name still counts: what is left is no message to who was to be rung', async () => {
  const asks = (text: string) => ({ kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }], text });
  const rest = 'Thomas Snow wei klar.', sent = (text: string) => ({ kind: 'note', text, to: { kind: 'chat', id: 'c-thomas', name: 'Thomas' } });
  const heard = (called: string): Model => async (ask) => ({ ...(await says('tell', 'Thomas', { sure: 0.76 })(ask))!, called, meant: 'yes' });
  for (const called of ['Heyaar kalt,', 'Hey, order cold,', 'Hey Otto called', 'He called,']) for (const way of ['called', 'doubt']) for (const final of [false, true]) {
    const { meant, ...said } = await read({ words: `${called} ${rest}`, places: true, final, [way]: true }, heard(called)) as { meant?: string };
    assert.deepEqual(said, asks(rest), `${way}: ${called}`);
  }
  for (const words of [`Kalt, ${rest}`, `Call, ${rest}`]) assert.deepEqual(await read({ words: `Heyaar ${words}`, places: true, called: true }, heard('Heyaar')), asks(words), words);
  // the name alone behind it: asked too, and nobody is rung on a guess
  for (const way of ['called', 'doubt']) for (const called of ['Heyaar kalt', 'Heyaar kalt,']) {
    const bare = await read({ words: 'Heyaar kalt, Thomas.', places: true, final: true, [way]: true }, heard(called)) as { kind: string; action?: string };
    assert.deepEqual([bare.kind, bare.action], ['ask', 'call'], `${way}: ${called}`);
  }
  // what somebody else said is read as it is behind any other end of our name
  const quoted = (called: string) => read({ words: `${called} She said to me. Call Thomas and tell him that the offer is ready.`, places: true, called: true, final: true }, heard(called));
  assert.deepEqual(await quoted('Heyaar kalt,'), await quoted('Hey, order,'));
  // an order to tell him, and every other end of our name, still write to him at once
  for (const [called, text] of [['Heyaar kalt,', 'Tell Thomas the tiles are here.'], ['Hey, order,', 'Thomas, the tiles come on Monday.'], ['Hey, cool,', 'Thomas, the tiles come on Monday.']]) {
    assert.deepEqual(await read({ words: `${called} ${text}`, places: true, called: true }, heard(called)), sent(text), `${called} ${text}`);
  }
  const told = ['Hanna called, Thomas, she needs the key.', 'Who called, Thomas?', 'Zu kalt, Thomas, die Fliesen halten nicht.', 'Sag Thomas, die kalte Suppe ist fertig.'];
  for (const text of [...told, 'Kalt, Thomas, zieh dich warm an.']) assert.deepEqual(await read({ words: text, places: true }, heard('')), sent(text), text);
  for (const text of told) assert.deepEqual(await read({ words: `Hey, order, ${text}`, places: true, called: true }, heard('Hey, order,')), sent(text), `called: ${text}`);
});

test('what was said beside the bare call goes along with the question: "no" does not lose it either', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  const asks = (among: object[], text?: string) => ({ kind: 'ask', action: 'call', among, ...(text ? { text } : {}) });
  const tiles = 'Call Thomas and say the tiles come on Monday.';
  for (const words of [
    tiles, 'Ruf Thomas an und erzähl ihm, dass ich später komme.', 'Llama a Thomas y cuéntale que llego tarde.', 'Bel Thomas en geef door dat ik later kom.', 'Called Thomas. The tiles come on Monday.', 'Wegen der Fliesen am Montag ruf Thomas an.',
    'Zadzwoń do Thomasa, płytki będą w poniedziałek.',
  ]) {
    for (const [want, sure] of [['tell', 0.95], ['call', 0.5]] as const) assert.deepEqual(await read({ words, places: true }, says(want, 'Thomas', { sure })), asks([thomas], words), `${want}: ${words}`);
    assert.deepEqual(await read({ words: 'Ja', places: true, asked: { action: 'call', among: ['c-thomas'], text: words } }), { kind: 'call', ...thomas, text: words }, 'yes calls him with it');
  }
  const plumber = 'Call the plumber and say the tiles come on Monday.';
  assert.deepEqual(await read({ words: plumber, places: true }, says('call')), asks([], plumber), 'and when nobody knows whom he meant');
  const anna = 'Call Anna and say the tiles come on Monday.';
  assert.deepEqual(await read({ words: anna, places: true }, says('call', 'Anna Meyer')), asks([MEYER, MAIER], anna), 'and when two have that name');
  assert.deepEqual(await read({ words: tiles, places: true, final: true }, none), asks([thomas], tiles), 'also when no model answers');
  assert.deepEqual(await read({ words: tiles }, says('tell', 'Thomas')), { kind: 'more' }, 'an older phone could not give it back');
  for (const words of [`${tiles} No, wait, Hanna.`, 'Call Thomas, and say the tiles come on Monday, no, wait, Hanna.', 'Call Thomas and say the tiles come on Monday no wait Hanna']) assert.deepEqual(await read({ words, places: true }, says('tell', 'Hanna')), asks([hanna, thomas], words), words);
  // the bare call has nothing to keep
  for (const words of ['Call Thomas.', 'Call Thomas, please.', 'Ruf bitte den Thomas an.', 'Zadzwoń do Thomasa.', "Thomas'ı ara.", 'Hey, Oliver, called Thomas.']) for (const [want, sure] of [['tell', 0.95], ['call', 0.5]] as const) {
    const found = await read({ words, places: true }, says(want, 'Thomas', { sure }));
    assert.equal('text' in found && found.text, false, `${want}: ${words} -> ${JSON.stringify(found)}`);
  }
});

test('a "no" the recognizer wrote without its comma takes the call back as well', async () => {
  for (const words of [
    'Call Thomas. No I meant Hanna.', 'Call Thomas. No actually Hanna.', 'Call Thomas no actually Hanna', 'Call Thomas. No, rather Hanna.', 'Llama a Thomas. No mejor a Hanna.',
    'Ruf Thomas an. Ne, Hanna.', 'Ruf Thomas an. Ne lieber Hanna.', 'Ruf Thomas an. Ach ne, warte, Hanna.', 'Ruf Thomas an ne Hanna',
  ]) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-thomas', name: 'Thomas' }] }, words);
  const idea = 'Call Thomas. No idea where Hanna is.';
  assert.deepEqual(await read({ words: idea, places: true }, says('call', 'Thomas')), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-thomas', name: 'Thomas' }], text: idea }, 'it may ask, and keeps what was said');
  for (const words of ['Call Thomas. No leave it.', 'Call Thomas. No cancel that.', 'Call Thomas. No let it be.', 'Llama a Thomas. No gracias.', 'Ruf Thomas an. Ne, lass mal.']) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { kind: 'more' }, words);
  for (const words of ['Ruf Thomas an, ne, es geht um das Angebot.', 'Ruf Thomas an. Ne, der wartet schon.', 'Ruf Thomas an, ne, Hanna wartet auch.', 'Ruf Thomas an, ne?', 'Llama a Thomas. No espera hasta mañana.', 'Call Thomas. No worries if he is busy.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
});

test('a "no" the recognizer made another word of: the other name behind the call is asked about, nobody is rung', async () => {
  const asks = { kind: 'ask', action: 'call', among: ['Hanna', 'Thomas'] };
  const whom = (found: Awaited<ReturnType<typeof read>>) => (found.kind === 'ask' ? { kind: found.kind, action: found.action, among: found.among.map((one) => one.name).sort() } : found);
  for (const words of [
    'er aut aruf Thomas an. Mein lieber Hanna.', 'Ruf Thomas an. Kein lieber Hanna.', 'Ruf Thomas an mein lieber Hanna', 'Ruf Thomas an. Ein Hanna.', 'Ruf Thomas an. Lieber Hanna.', 'Ruf Thomas an. Hanna.',
    'Call Thomas. Now, Hanna.', 'Call Thomas. Know, rather Hanna.', 'Call Thomas. Or rather Hanna.', 'Appelle Thomas. Non, Hanna.',
    'Ruf Thomas an. Ach was, Hanna.', 'Call Thomas. Not Thomas, Hanna.', 'Ruf Thomas an. Ne, nicht Thomas, Hanna.',
    'Ruf Thomas an. Ne, Hanna warte.', 'Ruf Thomas an. Ne Hanna warte.', 'Ruf Thomas an. Ne, Hanna mal warte.',
  ]) for (const sure of [0.6, 0.95]) {
    const found = await read({ words, places: true }, says('call', 'Thomas', { sure }));
    assert.deepEqual(whom(found), asks, `${sure}: ${words}`);
  }
  for (const words of ['Ruf Thomas an. Ne, doch nicht.', 'Ruf Thomas an. Ne, warte.', 'Ruf Thomas an. Ne, egal.', 'Call Thomas. No, scratch that.', 'Call Thomas. No hang on.', 'Call Thomas. No hold on.']) assert.notEqual((await read({ words, places: true }, says('call', 'Thomas', { sure: 0.95 }))).kind, 'call', words);
  for (const want of ['tell', 'add'] as const) {
    const found = await read({ words: 'Ruf Thomas an. Mein lieber Hanna.', places: true }, says(want, 'Hanna'));
    assert.deepEqual(whom(found), asks, `${want}: and nothing is written to her`);
  }
  assert.equal((await read({ words: 'Ruf Thomas an. Mein lieber Hanna.', places: true, amid: true }, says('call', 'Thomas'))).kind, 'more', 'nobody is asked while they speak');
  // a name that only belongs to the reason, or is left out in so many words, holds no call back
  for (const words of ['Call Thomas, not Hanna.', 'Ruf Thomas an, nicht Hanna.', 'Ruf Thomas an, nur nicht Hanna.', 'Ruf Thomas an, es geht um Hanna.', 'Call Thomas. It is about Hanna.', 'Ruf Thomas an, Hanna wartet auch.', 'Ruf Thomas an wegen Hanna.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
  // a message with a name ahead of it is still written
  const note = 'Thomas called. Hanna, the tiles come on Monday.';
  const found = await read({ words: note, places: true, final: true }, says('tell', 'Hanna'));
  assert.equal('to' in found && found.to?.name, 'Hanna', JSON.stringify(found));
});
test('a message whose person was taken back is asked back, also when the model missed it', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, hanna = { conversationId: 'c-hanna', name: 'Hanna' };
  for (const words of [
    'Tell Thomas the tiles come on Monday. No, Hanna.', 'Sag Thomas, die Fliesen kommen am Montag. Nein, lieber Hanna.', 'Sag Thomas, die Fliesen kommen am Montag. Mein lieber Hanna.', 'Tell Thomas the tiles come on Monday. No, wait, Hanna.',
    'Schreib Thomas, dass ich später komme. Ach nein, Hanna.', 'Sag Thomas, die Fliesen kommen am Montag. Nein, sag es Hanna.', 'Tell Thomas, no, Hanna, the tiles come on Monday.',
    'Tell Thomas the tiles come on Monday. No, not him, Hanna.', 'Sag Thomas, die Fliesen kommen am Montag. Nein, das war für Hanna.', 'Tell Thomas the tiles come on Monday. No, send that to Hanna.', 'Tell Thomas no, wait, Hanna, the tiles come on Monday.', 'Tell Thomas, no, Hanna that the tiles come on Monday.',
    'Tell Thomas the tiles come on Monday. Sorry, I meant Hanna.', 'Tell Thomas the tiles come on Monday. Not Thomas, Hanna.', 'Sag Thomas, die Fliesen kommen am Montag. Ich meine Hanna.', 'Dis à Thomas que le carrelage arrive lundi. Non, Hanna.',
  ]) for (const locked of [false, true]) {
    const { kind, action, among, text } = { action: '', among: [], text: '', ...await read({ words, places: true, final: true, locked }, says('tell', 'Thomas')) };
    assert.deepEqual({ kind, action, among, text }, { kind: 'ask', action: 'tell', among: [hanna, thomas], text: words }, words);
  }
  // a "no" or another name that belongs to the message holds none back
  for (const words of ['Tell Thomas no.', 'Sag Thomas nein.', 'Tell Thomas no, Hanna is not coming.', 'Sag Thomas, nein, Hanna kommt nicht.', 'Tell Thomas that Hanna said no.', 'Sag Thomas, es ist nicht Mila, nein, Hanna hat es gemacht.', 'Tell Thomas the tiles come on Monday, no rush.', 'Tell Thomas the answer is no. Hanna knows.',
    'Tell Thomas I meet him at ten. Now with Hanna.', 'Tell Thomas the box is not for Hanna.', 'Hey, thank you Thomas.', 'Hey, good morning Thomas.', 'He is late, Thomas.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.deepEqual([found.kind, 'to' in found && found.to?.name], ['note', 'Thomas'], words);
  }
  for (const words of ['Tell Thomas the tiles come. No, forget it.', 'Sag Thomas, die Fliesen kommen. Nein, doch nicht.']) assert.deepEqual(await read({ words, places: true, final: true }, says('tell', 'Thomas')), { kind: 'ask', action: 'tell', among: [thomas], text: words }, 'taken back for nobody');
  // a polite word behind the other name of a call
  assert.deepEqual(await read({ words: 'Ruf Thomas an. Hanna bitte.', places: true }, says('call', 'Thomas')), { kind: 'ask', action: 'call', among: [thomas, hanna] });
  for (const words of ['Ruf Thomas an. Mein lieber Hanna, bitte.', 'Call Thomas. Know, Hanna, please.']) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { kind: 'ask', action: 'call', among: [hanna, thomas] }, words);
  for (const words of ['Ruf Thomas an, bitte.', 'Call Thomas, not Hanna, please.', 'Ruf Thomas an. Er soll Hanna bitte grüßen.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
});

test('a message the words write to somebody goes without a question', async () => {
  for (const [name, ...said] of [
    ['Thomas', 'Sag Thomas, die Fliesen kommen am Montag.', 'Thomas, die Fliesen kommen Montag.', 'Tell Thomas I called Hanna.', 'Thomas, the tiles come on Monday.',
      'Thomas, ruf mich bitte nach dem Termin an.', 'Thomas, call me back after the meeting.', 'Thomas, no rush with the tiles.', 'Dile a Thomas que las baldosas llegan el lunes.', 'Thomas, las baldosas llegan el lunes.', 'Dis à Thomas que le carrelage arrive lundi.', 'Powiedz Thomasowi, że płytki będą w poniedziałek.'],
    ['Hanna', 'Schreib Hanna, dass ich Thomas angerufen habe.', 'Tell Thomas, no wait, Hanna, the tiles come on Monday.', 'Sag Thomas, nein warte, Hanna, die Fliesen kommen am Montag.', 'Escribe a Hanna que he llamado a Thomas.', 'Di a Thomas che oggi arrivo tardi. No, aspetta, a Hanna.', "Dì a Thomas, no aspetta, a Hanna, che arrivo tardi.", 'Écris à Hanna que j’ai appelé Thomas.', 'Hanna, I called Thomas about the tiles.', 'Hanna, ich habe Thomas wegen der Fliesen angerufen.'],
  ]) for (const words of said) {
    const found = await read({ words, places: true, final: true }, says('tell', name));
    assert.equal('to' in found && found.to?.name, name, `${words} -> ${JSON.stringify(found)}`);
  }
});

test('a name with only small words around it is no message: it is asked back, and nothing is sent', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, asks = { kind: 'ask', action: 'call', among: [thomas] };
  // heard for "Hey Autark, ruf Thomas an.", and "Thomas an." was sent to him
  const bent: Model = async (ask) => ({ ...(await says('tell', 'Thomas', { sure: 0.86 })(ask))!, called: 'Hey, haut er grov', done: false });
  for (const final of [false, true]) assert.deepEqual(await read({ words: 'Hey, haut er grov Thomas an.', called: true, places: true, final }, bent), asks);
  for (const words of ['Thomas an.', 'Den Thomas bitte an.', 'Thomas, bitte. Mission complete']) assert.deepEqual(await read({ words, places: true, final: true }, says('tell', 'Thomas')), asks, words);
  assert.deepEqual(await read({ words: 'Thomas an', places: true, amid: true }, says('tell', 'Thomas')), { kind: 'more' }, 'while somebody still speaks it is no question');
  for (const words of ['Thomas, bitte ins Meeting.', 'Thomas, meeting now, please.', 'Thomas, okay.', 'Thomas, kannst du?', 'Thomas, ja.', 'Tell Thomas yes.', 'Sag Thomas bitte.', 'Thomas, morgen.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.deepEqual([found.kind, 'to' in found && found.to?.name], ['note', 'Thomas'], words);
  }
});

test('two people with one first name: the question names both, and the one who was said in full is not mistaken for the other', async () => {
  const berger = { conversationId: 'c-berger', name: 'Thomas Berger' }, huber = { conversationId: 'c-huber', name: 'Thomas Huber' };
  const two = [chat('c-berger', 'Thomas Berger', ['berger']), chat('c-huber', 'Thomas Huber', ['huber']), chat('c-hanna', 'Hanna', ['hanna'])];
  const asks = (...among: object[]) => ({ kind: 'ask', action: 'call', among });
  for (const words of ['Thomas an.', 'Den Thomas bitte an.', 'Er sagt, er ist jetzt frei. Ruf Thomas an.']) {
    const found = await read({ words, places: true }, says('tell', 'Thomas Berger'), [], two);
    assert.deepEqual([found.kind, 'among' in found && found.among], ['ask', [berger, huber]], words);
  }
  assert.deepEqual(await read({ words: 'Thomas Berger an.', places: true }, says('tell', 'Thomas Berger'), [], two), asks(berger));
  for (const words of ['Thomas.', 'Thomas, bitte.']) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas Berger'), [], two), asks(berger, huber), words);
  // the words say Huber, the model picked Berger
  for (const words of ['Ruf bitte jetzt gleich mal den Thomas Huber an.', 'Call Thomas Huber about the tiles, please.']) {
    const found = await read({ words, places: true }, says('call', 'Thomas Berger', { sure: 0.97 }), [], two);
    assert.deepEqual([found.kind, 'among' in found && found.among], ['ask', [berger, huber]], words);
  }
  const told = await read({ words: 'Tell Thomas Huber the tiles come on Monday.', places: true }, says('tell', 'Thomas Berger', { sure: 0.97 }), [], two);
  assert.deepEqual([told.kind, 'among' in told && told.among], ['ask', [berger, huber]], 'nor does he get the message');
  for (const [want, kind] of [['call', 'call'], ['tell', 'note']] as const) assert.equal((await read({ words: want === 'call' ? 'Ruf bitte jetzt gleich mal den Thomas Huber an.' : 'Tell Thomas Huber the tiles come on Monday.', places: true }, says(want, 'Thomas Huber', { sure: 0.97 }), [], two)).kind, kind);
});

test('an order somebody tells about rings nobody and writes to nobody; one that is given counts', async () => {
  for (const words of [
    'She said to me. Call Thomas and tell him that the offer is ready.', 'She said to me, call Thomas and tell him that the offer is ready.', 'Yesterday I called Thomas and told him that the offer is ready.', 'I said to the phone. Call Thomas.',
    'Sie hat zu mir gesagt. Ruf Thomas an und sag ihm, dass das Angebot fertig ist.', 'Gestern habe ich Thomas angerufen und ihm gesagt, dass das Angebot fertig ist.', 'Meine Frau meinte, ruf Thomas an und sag ihm, dass wir kommen.', 'Ella me dijo. Llama a Thomas y dile que la oferta está lista.',
    "Elle m'a dit. Appelle Thomas et dis-lui que l'offre est prête.", 'Mi ha detto. Chiama Thomas e digli che arrivo.', 'Powiedziała do mnie. Zadzwoń do Thomasa i powiedz mu, że oferta jest gotowa.', "Dün telefona söyledim. Thomas'ı ara.",
  ]) for (const want of ['call', 'tell'] as const) for (const final of [false, true]) {
    const found = await read({ words, places: true, final }, says(want, 'Thomas'));
    assert.ok(['more', 'request', 'ask'].includes(found.kind), `${want}: ${words} -> ${JSON.stringify(found)}`);
  }
  for (const words of [
    'I told you, call Thomas.', 'I said, call Thomas!', 'Wie gesagt, ruf Thomas an.', 'Ich habe es dir doch gesagt. Ruf Thomas an.', 'Yesterday I called Thomas. Call him again.', 'Thomas hat mich angerufen. Ruf ihn bitte zurück.', 'Gestern habe ich Thomas angerufen. Ruf Thomas nochmal an.',
    'Hanna said yes. Call Thomas.', 'Hanna hat gesagt, das Angebot ist fertig. Ruf Thomas an.',
    'Hanna hat Ja gesagt. Ruf Thomas an.', 'Nobody told me. Call Thomas.', 'Er hat nichts gesagt. Ruf Thomas an.', 'Hat Hanna was gesagt? Ruf Thomas an.', 'What have they told us? Call Thomas.',
  ]) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
});

test('a past call behind a quote is not a fresh order, even when the subject was lost', async () => {
  const quote = 'Yesterday, I told the phone. Call Thomas.';
  for (const tail of ['And called somebody else.', 'And phoned Thomas.', 'And rang Thomas.', 'And dialled him.']) {
    const words = quote + ' ' + tail;
    for (const final of [false, true]) {
      const found = await read({ words, places: true, final }, says('call', 'Thomas'));
      assert.ok(['ask', 'more', 'request'].includes(found.kind), words + ' -> ' + found.kind);
    }
  }
  for (const tail of ['Now call him again.', 'And call Thomas again.']) {
    assert.equal((await read({ words: quote + ' ' + tail, places: true }, says('call', 'Thomas'))).kind, 'call', tail);
  }
});

test('a name the model invents beside a reported order gets neither a message nor a call', async () => {
  for (const words of [
    'Gestern habe ich dem Handy gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen.',
    'Yesterday I told the phone. Call Thomas and tell him we are ready.',
  ]) for (const want of ['tell', 'add', 'call'] as const) for (const final of [false, true]) {
    const found = await read({ words, places: true, locked: true, final }, says(want, 'Hanna', { sure: 0.86 }));
    assert.ok(['ask', 'more', 'request'].includes(found.kind), want + ': ' + words + ' -> ' + JSON.stringify(found));
  }
  const words = 'Tell Hanna what I said to the phone. Call Thomas.';
  const found = await read({ words, places: true }, says('tell', 'Hanna'));
  assert.equal(found.kind === 'note' && found.to?.id, 'c-hanna', 'Hanna is the stated recipient');
});

test('a time or repetition can still introduce a quote: ask before ringing', async () => {
  for (const words of ['She said it twice. Call Thomas.', 'Me escribió ayer. Llama a Thomas.', 'She wrote to me yesterday. Call Thomas.']) {
    for (const final of [false, true]) {
      const found = await read({ words, places: true, final }, says('call', 'Thomas', { sure: 0.99 }));
      assert.ok(found.kind === 'ask' && found.action === 'call', words);
      assert.deepEqual(found.among, [{ conversationId: 'c-thomas', name: 'Thomas' }], words);
    }
  }
  for (const words of ['She said yes twice. Call Thomas.', 'Me escribió que ya llegó ayer. Llama a Thomas.', 'She wrote about it yesterday. Call Thomas.']) {
    assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
  }
});

test('somebody told about in one breath, and a message of nothing, reach nobody', async () => {
  for (const words of ['She said call Thomas and tell him that the offer is ready.', 'I heard her say call Thomas and tell him yes.', 'Sie hat gesagt ruf Thomas an und sag ihm, dass wir kommen.']) for (const want of ['call', 'tell'] as const) {
    const found = await read({ words, places: true, final: true }, says(want, 'Thomas'));
    assert.ok(['request', 'ask'].includes(found.kind), `${want}: ${words} -> ${JSON.stringify(found)}`);
  }
  for (const words of ['Sag Thomas nichts von der Feier.', 'Erzähl Thomas nichts von der Feier.', 'Sag nichts zu Thomas.', 'Tell Thomas nothing about the party.', 'Ne dis rien à Thomas.', 'No le digas nada a Thomas.', 'Nie mów nic Thomasowi.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.ok(found.kind !== 'note' || !found.to, `${words} -> ${JSON.stringify(found)}`);
  }
  for (const words of ['Tell Thomas nothing works.', 'Sag Thomas, dass nichts mehr geht.', 'Thomas, nichts geht mehr.', 'Schreib Thomas, nichts davon stimmt.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.ok(found.kind === 'note' && found.to, `${words} -> ${JSON.stringify(found)}`);
  }
});

test('asked about one, "the other one" is no yes to them, and nobody is guessed for it', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, one = ['c-thomas'], sure = { sure: 0.99 };
  for (const words of ['Ja, den anderen.', 'Yes, the other one.', 'Ja, ruf den anderen an.', 'Yes, please call the other one.', 'Sí, llama al otro.', "Oui, appelle l'autre.", 'Ja, bel de andere.']) for (const name of ['Thomas', 'Hanna']) {
    assert.notEqual((await read({ words, asked: { action: 'call', among: one } }, says('call', name, sure))).kind, 'call', `${words} (${name})`);
  }
  for (const words of ['Ja, ruf ihn an, den anderen erreiche ich später.', 'Yes, call him, the other one is ill.']) assert.deepEqual(await read({ words, asked: { action: 'call', among: one } }, says('call', 'Thomas', sure)), { kind: 'call', ...thomas, byModel: true }, words);
  assert.equal((await read({ words: 'No, call Hanna.', asked: { action: 'call', among: one } }, says('call', 'Hanna', sure))).kind, 'call', 'somebody else by name');
});

test('they are to ring him, or he wants to ring them later: nobody is rung now', async () => {
  const asks = { kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }] };
  for (const words of ['Thomas, ruf mich bitte an.', 'Thomas, call me.', 'Call me, Thomas.', 'Kannst du mich anrufen, Thomas?']) {
    assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), asks, words);
    assert.deepEqual(await read({ words, places: true, final: true }, says('tell', 'Thomas')), { kind: 'note', text: words, to: { kind: 'chat', id: 'c-thomas', name: 'Thomas' } }, words);
  }
  for (const words of ['Thomas ruft an.', 'Ruft Thomas an?', 'Thomas will call.', 'Will Thomas call?', 'Thomas called.', 'Thomas calls.', 'Thomas wants to call.', 'Thomas soll anrufen.', 'Thomas rief an.', 'Can Thomas call?', 'Kann Thomas anrufen?']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'ask', words);
  for (const words of ['Thomas will ich anrufen.', 'Call Thomas and tell him to call me back.', 'Ruf uns mal den Thomas an.', 'Thomas called, call him back.', 'Thomas called and I want to call him back.', 'Ruft Thomas an.', 'Thomas, I want to call.', 'Can you call Thomas?', 'Will you call Thomas?', 'Thomas anrufen.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
  for (const words of ['Call Thomas at nine.', 'Call Thomas, at nine.', 'Appelle Thomas à 9:30.', 'Appelle Thomas, à 9:30.', 'Call Thomas, at 9:30.', 'She said please call Thomas.', 'She said call Thomas at nine.', 'Ruf Thomas um neun an.', 'Ruf Thomas morgen an.', 'Call Thomas back tomorrow.', 'Ruf morgen Thomas an.', 'Call Thomas on Monday.', 'Call Thomas after lunch.', 'Call Thomas in an hour.', 'Ruf Thomas in einer halben Stunde an.', 'Ruf Thomas in zwanzig Minuten an.', 'Ruf Thomas nachher an.', 'Call Thomas this evening.', 'Call Thomas as soon as he is back.', 'Call Thomas when that is done.', 'Call Thomas as soon as it is ready.', 'Ruf Thomas nach dem Essen an.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'ask', words);
  for (const words of ['Ruf mir bitte Thomas an.', 'Can you call Thomas for me?', 'Kannst du Thomas für mich anrufen?', 'Call Thomas about the tiles for tomorrow.', 'Ruf Thomas an, morgen kommen die Fliesen.', 'Good morning, call Thomas.', 'Call Thomas at the office.', 'Ruf Thomas bitte an.', 'Call Thomas as soon as possible.', 'Call Thomas as soon as you can.', 'Call Thomas when you can.', 'Call Thomas when possible.', 'Call Thomas after all.', 'Call Thomas after that, please.', 'Call Thomas in a hurry, please.',
    'Call Thomas in a video call.', 'Call Thomas in a new window.', 'Ruf Thomas sobald wie möglich an.', 'Ruf Thomas sobald du kannst an.', 'Ruf Thomas wenn möglich gleich an.', 'Ruf Thomas wenn es geht an.', 'Ruf Thomas nach Möglichkeit sofort an.', 'Ruf Thomas so schnell wie möglich an.',
    'Call Thomas asap.', 'Ruf Thomas an, wenn du kannst.', 'Call Thomas, when you are ready.', 'Ruf Thomas in der Werkstatt an.', 'Ruf Thomas in diesem Moment an.']) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
});

test('of many with the name behind the "no", the one who shares the first name is asked about', async () => {
  const more = [...chats, chat('c-berger', 'Thomas Berger', ['tb']), chat('c-tmaier', 'Thomas Maier', ['tm'])];
  const found = await read({ words: 'Call Thomas Berger. No, Maier.', places: true }, says('call', 'Thomas Berger'), [], more);
  assert.deepEqual('among' in found && found.among.map((one) => one.name), ['Thomas Maier', 'Anna Meyer', 'Thomas Berger']);
});

test('a call rings, and what they are to be told stays on the phone', async () => {
  const called = { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' };
  for (const words of ['Call Thomas and say the tiles come on Monday.', 'Ruf Thomas an und erzähl ihm, dass ich später komme.', 'Call Thomas and tell him that the offer is ready.', 'Ruf Thomas an und sag ihm, die Fliesen kommen am Montag.', 'Llama a Thomas y dile que llego tarde.']) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { ...called, text: words }, words);
  assert.deepEqual(await read({ words: 'Call Thomas. Tell him no.', places: true }, says('call', 'Thomas')), called, 'too short to be a message');
  assert.deepEqual(await read({ words: 'Call Thomas, I want to tell you about the tiles.', places: false }, says('call', 'Thomas')), called, 'an older phone gets what it knows');
});

test('our name and the order both misheard, and only the person at the end: asked back, and nothing is sent', async () => {
  const asks = { kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }] };
  for (const words of ['Hey, haut er grov Thomas.', 'Hey, auterg ruft Thomas.', 'Hei allt artel Thomas, bitte.']) {
    const found = await read({ words, places: true }, says('tell', 'Thomas'));
    assert.deepEqual([found.kind, 'action' in found && found.action, 'among' in found && found.among], ['ask', 'call', asks.among], words);
  }
  for (const words of ['Hey Thomas, die Fliesen kommen am Montag.', 'Hey, sag Thomas, die Fliesen kommen.', 'Hey, tell Thomas good morning.', 'Good night, Thomas.', 'Danke dir, Thomas.', 'Hey, the tiles for the new kitchen come on Monday, Thomas.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.deepEqual([found.kind, 'to' in found && found.to?.name], ['note', 'Thomas'], words);
  }
});

test('however many names are like the one behind the "no", the question still names who was read first', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, like = ['Manager', 'Manfred', 'Manuela', 'Manolo'].map((name) => chat(`c-${name.toLowerCase()}`, name, [name.toLowerCase()]));
  const [first, second] = [{ conversationId: 'c-manager', name: 'Manager' }, { conversationId: 'c-manfred', name: 'Manfred' }];
  assert.deepEqual(await read({ words: 'Ruf Thomas an. Nie manwarte.', places: true }, says('call', 'Thomas'), [], [...like, ...chats]).then((found) => 'among' in found && found.among), [first, second, thomas]);
  assert.deepEqual(await read({ words: 'Nein, manwarte.', places: true, asked: { action: 'call', among: ['c-thomas'] } }, says('call', 'Thomas'), [], [...like, ...chats]).then((found) => 'among' in found && found.among), [first, second, thomas]);
});

test('of a corrected call nothing stays behind: not the order, not the name that was said instead', async () => {
  for (const words of ['Ruf Thomas an. Mein lieber Hanna.', 'Call Thomas. Rather Hanna.', 'Call Thomas. Know, Hanna.']) assert.deepEqual(await read({ words, places: true }, says('call', 'Thomas')), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-thomas', name: 'Thomas' }] }, words);
  for (const words of ['Ruf Thomas an und sag ihm, die Fliesen kommen. Mein lieber Hanna.', 'Call Thomas. Rather Hanna, about the tiles.']) {
    const found = await read({ words, places: true }, says('call', 'Thomas'));
    assert.deepEqual([found.kind, 'text' in found && found.text], ['ask', words], 'what they are to be told stays');
  }
});
test('a call out of words in which nobody asks to ring: it is asked back, however sure the model is', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, asks = { kind: 'ask', action: 'call', among: [thomas] };
  // heard for "Hey Autark, sag Thomas …" and "… tell Thomas …" in the emulators' run of 24.12.2026, and he was rung
  for (const words of ['Thomas.', 'Sak Tomasja.', 'Sak Thomas hier.', 'Hey, altartel Thomas.', 'Hei allt artel Thomas.', 'Thomas, bitte.']) for (const final of [false, true]) {
    const found = await read({ words, places: true, final }, says('call', 'Thomas', { sure: 0.93 }));
    assert.deepEqual([found.kind, 'among' in found && found.among], ['ask', asks.among], words);
  }
  assert.deepEqual(await read({ words: 'Sak Thomas hier.', places: true, amid: true }, says('call', 'Thomas')), { kind: 'more' }, 'nobody is asked while they speak');
  assert.deepEqual(await read({ words: 'Ja', places: true, asked: { action: 'call', among: ['c-thomas'] } }), { kind: 'call', ...thomas }, 'one word calls him');
  // asked for in any of these words he is rung at once
  for (const words of [
    'Uf Thomas an.', 'Den Thomas bitte an.', 'Thomas jetzt gleich an.', 'Bitte Thomas zurückrufen.', 'Videoanruf mit Thomas.', 'Klingle bei Thomas durch.', 'Telephone Thomas.', 'Téléphone à Thomas.', 'Richiama Thomas.', 'Chama o Thomas.', 'Oddzwoń do Thomas.', 'Kun je Thomas opbellen?', 'Verbinde mich mit Thomas.', 'Hol Thomas ans Telefon.', 'Kannst du Thomas kurz callen?', 'Connect me with Thomas.', 'Put me through to Thomas.', 'Get Thomas on the line.', 'Llámame a Thomas, anda.', 'Chiamami Thomas per favore.',
    'Passe-moi Thomas.', 'Połącz mnie z Thomas.', 'Soita Thomas.', 'Zavolej Thomas.', 'Позвони Thomas.', '電話 Thomas.', 'Could you get our Tomas here for me, the one who sells the tiles?',
  ]) assert.equal((await read({ words, places: true }, says('call', 'Thomas'))).kind, 'call', words);
  assert.equal((await read({ words: 'Blue room, please.', places: true }, says('join', 'Blue room'))).kind, 'join', 'a room rings nobody');
});

test('"Thomas an" at the start is what is left of an order: with misheard words behind it, it is no message either', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' };
  for (const words of ['Thomas an, es eit nicht nee.', 'Thomas an. Es eilt nicht.', 'Den Thomas an, es geht um das Angebot.']) for (const final of [false, true]) {
    const found = await read({ words, places: true, final }, says('tell', 'Thomas', { sure: 0.83 }));
    assert.deepEqual([found.kind, 'among' in found && found.among], ['ask', [thomas]], words);
  }
  for (const words of ['Thomas, an der Baustelle fehlt Zement.', 'Thomas an der Baustelle fehlt Zement.', 'Thomas, die Fliesen kommen am Montag an.', 'Thomas, komm bitte pünktlich an.', 'Thomas, fang bitte schon mal an.', 'Thomas bitte an der Baustelle warten.']) {
    const found = await read({ words, places: true, final: true }, says('tell', 'Thomas'));
    assert.deepEqual([found.kind, 'to' in found && found.to?.name], ['note', 'Thomas'], words);
  }
});

test('a badly heard name behind a "no", itself misheard or not: it is asked about, and the first one is not rung', async () => {
  const clara = { conversationId: 'c-clara', name: 'Clara' }, thomas = { conversationId: 'c-thomas', name: 'Thomas' };
  const among = [...chats, chat('c-clara', 'Clara', ['clara'])];
  const call = says('call', 'Thomas', { sure: 0.86 });
  for (const words of ['Gruv Thomas an. Nie klarwarte.', 'Kald Thomas. No var det klarer.', 'Ruf Thomas an. Mein klarote.', 'Ruf Thomas an. Nie, klarwarte.', 'Call Thomas no var det klarer', 'Ruft Thomas an. Ni klawate.', 'E- Autor ruft Thomas an. Nie klar warte.', 'Ruf Thomas an. Ni klar, warte.', 'Ruf Thomas an. Ne klar warte.', 'Ruf Thomas an, ne, klar, warte.', 'Ruf Thomas an. Ne klarwarte.',
    // a small word or a second "warte" behind it takes nothing away
    'Ruf Thomas an. Ni klawate mal.', 'Ruf Thomas an. Nie klawate bitte.', 'Ruf Thomas an. Nie klawate, warte.', 'Ruf Thomas an. Nie, klawate. Warte.', 'Ruf Thomas an. Now I mean the klarer. Warte.', 'Ruf Thomas an. Nun ist das die klarer, warte.']) {
    const found = await read({ words, places: true }, call, [], among);
    assert.deepEqual([found.kind, 'among' in found && found.among], ['ask', [clara, thomas]], words);
    assert.deepEqual(await read({ words, places: true, amid: true }, call, [], among), { kind: 'more' }, words);
  }
  for (const words of ['Call Thomas. No rush.', 'Call Thomas. No problem if he is busy.', 'Zadzwoń do Thomas. Nie ma pośpiechu.', 'Ruf Thomas an, es ist alles klar.', 'Call Thomas. Now is a good time.', 'Ruf Thomas an. Mein Auto ist kaputt.',
    'Ruf Thomas an. Mein Handy ist leer.', 'Ruf Thomas an, na klar.', 'Ruf Thomas an. Nun klappt es.', 'Ruf Thomas an. Nun klappt es, warte.', 'Ruf Thomas an, na dann warte ich.', 'Ruf Thomas an. Nun, ich warte.', 'Ruf Thomas an. Ne, der wartet schon.', 'Ruf Thomas an, ne klar.']) {
    assert.equal((await read({ words, places: true }, call, [], among)).kind, 'call', words);
  }
  // a longer reason: nobody can be asked there, so a chance likeness would drop the order without a word
  for (const words of ['Ruf Thomas an, es geht um die Fliesen für das Bad im ersten Stock, mein Handy ist gleich leer.', 'Call Thomas please, the customer has been waiting for the offer since Monday and is getting impatient, no handover yet.']) {
    for (const final of [false, true]) assert.equal((await read({ words, places: true, final }, call, [], among)).kind, 'call', words);
  }
  assert.deepEqual(await read({ words: 'The tiles for the bathroom come on Monday and the plumber needs the plan before that. Ruf Thomas an. Nie klarwarte.', places: true }, call, [], among), { kind: 'more' }, 'in a longer dictation he is not rung either');
});

test('an order that says "him": the sentence with the name is dictation, and none of it is lost', async () => {
  const call = { kind: 'call' as const, conversationId: 'c-thomas', name: 'Thomas' };
  const why = 'Thomas has not answered my mail since Monday and the customer is waiting.', wann = 'Thomas wartet seit Montag auf das Angebot und der Kunde wird langsam ungeduldig.';
  const paper = 'We need two boxes of paper for the office. Thomas is waiting for the offer since Monday.';
  for (const [text, order] of [[why, 'Call him.'], [wann, 'Ruf ihn an.'], [paper, 'Call him.']]) {
    for (const final of [false, true]) assert.deepEqual(await read({ words: `${text} ${order}`, final }, says('call', 'Thomas')), { ...call, text }, text);
    const amid = await read({ words: `${text} ${order} And now the sport`, amid: true }, says('call', 'Thomas'));
    assert.deepEqual(amid, { ...call, text: `${text} ${order} And now the sport` }, 'with talk behind it nobody can tell which sentence it was: all of it stays');
  }
  const numbers = 'I have to go through the numbers with him first, and that takes the whole morning.';
  assert.deepEqual(await read({ words: `${numbers} Thomas, please.` }, says('call', 'Thomas')), { ...call, text: numbers }, 'a name alone at the end is the order');
});

test('words cut off right behind a name may go on: without a pause the lists alone start no call', async () => {
  const call = { kind: 'call' as const, conversationId: 'c-thomas', name: 'Thomas' };
  let asked = 0;
  const reads: Model = async (ask) => { asked++; return says('talk')(ask); };
  for (const words of ['Call Thomas and', 'Ruf Thomas an und dann']) assert.deepEqual(await read({ words, amid: true }, reads), { kind: 'more' }, words);
  assert.equal(asked, 2, 'the model read both');
  for (const words of ['Call Thomas', 'Ruf Thomas an']) assert.deepEqual(await read({ words, amid: true }, none), call, words);
});

test('nobody is called while he still says what to tell them', async () => {
  const call = says('call', 'Thomas', { sure: 0.97 });
  for (const words of ['Call Thomas and tell', 'Call Thomas and tell him that the offer is ready', 'Ruf bitte mal den Thomas an und sag ihm, dass das Angebot fertig ist', 'Llama a Thomas y dile que la', 'Zadzwoń teraz do Thomasa i powiedz', 'Ruf Thomas an. Und frag ihn, ob er mich morgen anrufen kann'])
    for (const before of ['', 'The meeting with the printer is on Monday, and we still need two boxes of paper. '])
      assert.deepEqual(await read({ words: before + words, places: true, amid: true }, call), { kind: 'more' }, before + words);
  // talk that has nothing to do with it does not hold the call, nor does what was to be told to somebody else before
  for (const words of ['Call Thomas. And now the sport. The team', 'Ruf Thomas an. Und die Rechnung liegt noch auf dem Schreibtisch', 'Call Hanna and tell her the tiles come on Monday. Call Thomas. And the invoice'])
    assert.equal((await read({ words, places: true, amid: true }, call)).kind, 'call', words);
  assert.equal((await read({ words: 'Call Thomas and tell him that the offer is ready', places: true }, call)).kind, 'call', 'at a pause it is read as ever');
});

test('talk near the phone sends nothing and rings nobody', async () => {
  for (const words of ['Und dann hat Thomas gesagt, wir müssen das Dach reparieren', 'The weather tomorrow: rain in the north']) assert.deepEqual(await read(words, says('talk')), { kind: 'more' }, words);
});

test('stop in any wording, but only when the model is very sure: it drops what was said', async () => {
  assert.deepEqual(await read('Laisse tomber', says('stop')), { kind: 'stop' });
  assert.deepEqual(await read('Laisse tomber', says('stop', undefined, { sure: 0.7 })), { kind: 'more' });
});

test('without a helper model an exact name still works and nothing is guessed', async () => {
  assert.equal((await read('Call Thomas', none)).kind, 'call');
  assert.equal((await spokenCommand(s, { words: 'Call Thomas' }, chats, new Set())).kind, 'call');
  assert.deepEqual(await read({ words: 'Ruf die Entwickler an', final: true }, none), { kind: 'ask', action: 'call', among: [] });
  assert.deepEqual(await read({ words: 'Mach das Licht aus', final: true }, none), { kind: 'request', text: 'Mach das Licht aus' });
});

test('command words bent by a metre of air still count right after "Hey Autark" (as the emulator\'s runs wrote them down)', async () => {
  for (const words of ['-cruft Thomas an.', 'Grüfft Thomas an.', 'Kruft Thomas an.', 'Cole Thomas.', 'Cold Thomas']) {
    assert.deepEqual(await read(words), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, words);
  }
  for (const words of ['Dritte Montagsrunde bei.', '3. Montagsrunde bei.', 'Joined the Montagsrunde']) {
    assert.deepEqual(await read(words), { kind: 'join', conversationId: 'c-monday', name: 'Montagsrunde' }, words);
  }
  for (const words of ['Abwischen.', 'Cunts.', 'Stoff', 'Stoch.', 'Stab!', 'Stach.']) assert.deepEqual(await read(words), { kind: 'stop' }, words);
  for (const words of ['Stoff für die Vorhänge', 'Stock', 'Stadt', 'Dach']) assert.deepEqual(await read({ words, final: true }, none), { kind: 'request', text: words }, words);
  for (const words of ['Rufe Annammeier an.', 'Ruf eine Meier an.', 'Rufe an der Meier an.']) { // the name in one word, or only its end
    assert.deepEqual(await read(words), { kind: 'ask', action: 'call', among: [MEYER, MAIER] }, words);
  }
  const staff = [...chats, chat('c-staff', 'Staff', ['otto', 'mia'])];
  assert.deepEqual(await read({ words: 'Staff.', asked: { action: 'call', among: [] } }, nobody, [], staff), { kind: 'call', conversationId: 'c-staff', name: 'Staff' }, 'a chat of that name is no stop');
  assert.deepEqual(await read('Stoff.', nobody, [], staff), { kind: 'stop' }, 'one that only sounds like the chat still is');
  assert.deepEqual(await read({ words: 'It is cold, Thomas is ill', final: true }, none), { kind: 'request', text: 'It is cold, Thomas is ill' }, 'a bent word in a sentence is only a word');
});

test('the end word bent as recognizers wrote it counts, running on and alone, and never when a chat is called that', () => {
  for (const heard of BENT) {
    for (const words of [`Write it down. ${heard}.`, `Write it down ${heard}`]) assert.equal(ended(words), 'Write it down', words);
    assert.equal(ended(`Write it down. ${heard}.`, [heard]), undefined, `${heard}, a name`);
  }
  assert.equal(ended(`Write it down. ${End}.`, [End]), 'Write it down', 'said as it is, it is the end word');
});

test('what only sounds like the end word ends nothing by itself: the model is asked where it is near, nobody where it is not', () => {
  for (const words of ['When the user is in, show session complete', 'Tell them that the mission is complete', 'It has to be complete', `Write it down. ${NEAR}`]) {
    assert.equal(ended(words), undefined, words);
    assert.ok(nearlyEnded(words), words);
  }
  for (const words of ['Ruf mich an, wenn du eine Stunde später kommen willst', 'Das bleibt zwischen uns', 'Mach die Liste bis Freitag fertig', 'The commission meets on Monday']) {
    assert.equal(ended(words) ?? nearlyEnded(words), undefined, words);
  }
});

test('a sentence that ends in "complete" or "komplett" is no end word: it goes on, whole', async () => {
  for (const words of ['Mark the meeting complete.', 'Mark the message complete.', 'Mark the migration complete.', 'Is the machine complete?', 'Is the new version complete?', 'Das ändert meine Meinung komplett.', 'Ich habe die Maschine komplett', 'Nimm die Messung komplett', 'Wir zahlen die Mieten komplett.', 'Sag das Meeting komplett']) {
    assert.equal(ended(words), undefined, words);
    assert.deepEqual(await read(words, says('unfinished')), { kind: 'more' }, words);
    assert.deepEqual(await read({ words, final: true }, none), { kind: 'request', text: words }, words);
  }
  assert.equal(ended('Sag es Mischa komplett', ['Mischa']), undefined, 'a name before it');
});

test('the end word said again because it was misheard: the tries before it are not sent along', async () => {
  for (const words of [`The invoice is paid. Vision komplette. ${End}.`, `The invoice is paid. ${End}. ${End}.`, `The invoice is paid. Vision komplette. ${NEAR}. ${End}`]) {
    assert.deepEqual(await read(words, none), { kind: 'send', text: 'The invoice is paid' }, words);
  }
  assert.deepEqual(await read(`Tell them that the mission is complete. ${End}.`, none), { kind: 'send', text: 'Tell them that the mission is complete' }, 'a sentence with more in it stays');
  assert.deepEqual(await read(`Vision komplette. ${End}.`), { kind: 'more' }, 'nothing said yet');
});

test('a command word at the end of a longer dictation: the model alone decides whether it is meant as one', async () => {
  const before = 'I want the button on the first page to be blue and the text under it a little larger than now.';
  const call = `${before} Call Thomas.`;
  assert.deepEqual(await read(call, says('call', 'Thomas')), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text: before }, 'the dictation goes along');
  for (const sure of [0.4, 0.7]) assert.deepEqual(await read(call, says('call', 'Thomas', { sure })), { kind: 'more' }, 'out of a longer dictation it rings only when the model is very sure');
  assert.equal((await read('Get me Thomas on the line', says('call', 'Thomas', { sure: 0.7 }))).kind, 'call', 'a short wish is one with less');
  assert.deepEqual(await read(call, says('task')), { kind: 'note', text: call }, 'or as a part of what is to be done');
  const anna = `${before} Call Anna.`;
  assert.deepEqual(await read({ words: anna, places: true }, says('call', 'Anna Meyer')), { kind: 'ask', action: 'call', among: [MEYER, MAIER], text: before });
  assert.deepEqual(await read(anna, says('call', 'Anna Meyer')), { kind: 'more' }, 'an older phone would lose the dictation over the question');
  const near = `${before} ${NEAR}.`;
  assert.deepEqual(await read(near, says('end')), { kind: 'send', text: before.slice(0, -1) }, 'what only sounds like the end word: the model says whether it is');
  assert.deepEqual(await read(near, says('task')), { kind: 'note', text: near }, 'no end word after all: every word of it stays');
  const stop = 'Schreib dem Team, dass ich morgen später komme. Abwischen.';
  assert.deepEqual(await read(stop, says('stop')), { kind: 'stop' }, 'a short one is taken back');
  assert.deepEqual(await read(stop, says('stop', undefined, { sure: 0.6 })), { kind: 'more' });
  const long = `${before} Laisse tomber.`;
  assert.deepEqual(await read({ words: long, places: true }, says('stop')), { kind: 'stop', text: long }, 'a longer one goes back with it: the phone keeps it as a draft');
  assert.deepEqual(await read(long, says('stop')), { kind: 'more' }, 'an older phone would throw it away');
  assert.deepEqual(await read({ words: `${before} Stop.`, places: true }), { kind: 'stop' }, 'the stop word itself drops it, without a model');
  assert.deepEqual(await read('Mach den Server jeden Abend um zehn aus und wenn etwas nicht geht, dann ist stop', says('stop')), { kind: 'more' }, 'part of the request: nothing is dropped');
});

test('without a helper model a command word in a longer dictation stays part of it, and nothing said is dropped', async () => {
  const words = 'I want the button on the first page to be blue and the text under it a little larger. Call Thomas.';
  assert.deepEqual(await read(words, none), { kind: 'more' });
  for (const said of [words, 'It is cold, Thomas is ill', 'Schreib dem Team, dass ich später komme. Abwischen.']) assert.deepEqual(await read({ words: said, final: true }, none), { kind: 'request', text: said });
});

test('a thought to note is one without the end word, and calls nobody – German and English', async () => {
  for (const words of ['Notiere dir, dass die Tür im Keller klemmt.', 'Notiert ihr, dass die Tür klemmt', 'Notiere: Milch kaufen', 'Bitte notier dir mal Milch', 'Kannst du dir notieren, dass morgen Regen kommt?', 'Schreib dir auf, dass ich Thomas anrufen muss.',
    'Schreib mir Milch und Brot auf', 'Merk dir den blauen Raum', 'Mach dir eine Notiz: Angebot an Berger', 'Erinnere mich daran, Thomas anzurufen', 'Note that the cellar door is stuck.', 'Take a note: call Thomas tomorrow', 'Write down milk and bread', 'Please remember that Hanna is away', 'Remind me to call Thomas']) {
    for (const model of [none, says('note'), says('task')]) for (const final of [false, true]) assert.deepEqual(await read({ words, final }, model), { kind: 'note', text: words }, words);
    assert.deepEqual(await read(`${words} ${End}.`, none), { kind: 'send', text: words.replace(/[.?]$/, '') }, 'with the end word at once');
  }
  for (const words of ['Notiere dir', 'Notiere dir, dass', 'Take a note', 'Schreib dir auf', 'Die Notizen sind fertig', 'Schreib dem Berger eine Mail', 'Ich merke mir das', 'The note is in the kitchen']) {
    assert.deepEqual(await read(words, none), { kind: 'more' }, words);
  }
});

test('a number in a name is no place in the question: "Ana 2", "two" and "zwei" pick Ana 2, "the second one" goes by the order', async () => {
  assert.notEqual(soundOf('Ana 22'), soundOf('Ana 2'), 'a doubled digit is another number');
  const family = [chat('c-a6', 'Ana 6', ['a6']), chat('c-a2', 'Ana 2', ['a2']), chat('c-a22', 'Ana 22', ['a22'])];
  const ana = (n: number) => ({ kind: 'call', conversationId: `c-a${n}`, name: `Ana ${n}` });
  // asked about in this order, so "2" read as a place would ring Ana 6
  const asked = { action: 'call' as const, among: ['c-a22', 'c-a6', 'c-a2'] };
  for (const words of ['Ana 2', 'Ana two', 'Ana zwei', 'Ana zwo.', '2', 'Two.', 'Zwei', 'Die 2', 'Number two', 'Nummer zwei']) {
    assert.deepEqual(await read({ words, asked }, nobody, [], family), ana(2), words);
  }
  for (const words of ['Ana twenty two', 'Ana zweiundzwanzig', '22']) assert.deepEqual(await read({ words, asked }, nobody, [], family), ana(22), words);
  assert.deepEqual(await read({ words: 'The second one', asked }, nobody, [], family), ana(6));
  assert.deepEqual(await read({ words: 'Die dritte', asked }, nobody, [], family), ana(2));
  const tell = { action: 'tell' as const, among: ['c-a6', 'c-a2'], text: 'the tiles come on Monday' };
  for (const words of ['Ana 2', 'two', 'zwei', 'The second one']) {
    assert.deepEqual(await read({ words, asked: tell }, nobody, [], family), { kind: 'send', text: tell.text, to: { kind: 'chat', id: 'c-a2', name: 'Ana 2' } }, words);
  }
  // one of the family that was not named in the question
  assert.deepEqual(await read({ words: 'Ana 22', asked: tell }, nobody, [], family), { kind: 'send', text: tell.text, to: { kind: 'chat', id: 'c-a22', name: 'Ana 22' } });
  // a number nobody has: asked again, never taken as a place
  for (const words of ['three', 'Die 3']) assert.deepEqual(await read({ words, asked: tell }, nobody, [], family), { kind: 'ask', action: 'tell', among: [{ conversationId: 'c-a6', name: 'Ana 6' }, { conversationId: 'c-a2', name: 'Ana 2' }], text: tell.text }, words);
  // said in words right away, it names one and asks nobody
  for (const words of ['Call Ana two', 'Ruf Ana zwei an', 'Call Ana 2.']) assert.deepEqual(await read(words, nobody, [], family), ana(2), words);
  assert.deepEqual(await read('Call Ana twenty two', nobody, [], family), ana(22));
});

test('asked "Ana 6 or Ana 2?": a corrected name wins, never the old one, and nobody who was not offered or named gets it', async () => {
  const family = [chat('c-a6', 'Ana 6', ['a6']), chat('c-a2', 'Ana 2', ['a2']), chat('c-bo', 'Bo', ['bo'])];
  const text = 'the tiles come on Monday';
  const to = (n: number) => ({ kind: 'send', text, to: { kind: 'chat', id: `c-a${n}`, name: `Ana ${n}` } });
  for (const among of [['c-a6', 'c-a2'], ['c-a2', 'c-a6']]) {
    const asked = { action: 'tell' as const, among, text };
    for (const words of ['Ana 6, I mean Ana 2', 'Ana 6, ich meine Ana zwei', 'Nein, Ana 2', 'No, Ana 2']) assert.deepEqual(await read({ words, asked }, nobody, [], family), to(2), words);
    for (const words of ['Ana 2, I mean Ana 6', 'No, Ana 6']) assert.deepEqual(await read({ words, asked }, nobody, [], family), to(6), words);
    // two numbers and no correction that can be told: asked again, nothing goes out
    for (const words of ['Ana 6. Ana 2.', 'Ana two not six']) assert.equal((await read({ words, asked }, nobody, [], family)).kind, 'ask', words);
  }
  // "two" is no member of a family that was not named
  for (const among of [['c-bo', 'c-a6'], ['c-a6', 'c-bo']]) assert.equal((await read({ words: 'two', asked: { action: 'tell', among, text } }, nobody, [], family)).kind, 'ask', among.join());
});

test('an answer that says more than the numbers or the order keeps its words in the draft', async () => {
  const family = [chat('c-a6', 'Ana 6', ['a6']), chat('c-a2', 'Ana 2', ['a2'])];
  const asked = { action: 'tell' as const, among: ['c-a6', 'c-a2'], text: 'the offer is ready' };
  const more = await read({ words: 'Ana 2, the build is at 6', asked }, nobody, [], family);
  assert.ok(more.kind === 'ask' && more.byModel, 'asked again, and the sentence is not lost');
  const bare = await read({ words: 'Ana 6. Ana 2.', asked }, nobody, [], family);
  assert.ok(bare.kind === 'ask' && !bare.byModel, 'only the two names');
  const tell = { action: 'tell' as const, among: ['c-meyer', 'c-maier'], text: 'Tell Anna the train is late' };
  const call = await read({ words: 'No, call Thomas instead and say the taxes are due', final: true, asked: tell }, says('call', 'Thomas'));
  assert.ok(call.kind === 'call' && call.byModel, 'he is called, and the rest is kept');
});

test('"send to task" alone is no task; a list to be sent is content', async () => {
  for (const words of ['Send to task.', 'Schick das an die Tasks', 'Send it to my tasks', 'Send it to my list']) assert.equal(bareOrder(words), true, words);
  for (const words of ['Schick mir die Liste.', 'Send me the task list.', 'Send the list.']) assert.equal(bareOrder(words), false, words);
  // a list named before the place is what to send
  for (const words of ['Send the list to my tasks', 'Send my list to my tasks', 'Schick die Liste an meine Aufgaben', 'Schick meine Liste zu den Aufgaben']) assert.equal(bareOrder(words), false, words);
});
test('"send to task" alone over a draft the phone shows takes that draft; never an order, a locked phone or a half sentence', async () => {
  const ask = { words: 'Send to task.', tasksDestination: true, draft: true };
  const take = { kind: 'note', text: '', tasks: true, done: true };
  for (const final of [false, true]) assert.deepEqual(await read({ ...ask, final }, nobody), take, String(final));
  for (const not of [{ locked: true }, { amid: true }, { draft: false }, { tasksDestination: false }]) assert.notDeepEqual(await read({ ...ask, ...not, final: true }, none), take, JSON.stringify(not));
  for (const words of ["Don't send to task", 'Send me the task list', 'I sent it to Tasks', 'Ich sende es an die Aufgaben']) assert.notDeepEqual(await read({ ...ask, words }, none), take, words);
});
test('a short order with no word of direction is still empty, and an unclear correction is asked about again', async () => {
  for (const words of ['Send task', 'Submit task', 'Task senden', 'Aufgabe abschicken', 'Send off the task', 'Schick es zum Task', 'Schick mir das in die Tasks']) assert.equal(bareOrder(words), true, words);
  for (const words of ['Schick mir die Tasks', 'Send me the tasks', 'Schick die Liste']) assert.equal(bareOrder(words), false, words);
  const family = [chat('c-a6', 'Ana 6', ['a6']), chat('c-a2', 'Ana 2', ['a2'])];
  const asked = { action: 'call' as const, among: ['c-a6', 'c-a2'] };
  for (const words of ['Ana 6, I mean the other one', 'Ana 6, ich meinte die andere']) {
    const read1 = await read({ words, final: true, asked }, says('call', 'Ana 2'), [], family);
    assert.equal(read1.kind, 'ask', words);
  }
});

test('"Send to Task" said over again, German and English, goes to the tasks once, also with a question open', async () => {
  const ending = 'Send to Task. Send to Task. Schick das in die Task.', text = 'Anna Meyer needs the offer. Ask Thomas about the tiles.';
  assert.equal(bareOrder(ending), true);
  assert.equal(bareOrder('Send to Task. Send the list to Thomas.'), false);
  const questions = [undefined, { action: 'call' as const, among: ['c-meyer', 'c-maier'] }, { action: 'tell' as const, among: ['c-meyer', 'c-maier'], text: 'Tell Anna the train is late' }];
  for (const asked of questions) {
    // what a question was about goes along: the phone's draft does not hold it
    for (const final of [false, true]) assert.deepEqual(await read({ words: ending, final, tasksDestination: true, draft: true, asked }), { kind: 'note', text: asked?.text ?? '', tasks: true, done: true }, 'over the draft, without a model');
    if (!asked) assert.deepEqual(await spokenCommand(s, { words: ending, final: true, closingOnly: true, draft: true }, chats, new Set<string>(), nobody, async () => ({ order: 'task' as const, words: 'Schick das in die Task.', sure: 1 })), { kind: 'send', text: '', tasks: true, closing: true }, 'the panel mic over a draft');
    // the closing model may give back the whole ending or only its last sentence
    for (const words of [ending, 'Schick das in die Task.']) {
      let asks = 0;
      const closing = async () => { asks++; return { order: 'task' as const, words, sure: 1 }; };
      const found = await spokenCommand(s, { words: `${text} ${ending}`, final: true, tasksDestination: true, asked }, chats, new Set<string>(), async () => undefined, closing);
      assert.deepEqual([found, asks], [{ kind: 'note', text: [asked?.text, text].filter(Boolean).join(' '), tasks: true, done: true }, 1], `${asked?.action ?? 'no question'}: ${words}`);
    }
  }
});
test('what only names the tasks in the dictation stays in the task, and a name asked about is picked, not taken for the tasks', async () => {
  const closing = (words: string) => async () => ({ order: 'task' as const, words, sure: 1 });
  for (const [text, order] of [['Reminder for Thomas: submit the tasks.', 'Send to task.'], ['Monday morning.', 'Aufgaben abschicken.'], ['Rename the button to: send to task.', 'Send to task.']] as const) {
    const found = await spokenCommand(s, { words: `${text} ${order}`, final: true, tasksDestination: true }, chats, new Set<string>(), none, closing(order));
    assert.deepEqual(found, { kind: 'note', text, tasks: true, done: true }, text);
  }
  const family = [chat('c-taskin', 'Taskin', ['t']), chat('c-lister', 'Lister', ['l'])];
  const asked = { action: 'tell' as const, among: ['c-taskin', 'c-lister'], text: 'The train is late' };
  for (const [words, id, name] of [['Send it to Taskin.', 'c-taskin', 'Taskin'], ['Schick es an Lister', 'c-lister', 'Lister']] as const) {
    // without a model the answer stays words and is not taken for the tasks; the model picks the name
    assert.deepEqual(await read({ words, final: true, tasksDestination: true, asked }, none, [], family), { kind: 'request', text: `${asked.text} ${words}` }, words);
    const got = await read({ words, final: true, tasksDestination: true, asked }, says('tell', name), [], family);
    assert.ok(got.kind === 'send' && got.text === asked.text && !('tasks' in got), `${words} -> ${JSON.stringify(got)}`);
    assert.deepEqual(got.to, { kind: 'chat', id, name }, words);
  }
  // "No," answers the question and is no task; what the question was about goes along when no field holds it
  const open = { action: 'call' as const, among: ['c-meyer', 'c-maier'], text: 'The offer is ready' };
  const order = { words: 'No, send to task.', final: true, tasksDestination: true, asked: open };
  for (const draft of [true, false]) assert.deepEqual(await read({ ...order, draft }, none), { kind: 'note', text: open.text, tasks: true, done: true }, String(draft));
  // the end word behind the order does not make a message of it
  const found = await spokenCommand(s, { words: `The offer is ready. Send to task. ${END_WORD}.`, final: true, tasksDestination: true }, chats, new Set<string>(), none,
    async (ask) => ({ order: 'task' as const, words: tailOf(ask.words, 'Send to task')!, sure: 1 }));
  assert.deepEqual(found, { kind: 'note', text: 'The offer is ready.', tasks: true, done: true });
});
test('the tasks order beside the words of the examples: repeats, several "No", a name as it was heard, one reading', async () => {
  const closing = (words: string) => async () => ({ order: 'task' as const, words, sure: 1 });
  const wake = (words: string, order: string, more: Partial<SpokenInput> = {}, model: Model = none) =>
    spokenCommand(s, { words, final: true, tasksDestination: true, ...more }, chats, new Set<string>(), model, closing(order));
  const note = (text: string) => ({ kind: 'note', text, tasks: true, done: true });
  // a repeat after a comma is no part of the task
  for (const words of ['The offer is ready, send to task, send to task.', 'The offer is ready, send to task. Send to task.']) {
    assert.deepEqual(await wake(words, words.endsWith('task, send to task.') ? 'send to task.' : 'Send to task.'), note('The offer is ready,'), words);
  }
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'], text: 'The offer is ready' };
  // a visible draft does not lose what the question was about
  assert.deepEqual(await read({ words: 'Send to task.', final: true, tasksDestination: true, draft: true, asked }, none), note(asked.text));
  for (const words of ['No, no, send to task.', 'Nein, nein, an die Tasks schicken.', 'No, please just send it to my tasks.']) {
    assert.deepEqual(await read({ words, final: true, tasksDestination: true, asked }, none), note(asked.text), words);
  }
  assert.deepEqual(await wake('No, send it just to my tasks.', 'send it just to my tasks.', { asked }), note(asked.text));
  // a name asked about, as a recognizer may write it, is the answer and not the tasks
  const family = [chat('c-taskin', 'Taskin', ['t']), chat('c-lister', 'Lister', ['l'])];
  for (const words of ['Send it to Tasken.', 'Send it to Tasking.']) {
    const found = await read({ words, final: true, tasksDestination: true, asked: { action: 'tell', among: ['c-taskin', 'c-lister'], text: 'The train is late' } }, none, [], family);
    assert.ok(!('tasks' in found), `${words} -> ${JSON.stringify(found)}`);
  }
  // an order said twice makes no task of its first saying
  const twice = await spokenCommand(s, { words: 'Aufgabe abschicken. Schick das in die Tasks.', final: true, closingOnly: true, draft: true }, chats, new Set<string>(), none, closing('Schick das in die Tasks.'));
  assert.deepEqual(twice, { kind: 'send', text: '', tasks: true, closing: true });
  // on a locked phone the question's words are checked like new ones
  const risky: Model = async (ask) => ({ want: 'talk', sure: 0.9, risk: ask.words.includes('offer') ? 'secret' : 'none' } as SpokenReading);
  const held = await wake('And buy milk. Send to task.', 'Send to task.', { asked, locked: true }, risky);
  assert.ok('hold' in held && held.hold, JSON.stringify(held));
  // with the end word behind an order that is none, the words are read once
  let reads = 0;
  const found = await wake(`Tell Thomas to send me the task list. ${END_WORD}.`, 'none here', {}, async (ask) => { reads++; return says('tell', 'Thomas')(ask); });
  assert.equal(reads, 1);
  assert.equal(found.kind, 'send');
});
test('words of a reply that say something stay, a call waits for no reading, and one reading serves every path', async () => {
  const closing = (words: string) => async () => ({ order: 'task' as const, words, sure: 1 });
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'], text: 'The offer is ready' };
  const wake = (words: string, order: string, more: Partial<SpokenInput> = {}, model: Model = none) =>
    spokenCommand(s, { words, final: true, tasksDestination: true, ...more }, chats, new Set<string>(), model, closing(order));
  // "call me" is no mere "No,": it goes to the task with the question's words
  assert.deepEqual(await wake('No, call me. Send to task.', 'Send to task.', { asked }), { kind: 'note', text: `${asked.text} No, call me.`, tasks: true, done: true });
  const joined = await wake('Join the meeting. Send to task.', 'Send to task.', { asked });
  assert.ok(!('tasks' in joined) && JSON.stringify(joined).includes('Join the meeting.'), JSON.stringify(joined));
  // the call is there although the reading of the question's words never comes back
  const slow: Model = (ask) => (ask.words.includes('offer') ? new Promise(() => {}) : Promise.resolve(undefined));
  const called = await wake('The first one.', 'none here', { asked, locked: true }, slow);
  assert.equal(called.kind, 'call');
  // the name may have been only heard: still one reading of the words behind the end word
  let reads = 0;
  await wake(`Tell Thomas to send me the task list. ${END_WORD}.`, 'none here', { doubt: true }, async (ask) => { reads++; return says('tell', 'Thomas')(ask); });
  assert.equal(reads, 1);
});

test('reading a written order aloud is not giving it, with or without a closing reader', async () => {
  for (const [lead, order] of [
    ['Zettel am Kühlschrank stand nur eine Zeile.', 'Uf Thomas an.'],
    ['Owt, im Zettel am Kühlschrank stand nur eine Zeile:', 'Ruf Thomas an.'],
    ['There was only one line on the note on the fridge.', 'Call Thomas.'],
    ['The card read', 'call Thomas.'],
  ]) {
    const words = lead + ' ' + order;
    for (const final of [false, true]) {
      const expected = final ? { kind: 'request', text: words } : { kind: 'more' };
      for (const want of ['call', 'tell', 'note'] as const) {
        const input = { words, places: true, final }, model = says(want, 'Thomas');
        assert.deepEqual(await read(input, model), expected, words);
        assert.deepEqual(await spokenCommand(s, input, chats, new Set(), model, async (ask) => ({
          order: 'call', words: order, place: ask.chats.find((one) => one.name === 'Thomas'), sure: 1,
        })), expected, words);
      }
    }
  }
  assert.equal((await read('Buy milk. Call Thomas.', says('call', 'Thomas'))).kind, 'call');
  const tell = await read({ words: 'Tell Hanna the note says buy milk.', places: true }, says('tell', 'Hanna'));
  assert.ok(tell.kind === 'note' && tell.to?.id === 'c-hanna');
});

test('a repeated instruction after no drops the first destination even if the second name was lost', async () => {
  for (const words of ['Sagt Thomas. Nein, sagt Lara. Die Die sind kommen am Montag.', 'Tell Thomas no tell Lara that we are late.', 'Sag Thomas. Nein, sag Hanna, wir kommen.']) {
    for (const want of ['tell', 'note', 'call'] as const) {
      const model = says(want, 'Thomas');
      assert.deepEqual(await read({ words, places: true }, model), { kind: 'ask', action: 'tell', among: [], text: words }, words);
      assert.deepEqual(await read({ words, places: true, amid: true }, model), { kind: 'more' });
      assert.deepEqual(await read({ words, final: true }, model), { kind: 'request', text: words });
    }
  }
  const asked = { action: 'tell', among: [], text: 'Tell Thomas no tell Lara that we are late.' } as const;
  for (const locked of [false, true]) {
    const found = await read({ words: 'Yes.', locked, places: true, asked: { ...asked, among: [] } }, says('tell', 'Thomas', { sure: 1 }));
    assert.deepEqual(found, { kind: 'ask', ...asked });
  }
  const picked = await read({ words: 'Hanna.', places: true, asked: { ...asked, among: [] } }, none);
  assert.ok(picked.kind === 'send' && picked.to?.id === 'c-hanna');
  const corrected = await read({ words: 'Tell Thomas no tell Hanna the tiles are ready.', places: true }, says('tell', 'Hanna'));
  assert.ok(corrected.kind === 'note' && corrected.to?.id === 'c-hanna');
  const clear = await read({ words: 'Tell Thomas no rush, the tiles are ready.', places: true }, says('tell', 'Thomas'));
  assert.ok(clear.kind === 'note' && clear.to?.id === 'c-thomas');
});

test('a call with something to say, even with its first verb swallowed, is not permission to write', async () => {
  for (const words of ['Thomas an und sag, die Fliesen kommen am Montag.', 'Ruft Thomas an und sag, die Fliesen kommen am Montag.', 'Ruf Thomas an und sag ihm, dass das Angebot fertig ist.', 'Ruf Thomas an und sag ihm, die Fliesen kommen am Montag.', 'Call Thomas and tell him the tiles come on Monday.']) for (const final of [false, true]) {
    const model = says('tell', 'Thomas');
    assert.deepEqual(await read({ words, places: true, final }, model), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }], text: words }, words);
    assert.deepEqual(await read({ words, places: true, amid: true }, model), { kind: 'more' });
    assert.deepEqual(await read({ words, places: true, final }, says('call', 'Thomas')), words.startsWith('Thomas') ?
      { kind: 'ask', action: 'call', among: [{ conversationId: 'c-thomas', name: 'Thomas' }], text: words } :
      { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text: words });
  }
});

test('what to say on a call stays however the recognizer writes the verb or the pause behind it', async () => {
  const thomas = { conversationId: 'c-thomas', name: 'Thomas' }, asks = { kind: 'ask', action: 'call', among: [thomas] };
  for (const final of [false, true]) {
    for (const words of ['Ruft Thomas an und sagt: Die Fliesen kommen am Montag.', 'Ruf Thomas an und sag... Fliesen kommen am Montag.', 'Call Thomas and tell him... The tiles come on Monday.']) {
      assert.deepEqual(await read({ words, places: true, final }, says('call', 'Thomas')), { kind: 'call', ...thomas, text: words }, words);
      assert.deepEqual(await read({ words, places: true, final }, says('tell', 'Thomas')), { ...asks, text: words }, `${words}: read as a message`);
    }
    // the order to ring was heard as no word at all: nobody is rung by it and nothing is posted (spoken run of 27.12.2026)
    const bent = 'Er outetruft Thomas an und sagt: Die Fliesen kommen. am Montag.';
    for (const want of ['tell', 'call'] as const) assert.deepEqual(await read({ words: bent, places: true, final }, says(want, 'Thomas')), { ...asks, text: bent }, want);
    for (const words of ['Er ruft Thomas an und sagt, die Fliesen kommen.', 'Der Bauleiter ruft Thomas an und sagt, die Fliesen kommen am Montag.']) assert.deepEqual(await read({ words, places: true, final }, says('note')), { kind: 'note', text: words }, `${words}: told, not asked for`);
    for (const words of ['Call Thomas. Tell him no.', 'Ruf Thomas an. Sag ihm nein.']) assert.deepEqual(await read({ words, places: true, final }, says('call', 'Thomas')), { kind: 'call', ...thomas }, words);
  }
});

test('please or now before what to say on a call is no reason to write instead', async () => {
  for (const words of ['Ruf Thomas bitte an und sag ihm, die Fliesen kommen am Montag.', 'Call Thomas now and tell him the tiles come on Monday.']) {
    assert.equal((await read({ words, places: true }, says('tell', 'Thomas'))).kind, 'ask', words);
  }
});

test('a reading of stop after a retracted call keeps a fresh note without sending it', async () => {
  for (const words of ['Ruft Thomas an. Nein, lass es. Milch kaufen.', 'Call Thomas. Never mind, buy milk.', 'Call Thomas. Never mind buy milk.']) {
    assert.deepEqual(await read({ words, places: true }, says('stop')), { kind: 'stop', text: words });
  }
  assert.deepEqual(await read({ words: 'Call Thomas. Never mind.', places: true }, says('stop')), { kind: 'stop' });
});

test('the phone gets the identity of the chat the speaker picked', async () => {
  const words = 'Tell the programmers I come in an hour';
  const rooms = chats.map((chat) => ({ ...chat, chatRef: 'ref-' + chat.id }));
  assert.deepEqual(await read({ words, places: true }, says('tell', 'Programmers'), [], rooms),
    { kind: 'note', text: words, to: { kind: 'chat', id: 'c-dev', name: 'Programmers', chatRef: 'ref-c-dev' } });
});

test('calls.said distinguishes an omitted list on an old chat from incomplete proof on a numbered one', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  f.services.chats.list = () => [chat('c-sam', 'Sam', ['ag_ava']), chat('1.1.3', 'Nora', ['ag_tom'], { chatRef: 'third' })];
  const text = 'The train is late';
  const reply = (choices: object) => owner.call('calls.said', { words: 'Yes', final: true, places: true, asked: { action: 'tell', text, ...choices } });
  assert.deepEqual(await reply({ among: ['c-sam'] }), { kind: 'send', text, to: { kind: 'chat', id: 'c-sam', name: 'Sam' } });
  const held = { kind: 'request', text: `${text} Yes` };
  assert.deepEqual(await reply({ among: ['c-sam'], names: [] }), held);
  const numbered = { among: ['1.1.1'], chatRefs: ['third'] };
  assert.deepEqual(await reply(numbered), held);
  assert.deepEqual(await reply({ ...numbered, names: ['Sam'] }), held);
  assert.deepEqual(await reply({ ...numbered, names: ['Nora'] }),
    { kind: 'send', text, to: { kind: 'chat', id: '1.1.3', name: 'Nora', chatRef: 'third' } });
});

test('the names offered still belong to those chats before a waiting note can go out', async () => {
  const text = 'Tell Sam the train is late';
  const first = chat('1.1.1', 'Sam Adler', ['sam-1'], { chatRef: 'one' });
  const second = chat('1.1.2', 'Sam Koch', ['sam-2'], { chatRef: 'two' });
  const asked = { action: 'tell' as const, among: [first.id, second.id], chatRefs: ['one', 'two'], names: ['Sam Adler', 'Sam Koch'], text };
  const moved = { ...first, id: '1.1.3' };
  const rename = (one: ConversationSummary, name: string) => ({ ...one, title: name, displayTitle: name });
  const newOwner = { ...first, chatRef: 'third' };
  for (const current of [
    [rename(moved, 'Pat Fox'), second, newOwner],
    [rename(first, 'Sam Koch'), rename(second, 'Sam Adler')],
    [moved, rename(second, 'Sam K.'), newOwner],
  ]) {
    for (const words of ['Sam Adler', 'The second one']) {
      const input = { words, asked, places: true };
      assert.deepEqual(await read(input, nobody, [], current), { kind: 'more' });
      assert.deepEqual(await read({ ...input, final: true }, nobody, [], current), { kind: 'request', text: `${text} ${words}` });
    }
  }
  const input = { words: 'Sam Adler', asked, final: true, places: true };
  for (const names of [undefined, ['Sam Adler'], ['Sam Adler', ''], ['Sam Adler', 'Sam Koch', 'Pat Fox']]) {
    assert.equal((await read({ ...input, asked: { ...asked, names } }, nobody, [], [first, second])).kind, 'request');
  }
  const other = rename(newOwner, 'Nora');
  assert.deepEqual(await read({ ...input, words: 'No, Nora' }, nobody, [], [other, second, moved]),
    { kind: 'send', text, to: { kind: 'chat', id: other.id, name: 'Nora', chatRef: 'third' } }, 'an explicit correction to a different person still works');
  const correction = { ...input, words: 'No, Nora' };
  const unproven = chat(other.id, 'Nora', ['nora']);
  assert.deepEqual(await read(correction, nobody, [], [unproven, second, moved]),
    { kind: 'request', text: `${text} No, Nora` }, 'a new numbered choice also needs its own reference');
  assert.deepEqual(await read({ ...input, tasksDestination: true, words: 'No, send to task.' }, nobody, [], [other, second, moved]),
    { kind: 'note', text, tasks: true, done: true });
});

test('answers follow the original spoken choices, not a reused number or the survivors of a question', async () => {
  const text = 'Sag Anna Meier, dass ich später komme';
  const first = chat('1.1.1', 'Anna Meyer', ['anna-1'], { chatRef: 'one' });
  const second = chat('1.1.2', 'Anna Maier', ['anna-2'], { chatRef: 'two' });
  const moved = { ...first, id: '1.1.3' }, replacement = { ...first, chatRef: 'other' };
  const asked = { action: 'tell' as const, among: [first.id, second.id], chatRefs: ['one', 'two'], names: ['Anna Meyer', 'Anna Maier'], text };
  const yes = { ...asked, among: [first.id], chatRefs: ['one'], names: ['Anna Meyer'] };
  assert.equal((await read({ words: 'Yes', asked, final: true, places: true }, nobody, [], [second])).kind, 'request', 'a yes is not consent to the survivor');
  for (const [words, question] of [['The first one', asked], ['Yes', yes]] as const) {
    const input = { words, asked: question, final: true, places: true };
    assert.deepEqual(await read(input, nobody, [], [replacement, second, moved]),
      { kind: 'send', text, to: { kind: 'chat', id: moved.id, name: first.title, chatRef: 'one' } });
    for (const current of [[second], [replacement, second], [first, second, moved]]) {
      assert.equal((await read(input, nobody, [], current)).kind, 'request', 'missing or non-unique identity');
    }
    const old = { action: question.action, among: question.among, text };
    assert.equal((await read({ ...input, asked: old }, nobody, [], [replacement, second])).kind, 'request', 'old client returned only the number');
  }
  assert.deepEqual(await read({ words: text, places: true }, says('tell', 'Anna Meyer'), [], [first, second]), {
    kind: 'ask', action: 'tell', text, among: [first, second].map(({ id, title, chatRef }) => ({ conversationId: id, name: title, chatRef })),
  });
});
