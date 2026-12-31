// A correction belongs to the speaker, not the recipient. No account or transport here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenCommand, type SpokenInput } from '../../../src/runtime/calls/spoken-command.ts';
import { inContext } from '../../../src/runtime/calls/spoken-context.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

const all = ['Thomas', 'Clara', 'Anna Meyer'].map((name) => ({ id: name, name, label: name }));
const chats = all.map(({ name }) => ({
  id: name, title: name, displayTitle: name, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_' + name, kind: 'agent' }],
})) as unknown as ConversationSummary[];
const services = { clock: { now: () => 1 }, tasks: { list: () => [], todos: () => [] } } as never;
const read = (input: SpokenInput, done: boolean) => spokenCommand(services, { places: true, ...input }, chats, new Set(), async (ask) => ({
  want: 'tell', sure: .99, place: ask.places.find((p) => p.id === 'Clara'), risk: 'none', done, ...(ask.doubt ? { meant: 'yes', called: 'Hey, order' } : {}),
}));

test('only the corrected message goes to Clara, before a longer pause too; from a locked phone of an older app it is held', async () => {
  for (const [start, locked, done] of [
    ['Tell Thomas? No, tell Clara', false, true], ['Hey, order tell Thomas no, tell Clara', false, false],
    ['Tell Thomas no tell Clara', true, true], ['Tell Thomas. No, tell Clara', true, true],
  ] as const) {
    const body = 'the tiles come on Monday.';
    const got = await read({ words: start + ' ' + body, locked, doubt: start.startsWith('Hey') }, done);
    assert.ok(got.kind === 'note' && got.to?.id === 'Clara' && !!got.hold === locked, JSON.stringify(got));
    assert.equal(got.text, body, start);
    assert.equal(got.done, done);
  }
});

const note = (text: string, id = 'Clara') => ({ kind: 'send' as const, to: { kind: 'chat' as const, id, name: id }, text });
test('keep the exact body, even quotes and names, but never send just a correction', () => {
  for (const [start, id, body] of [
    ['Tell Thomas, no, tell Clara: ', 'Clara', '“Thomas said no.”'],
    ['Sag Thomas. Nein, sag Anna Meyer, ', 'Anna Meyer', 'Die Tür ist 1,20 m breit.'],
    ['Tell Thomas no tell Clara: ', 'Clara', '“Tell Thomas, no, tell Anna Meyer the truth.”'],
    ['Tell Thomas no tell Clara ', 'Clara', 'send 10% to Thomas and keep £12.50.'],
  ]) {
    const words = start + body;
    assert.deepEqual(inContext({ words, places: true }, all, note(words, id)), note(body, id));
  }
  const empty = 'Tell Thomas. No, tell Clara.';
  assert.equal(inContext({ words: empty, places: true }, all, note(empty)).kind, 'more');
  for (const quote of ['Tell Clara exactly: Tell Thomas, no, tell Anna Meyer it is ready.', 'Tell Clara: “Tell Thomas, no, tell Anna Meyer it is ready.”']) {
    assert.deepEqual(inContext({ words: quote, places: true }, all, note(quote)), note(quote));
    assert.notEqual(inContext({ words: quote, places: true }, all, note(quote, 'Anna Meyer')).kind, 'send');
  }
  const words = 'Tell Thomas no tell Clara it is ready.';
  const send = note(words);
  const outside = { ...send, to: { ...send.to, people: true as const } };
  assert.deepEqual(inContext({ words, locked: true }, all, outside), { ...outside, text: 'it is ready.' });
});

test('picking a recipient after the correction cannot forward the discarded name', async () => {
  const asked = { action: 'tell' as const, among: [], text: 'Tell Thomas no tell Lara that we are late.' };
  const got = await read({ words: 'Clara.', asked }, true);
  assert.ok(got.kind === 'send' && got.to?.id === 'Clara');
  assert.equal(got.text, 'that we are late.');
});
