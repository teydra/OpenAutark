// Whoever wants into a meeting lands in one, or is asked which: never in a call with somebody.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import type { ReadSpoken } from '../../../src/runtime/calls/spoken-model.ts';

const chat = (id: string, title: string, room: boolean) => ({
  id, title, displayTitle: title, settings: { room }, members: room ? [] : [{ memberId: `a-${id}`, kind: 'agent' }],
}) as unknown as ConversationSummary;
const chats = [chat('konrad', 'Konrad', false), chat('nord', 'Studio Nord', true), chat('sued', 'Studio Süd', true)];
/** The model read a wish to join `id`. */
const joins = (id: string): ReadSpoken => async ({ places }) => ({ want: 'join', sure: 1, place: places.find((place) => place.id === id) });
const hear = (words: string, id: string) => spokenCommand({} as never, { words, places: true, final: true }, chats, new Set(), joins(id));

test('a room is joined by its name, and by the model in any wording', async () => {
  for (const words of ['Join Studio Nord', 'Geh in das Studio Nord']) {
    const said = await hear(words, 'nord');
    assert.ok(said.kind === 'join' && said.conversationId === 'nord', words);
  }
});

test('a wish to join somebody who is no meeting asks which meeting, whatever the model read', async () => {
  for (const words of ['Join Konrad', 'Geh in den Konrad']) {
    const said = await hear(words, 'konrad');
    assert.ok(said.kind === 'ask' && said.action === 'join', words);
    assert.deepEqual(said.among.map((one) => one.conversationId), ['nord', 'sued'], words);
  }
});
