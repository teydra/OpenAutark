// 7-1.4 (batch 7 #422–#428): a recogniser's word-by-word finals of one utterance stand as one transcript line
// (calls/live/utterance.ts writeHeard); a line ended by . ? !, a pause over UTTERANCE_MS or another speaker starts a new one.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UTTERANCE_MS, writeHeard } from '../../../src/runtime/calls/live/utterance.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

function room() {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo' });
  const say = (body: string, participant = 'device:pc', ms = 300) => {
    h.clock.set(h.clock.now() + ms);
    const row = { conversationId: chat.id, body, authorId: HUMAN_ID, authorKind: 'human' as const, meta: { call: { id: 'call_1', participant, name: 'PC' } } };
    return writeHeard(h.services, chat.id, row, () => h.chats.send(row));
  };
  const lines = () => h.chats.messages(chat.id, { limit: 50 }).filter((m) => m.kind === 'text').map((m) => m.body);
  return { h, say, lines };
}

test('7-1.4: words of one utterance a few hundred ms apart grow one line, its edit mark unset', () => {
  const { h, say, lines } = room();
  const first = say('Der Bus');
  for (const word of ['war', 'heute', 'wieder', 'ein', 'bisschen', 'spät.']) assert.equal(say(word, 'device:pc', 400).id, first.id);
  assert.deepEqual(lines(), ['Der Bus war heute wieder ein bisschen spät.']);
  assert.equal(h.chats.messages(first.conversationId, { limit: 5 }).find((m) => m.id === first.id)?.editedAt, undefined, 'no "edited" mark, no notice');
});

test('a volume word stands alone and is never merged into the line before', () => {
  const { say, lines } = room();
  say('Erzähl mir etwas');
  say('leiser');
  say('bitte lauter', 'device:pc', 200);
  assert.deepEqual(lines(), ['Erzähl mir etwas', 'leiser', 'bitte lauter']);
});

test('7-1.4: an ended sentence, a pause over the window or another speaker starts a new line', () => {
  const { say, lines } = room();
  say('Hallo.');
  say('Wie geht es');
  say('dir', 'device:pc', UTTERANCE_MS + 1);
  say('Gut', 'device:phone');
  say('danke'); // the PC again, after the phone's line: its own new line
  say('schön', 'device:phone');
  assert.deepEqual(lines(), ['Hallo.', 'Wie geht es', 'dir', 'Gut', 'danke', 'schön']);
});
