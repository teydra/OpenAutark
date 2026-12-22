// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026; runtime/calls/spoken-command.ts): call, join, send, stop,
// a question back, or listen on – German and English, as a recognizer writes them, with names that sound alike.
// Owns: these assertions only. Never: a real model (the decision hub is a fake), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { DecisionRequest, DecisionResult } from '../../../src/runtime/contracts/models.ts';
import { sendWords, soundOf, spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';

const chat = (id: string, title: string, agents: string[], extra: Partial<ConversationSummary> = {}) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0,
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
];

/** `judge`: the helper model's answer; without one it must not be asked. */
function services(judge?: (request: DecisionRequest) => Partial<DecisionResult>) {
  const asked: DecisionRequest[] = [];
  const s = {
    chats: { send: () => { throw new Error('nothing is posted'); } },
    decisions: {
      available: () => true,
      decide: async (request: DecisionRequest) => {
        if (!judge) throw new Error('no model needed');
        asked.push(request);
        return { confidence: 1, by: 'test', ...judge(request) };
      },
    },
    log: { warn: (_line: string, data: { error: string }) => { throw new Error(data.error); } },
  };
  return { s: s as never, asked };
}
const read = (input: SpokenInput | string, judge?: Parameters<typeof services>[0], running: string[] = []) =>
  spokenCommand(services(judge).s, typeof input === 'string' ? { words: input } : input, chats, new Set(running));
const option = (request: DecisionRequest, part: string) => request.options?.find((entry) => entry.includes(part));

test('a name said with nothing else around it is called at the first pause, without a model – German and English', async () => {
  for (const words of ['Call Thomas.', 'call Tomas', 'Please call Thomas now', 'Ruf Thomas an', 'Ruft Thomas an.', 'Ruf bitte mal Thomas an.', 'Ich möchte Thomas anrufen', 'Kannst du Thomas anrufen?']) {
    assert.deepEqual(await read(words), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, words);
  }
});

test('a meeting is joined by its name, or by "the meeting" when one runs', async () => {
  for (const words of ['Join meeting Blue Room', 'Join the blue room', 'Tritt dem Meeting Blue Room bei']) {
    assert.deepEqual(await read(words), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' }, words);
  }
  assert.deepEqual(await read('Join the Daily Standup.'), { kind: 'join', conversationId: 'c-daily', name: 'Daily standup' });
  assert.deepEqual(await read('Join the meeting', undefined, ['c-dev']), { kind: 'join', conversationId: 'c-dev', name: 'Programmers' });
  assert.deepEqual(await read('Join the meeting'), { kind: 'more' }, 'the name may still come');
});

test('names that sound alike are asked back, never guessed; one that only looks close is not', async () => {
  assert.equal(soundOf('Maier'), soundOf('Meyer'));
  assert.equal(soundOf('Thomas'), soundOf('Tomas'));
  assert.notEqual(soundOf('Anna'), soundOf('Hanna'));
  for (const words of ['Call Anna Meier', 'Ruf Anna an']) {
    assert.deepEqual(await read(words), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-meyer', name: 'Anna Meyer' }, { conversationId: 'c-maier', name: 'Anna Maier' }] }, words);
  }
  assert.deepEqual(await read('Call Hanna'), { kind: 'call', conversationId: 'c-hanna', name: 'Hanna' });
});

test('the answer to a question back: one of the names, which one, yes, no', async () => {
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'] };
  assert.deepEqual(await read({ words: 'The second one', asked }), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier' });
  assert.deepEqual(await read({ words: 'Die erste', asked }), { kind: 'call', conversationId: 'c-meyer', name: 'Anna Meyer' });
  assert.deepEqual(await read({ words: 'Nein, Thomas', asked }), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.deepEqual(await read({ words: 'Ja', asked: { action: 'join', among: ['c-blue'] } }), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' });
  assert.deepEqual(await read({ words: 'Nein.', asked }), { kind: 'stop' });
  assert.deepEqual(await read({ words: 'Anna', asked }), { kind: 'more' }, 'still both');
});

test('send words at the end finish a request, however the recognizer spells them; the same words inside it do not', async () => {
  for (const [words, text] of [
    ['I want this to be built, the button should be blue. Send to Autark.', 'I want this to be built, the button should be blue'],
    ['Bau mir bitte eine Seite für den Laden send to Auto Arc', 'Bau mir bitte eine Seite für den Laden'],
    ['Bau mir eine Seite, sent to task', 'Bau mir eine Seite'],
    ['Bau mir eine Seite. Schick das an Autark!', 'Bau mir eine Seite'],
    ['Bau mir eine Seite und schick es an Otark', 'Bau mir eine Seite'],
    ['Bau mir eine Seite. Als Aufgabe senden', 'Bau mir eine Seite'],
  ]) assert.deepEqual(await read(words), { kind: 'send', text }, words);
  for (const words of ['Send to Autark the list of bugs', 'Write the offer and send it to Thomas', 'Schreib das Angebot und schick es an Thomas', 'Mach eine Liste der Aufgaben']) {
    assert.equal(sendWords(words), undefined, words);
    assert.deepEqual(await read(words), { kind: 'more' }, words);
  }
  assert.deepEqual(await read('Send to Autark'), { kind: 'more' }, 'nothing said yet');
});

test('a pause to think is no end: a request goes on until the send words or a long silence', async () => {
  assert.deepEqual(await read('Ich möchte, dass das gebaut wird, und zwar'), { kind: 'more' });
  const long = 'I want you to call Thomas back tomorrow and ask him about the offer and then write down what he says about it';
  assert.deepEqual(await read(long), { kind: 'more' });
  assert.deepEqual(await read({ words: long, final: true }), { kind: 'request', text: long }, 'a long text with a call in it is no call');
});

test('one word stops it', async () => {
  for (const words of ['Stopp', 'Stop.', 'Abbrechen', 'Ruf Thomas an. Nein, abbrechen!', 'Cancel, please']) assert.deepEqual(await read(words), { kind: 'stop' }, words);
  assert.notDeepEqual(await read('Stop the server at night and'), { kind: 'stop' });
});

test('what the rules do not settle goes to the helper model, with the people and rooms in front of it', async () => {
  const { s, asked } = services((request) => ({ choice: option(request, 'Programmers'), outcome: 'choice' }));
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf die Entwickler an' }, chats, new Set()), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].purpose, 'route');
  for (const name of ['Thomas', 'Blue room (meeting room)', 'No call', 'Not finished']) assert.ok(option(asked[0], name), name);
  assert.deepEqual(await read({ words: 'Ich will mit den Entwicklern reden', final: true }, (request) => ({ choice: option(request, 'Programmers'), outcome: 'choice' })), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' });
});

test('"call Thomas back tomorrow" is the model\'s to judge: a request stays one, a broken-off sentence goes on', async () => {
  const words = 'Call Thomas back tomorrow at nine';
  assert.deepEqual(await read(words, (request) => ({ choice: option(request, 'No call'), outcome: 'choice' })), { kind: 'more' });
  assert.deepEqual(await read({ words, final: true }, (request) => ({ choice: option(request, 'No call'), outcome: 'choice' })), { kind: 'request', text: words });
  assert.deepEqual(await read('Call the people from', (request) => ({ choice: option(request, 'Not finished'), outcome: 'choice' })), { kind: 'more' });
});

test('a model that is not sure calls nobody: on at a pause, asked back at the end', async () => {
  const unsure = (request: DecisionRequest) => ({ choice: option(request, 'Hanna'), outcome: 'unsure' as const, second: { choice: option(request, 'Anna Meyer')! } });
  assert.deepEqual(await read('Call Jana', unsure), { kind: 'more' });
  assert.deepEqual(await read({ words: 'Call Jana', final: true }, unsure), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-meyer', name: 'Anna Meyer' }] });
  assert.deepEqual(await read({ words: 'Call Xaver', final: true }, () => ({ none: true, outcome: 'none_fit' })), { kind: 'ask', action: 'call', among: [] }, 'whom?');
});

test('without a helper model an exact name still works and nothing is guessed', async () => {
  const s = { decisions: { available: () => false, decide: () => { throw new Error('not asked'); } } } as never;
  assert.equal((await spokenCommand(s, { words: 'Call Thomas' }, chats, new Set())).kind, 'call');
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf die Entwickler an', final: true }, chats, new Set()), { kind: 'ask', action: 'call', among: [] });
  assert.deepEqual(await spokenCommand(s, { words: 'Mach das Licht aus', final: true }, chats, new Set()), { kind: 'request', text: 'Mach das Licht aus' });
});
