// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026; runtime/calls/spoken-command.ts): call, join, send, stop,
// a question back, or listen on – German and English, as a recognizer writes them, with names that sound alike.
// Owns: these assertions only. Never: a real model (the decision hub is a fake), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { DecisionRequest, DecisionResult } from '../../../src/runtime/contracts/models.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import { sendWords, soundOf } from '../../../src/runtime/calls/spoken-words.ts';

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
  room('c-monday', 'Montagsrunde'),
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
/** The helper model picks this option for sure. */
const picks = (part: string) => (request: DecisionRequest) => ({ choice: option(request, part), outcome: 'choice' as const });

test('a name said with nothing else around it is called at the first pause, without a model – German and English', async () => {
  for (const words of ['Call Thomas.', 'call Tomas', 'Please call Thomas now', 'Ruf Thomas an', 'Ruft Thomas an.', 'Ruf bitte mal Thomas an.', 'Ich möchte Thomas anrufen', 'Kannst du Thomas anrufen?', 'I want to talk to Thomas', 'Ich will mit Thomas sprechen.']) {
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
  const more = [...chats, chat('c-project', 'Projekt Thomas', ['otto', 'mia']), chat('c-berger', 'Paul Berger', ['paul'])];
  const { s } = services();
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf Thomas an' }, more, new Set()), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, 'the end of another name does not get in the way');
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf Berger an' }, more, new Set()), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-berger', name: 'Paul Berger' }] }, 'only its end: asked, not called');
});

test('the answer to a question back: one of the names, which one, yes, no', async () => {
  const asked = { action: 'call' as const, among: ['c-meyer', 'c-maier'] };
  assert.deepEqual(await read({ words: 'The second one', asked }), { kind: 'call', conversationId: 'c-maier', name: 'Anna Maier' });
  assert.deepEqual(await read({ words: 'Die erste', asked }), { kind: 'call', conversationId: 'c-meyer', name: 'Anna Meyer' });
  assert.deepEqual(await read({ words: 'Nein, Thomas', asked }), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' });
  assert.deepEqual(await read({ words: 'Ja', asked: { action: 'join', among: ['c-blue'] } }), { kind: 'join', conversationId: 'c-blue', name: 'Blue room' });
  assert.deepEqual(await read({ words: 'Nein.', asked }), { kind: 'stop' });
  assert.deepEqual(await read({ words: 'Anna', asked }), { kind: 'more' }, 'still both');
  const both = { kind: 'ask', action: 'call', among: [{ conversationId: 'c-meyer', name: 'Anna Meyer' }, { conversationId: 'c-maier', name: 'Anna Maier' }] };
  assert.deepEqual(await read({ words: 'Anna Meyer.', asked: { action: 'call', among: [] }, final: true }), both, '"Call whom?" – a name two of them have');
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
    assert.deepEqual(await read(words, picks('No command')), { kind: 'more' }, words);
  }
  assert.deepEqual(await read('Send to Autark'), { kind: 'more' }, 'nothing said yet');
});

test('a pause to think is no end: a request goes on until the send words or a long silence', async () => {
  assert.deepEqual(await read('Ich möchte, dass das gebaut wird, und zwar'), { kind: 'more' });
  const long = 'I want you to call Thomas back tomorrow and ask him about the offer and then write down what he says about it';
  assert.deepEqual(await read(long, picks('No command')), { kind: 'more' });
  assert.deepEqual(await read({ words: long, final: true }, picks('No command')), { kind: 'request', text: long }, 'a long text with a call in it is no call');
});

test('one word stops it', async () => {
  for (const words of ['Stopp', 'Stop.', 'Abbrechen', 'Ruf Thomas an. Nein, abbrechen!', 'Cancel, please']) assert.deepEqual(await read(words), { kind: 'stop' }, words);
  assert.notDeepEqual(await read('Stop the server at night and', picks('Not finished')), { kind: 'stop' });
});

test('what the rules do not settle goes to the helper model, with the people and rooms in front of it', async () => {
  const { s, asked } = services((request) => ({ choice: option(request, 'Programmers'), outcome: 'choice' }));
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf die Entwickler an' }, chats, new Set()), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].purpose, 'route');
  for (const name of ['Thomas', 'Blue room (meeting room)', 'No command', 'Not finished']) assert.ok(option(asked[0], name), name);
  assert.deepEqual(await read({ words: 'Ich will mit den Entwicklern reden', final: true }, (request) => ({ choice: option(request, 'Programmers'), outcome: 'choice' })), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' });
});

test('"call Thomas back tomorrow" is the model\'s to judge: a request stays one, a broken-off sentence goes on', async () => {
  const words = 'Call Thomas back tomorrow at nine';
  assert.deepEqual(await read(words, (request) => ({ choice: option(request, 'No command'), outcome: 'choice' })), { kind: 'more' });
  assert.deepEqual(await read({ words, final: true }, (request) => ({ choice: option(request, 'No command'), outcome: 'choice' })), { kind: 'request', text: words });
  assert.deepEqual(await read('Ich will mit den Programmierern reden', picks('Programmers')), { kind: 'call', conversationId: 'c-dev', name: 'Programmers' }, 'at the first pause');
  assert.deepEqual(await read({ words: 'Talk to Thomas about the offer', final: true }, picks('No command')), { kind: 'request', text: 'Talk to Thomas about the offer' });
  assert.deepEqual(await read('Call the people from', (request) => ({ choice: option(request, 'Not finished'), outcome: 'choice' })), { kind: 'more' });
});

test('a model that is not sure calls nobody: it is asked back at once', async () => {
  const unsure = (request: DecisionRequest) => ({ choice: option(request, 'Hanna'), outcome: 'unsure' as const, second: { choice: option(request, 'Anna Meyer')! } });
  assert.deepEqual(await read('Call Jana', unsure), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-meyer', name: 'Anna Meyer' }] });
  assert.deepEqual(await read('Call Xaver', () => ({ none: true, outcome: 'none_fit' })), { kind: 'ask', action: 'call', among: [] }, 'at the first pause, not after twenty seconds');
  assert.deepEqual(await read('Call and a mayor.', picks('Anna Maier')), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-meyer', name: 'Anna Meyer' }, { conversationId: 'c-maier', name: 'Anna Maier' }] }, 'however sure the model is, nobody hears which Anna');
  assert.deepEqual(await read({ words: 'Call Jana', final: true }, unsure), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-hanna', name: 'Hanna' }, { conversationId: 'c-meyer', name: 'Anna Meyer' }] });
  assert.deepEqual(await read({ words: 'Call Xaver', final: true }, () => ({ none: true, outcome: 'none_fit' })), { kind: 'ask', action: 'call', among: [] }, 'whom?');
});

test('without a helper model an exact name still works and nothing is guessed', async () => {
  const s = { decisions: { available: () => false, decide: () => { throw new Error('not asked'); } } } as never;
  assert.equal((await spokenCommand(s, { words: 'Call Thomas' }, chats, new Set())).kind, 'call');
  assert.deepEqual(await spokenCommand(s, { words: 'Ruf die Entwickler an', final: true }, chats, new Set()), { kind: 'ask', action: 'call', among: [] });
  assert.deepEqual(await spokenCommand(s, { words: 'Mach das Licht aus', final: true }, chats, new Set()), { kind: 'request', text: 'Mach das Licht aus' });
});

test('command words bent by a metre of air still count right after "Hey Autark" (as the emulator\'s runs wrote them down)', async () => {
  for (const words of ['-cruft Thomas an.', 'Grüfft Thomas an.', 'Kruft Thomas an.', 'Cole Thomas.', 'Cold Thomas']) {
    assert.deepEqual(await read(words), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas' }, words);
  }
  for (const words of ['Dritte Montagsrunde bei.', '3. Montagsrunde bei.', 'Joined the Montagsrunde']) {
    assert.deepEqual(await read(words), { kind: 'join', conversationId: 'c-monday', name: 'Montagsrunde' }, words);
  }
  for (const words of ['Abwischen.', 'Cunts.']) assert.deepEqual(await read(words), { kind: 'stop' }, words);
  for (const words of ['Rufe Annammeier an.', 'Ruf eine Meier an.', 'Rufe an der Meier an.']) { // the name in one word, or only its end
    assert.deepEqual(await read(words), { kind: 'ask', action: 'call', among: [{ conversationId: 'c-meyer', name: 'Anna Meyer' }, { conversationId: 'c-maier', name: 'Anna Maier' }] }, words);
  }
  for (const words of ['Schreib das auf. Schickt es an, au-ta-c.', 'Schreib das auf. Schickt es einen Autotag.']) assert.deepEqual(await read(words), { kind: 'send', text: 'Schreib das auf' }, words);
  assert.deepEqual(await read('-k, ich brauche eine Übersicht über alle offenen Rechnungen. Schickt es einen Outtag.'), { kind: 'send', text: 'ich brauche eine Übersicht über alle offenen Rechnungen' });
  assert.deepEqual(await read('I need an overview of the open invoices. Send to Orta.'), { kind: 'send', text: 'I need an overview of the open invoices' });
  assert.deepEqual(await read({ words: 'It is cold, Thomas is ill', final: true }, picks('No command')), { kind: 'request', text: 'It is cold, Thomas is ill' }, 'a bent word in a sentence is only a word');
});

test('a chat\'s name, another name or another thing behind "send to" is never taken for Autark', () => {
  for (const words of ['Write it down and send it to Otto', 'Schreib das auf und schick das an Uta', 'Schick das an Dirk', 'Schick das an ADAC', 'Schick das an den Autor', 'Mach das fertig und schick einen Auftrag', 'Schick das an Anna', 'Schick mir eine Aufgabe']) {
    assert.equal(sendWords(words), undefined, words);
  }
  assert.equal(sendWords('Write it down. Send to Orta'), 'Write it down');
  assert.equal(sendWords('Write it down. Santa Orta'), 'Write it down');
  for (const words of ['Book a week in Santa Marta', 'Write to Santa Claus', 'Take a picture of the center', 'Find the center of town', 'Mach einen Termin im Center Aufgaben']) assert.equal(sendWords(words), undefined, words);
  for (const name of ['Orta', 'Olta Berisha', 'Otto']) assert.equal(sendWords('Write it down. Send to Orta', [name]), undefined, name);
  assert.equal(sendWords('Write it down. Send to Autark', ['Orta', 'Artak']), 'Write it down', 'said as it is, it is Autark');
});

test('a command word at the end of a longer dictation: the model alone decides whether it is meant as one', async () => {
  const before = 'I want the button on the first page to be blue and the text under it a little larger than now.';
  const call = `${before} Call Thomas.`;
  assert.deepEqual(await read(call, picks('Thomas')), { kind: 'call', conversationId: 'c-thomas', name: 'Thomas', text: before }, 'the dictation goes along');
  assert.deepEqual(await read(call, picks('No command')), { kind: 'more' });
  assert.deepEqual(await read({ words: call, final: true }, picks('No command')), { kind: 'request', text: call });
  const send = `${before} And send that to the order.`;
  assert.deepEqual(await read(send, picks('Send:')), { kind: 'send', text: before.slice(0, -1) });
  assert.deepEqual(await read(send, picks('No command')), { kind: 'more' });
  assert.deepEqual(await read(`${before} Center Order`, picks('Send:')), { kind: 'send', text: before.slice(0, -1) }, '"send to Autark" in an English recognizer');
  assert.deepEqual(await read('Book a hotel for two nights in March, somewhere quiet and not too expensive in the center of town', picks('No command')), { kind: 'more' });
  const stop = 'Schreib dem Team, dass ich morgen später komme. Abwischen.';
  assert.deepEqual(await read(stop, picks('Stop:')), { kind: 'stop' });
  assert.deepEqual(await read(stop, picks('No command')), { kind: 'more' });
  assert.deepEqual(await read('Mach den Server jeden Abend um zehn aus und wenn etwas nicht geht, dann ist stop'), { kind: 'more' }, 'part of the request: nobody is asked, nothing dropped');
  const { s, asked } = services(picks('No command'));
  await spokenCommand(s, { words: call }, chats, new Set());
  assert.ok(asked[0].context?.endsWith('Their last words: "Call Thomas."'), asked[0].context);
  assert.equal(option(asked[0], 'Send:'), undefined, 'only what was said is offered');
  assert.deepEqual(await read(before), { kind: 'more' }, 'no command word: nobody is asked');
});

test('without a helper model a command word in a longer dictation stays part of it, and nothing said is dropped', async () => {
  const s = { decisions: { available: () => false, decide: () => { throw new Error('not asked'); } } } as never;
  const words = 'I want the button on the first page to be blue and the text under it a little larger. Call Thomas.';
  assert.deepEqual(await spokenCommand(s, { words }, chats, new Set()), { kind: 'more' });
  assert.deepEqual(await spokenCommand(s, { words, final: true }, chats, new Set()), { kind: 'request', text: words });
  assert.deepEqual(await spokenCommand(s, { words: 'It is cold, Thomas is ill', final: true }, chats, new Set()), { kind: 'request', text: 'It is cold, Thomas is ill' });
  assert.deepEqual(await spokenCommand(s, { words: 'Schreib dem Team, dass ich später komme. Abwischen.', final: true }, chats, new Set()), { kind: 'request', text: 'Schreib dem Team, dass ich später komme. Abwischen.' });
});