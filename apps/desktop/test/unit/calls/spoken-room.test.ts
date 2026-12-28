// A named room is not a request for a call, even as the answer to “Which meeting?”.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';

const chat = (id: string, name: string, room = true) => ({
  id, title: name, displayTitle: name, settings: { room }, chatRef: 'ref-' + id,
  members: room ? [] : [{ memberId: id, kind: 'agent' }],
}) as unknown as ConversationSummary;
const chats = [chat('agent', 'Konrad', false), chat('other', 'Other room'), chat('room', 'Company Room')];
const asking = { asked: { action: 'join' as const, among: [] } };
const hear = (words: string, input: Partial<SpokenInput> = {}, targets = chats, running = ['other']) =>
  spokenCommand({} as never, { words, places: true, final: true, ...input }, targets, new Set(running), async ({ places }) =>
    ({ want: 'call', sure: 1, place: places.find((place) => place.id === 'agent') }));
const joined = { kind: 'join', conversationId: 'room', chatRef: 'ref-room', name: 'Company Room' };

test('only the exact room wins over a person, a running meeting and a longer title', async () => {
  const targets = [...chats, chat('long', 'Company Room East'), chat('alias', 'Company Room', false)];
  for (const words of ['Hey Autark, join Company Room', 'Geh in den Company Room.', 'Gehe ins Company Room!', 'Bitte geh in den Company-Room']) {
    assert.deepEqual(await hear(words, { final: false }, targets), joined, words);
    assert.deepEqual(await hear(words, asking, targets), joined, words);
  }
  assert.deepEqual(await hear('Gehe ins Studio Nord', {}, [...chats, chat('n', 'Studio Nord')]),
    { kind: 'join', conversationId: 'n', chatRef: 'ref-n', name: 'Studio Nord' });
});

test('a join question can be answered by name or corrected to a call', async () => {
  const input = { asked: { action: 'join' as const, among: ['other'], chatRefs: ['ref-other'], names: ['Other room'] } };
  assert.deepEqual(await hear('Company Room', input), joined);
  assert.deepEqual(await hear('Geh in den Company Room', input), joined);
  for (const words of ['Company', 'Konrad', 'Unlisted room']) {
    assert.deepEqual(await hear(words, asking), { kind: 'ask', action: 'join', among: [] }, words);
  }
  assert.deepEqual(await hear('Join Company Room', { amid: true, final: false }), { kind: 'more' });
  const call = await hear('No, call Konrad instead', input);
  assert.ok(call.kind === 'call' && call.conversationId === 'agent');
});

test('duplicate, missing and partial names cannot open any conversation', async () => {
  const duplicate = await hear('Join Company Room', {}, [...chats, chat('two', 'Company-Room')]);
  assert.ok(duplicate.kind === 'ask' && duplicate.action === 'join' && duplicate.among.length === 2);
  for (const words of ['Join Company', 'Join Company Room East', 'Join Daily', 'Join', 'Geh in den anderen Raum', 'Geh in den Company', 'Join Konrad']) {
    for (const input of [{}, asking]) {
      const result = await hear(words, input);
      assert.ok(result.kind === 'request' || (result.kind === 'ask' && result.action === 'join' && !result.among.length), words + ': ' + JSON.stringify(result));
    }
  }
});

test('keep negated, repeated and dictated commands out of calls', async () => {
  for (const words of ['Gehe ins Company Room. Geh in den Company Room.', 'Do not join Company Room', 'Geh nicht in den Company Room',
    'Geh in den Company Room nicht', '“Join Company Room.”', 'She said, join Company Room.', 'Er sagte: Geh in den Company Room.',
    'Join Company Room tomorrow', 'Join Company Room. No, wait.']) {
    const result = await hear(words);
    assert.deepEqual(result, { kind: 'request', text: words }, words);
  }
});
