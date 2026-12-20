// context/message-ref.ts (CEO 20.12.2026: one name per message): an agent names a message as chat lines show it –
// "1.1.2 #232", "1.1.2#232", "#232" or 232 in the chat it speaks in, even the whole line label – and an old store id
// still finds it, silently; what agents read names a message by its chat and number only.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { findMessage, messageRef, parseMessageRef, shownIdOf, storeIdOf } from '../../../src/runtime/context/message-ref.ts';
import { agent, harness } from '../chat/harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const other = h.chats.create({ agentIds: ['ag_ava'], humans: false, createdBy: 'ag_ava', lead: 'ag_ava' });
  const first = h.chats.send({ conversationId: chat.id, body: 'Plan the launch', authorId: HUMAN_ID });
  const second = h.chats.send({ conversationId: chat.id, body: 'On it', authorId: 'ag_ava' });
  const elsewhere = h.chats.send({ conversationId: other.id, body: 'Room line', authorId: 'ag_ava' });
  return { h, chat, other, first, second, elsewhere };
}

test('parseMessageRef reads every form a chat line shows, and nothing else', () => {
  assert.deepEqual(parseMessageRef('1.1.2 #232'), { chat: '1.1.2', seq: 232 });
  assert.deepEqual(parseMessageRef('1.1.2#232'), { chat: '1.1.2', seq: 232 });
  assert.deepEqual(parseMessageRef(' 1.1.2  # 232 '), { chat: '1.1.2', seq: 232 });
  assert.deepEqual(parseMessageRef('#232'), { seq: 232 });
  assert.deepEqual(parseMessageRef('232'), { seq: 232 });
  assert.deepEqual(parseMessageRef(232), { seq: 232 });
  assert.deepEqual(parseMessageRef('[1.1.2 "Launch" · Ava · 14:05 #232]'), { chat: '1.1.2', seq: 232 }, 'the whole line label');
  for (const not of ['msg_1maa0000000000000', '', '#0', '0', 'abc', '#-3', '1.1.2 #'] as const) assert.equal(parseMessageRef(not), undefined, not);
});

test('findMessage: chat and number, a number in the given chat, an old id – each finds the one message', () => {
  const { h, chat, other, first, second, elsewhere } = setup();
  assert.equal(messageRef(second), `${chat.id} #${second.seq}`);
  assert.equal(findMessage(h.chats, `${chat.id} #${second.seq}`)?.id, second.id);
  assert.equal(findMessage(h.chats, `${chat.id}#${first.seq}`)?.id, first.id);
  assert.equal(findMessage(h.chats, `#${second.seq}`, chat.id)?.id, second.id, '#n in the chat it speaks in');
  assert.equal(findMessage(h.chats, second.seq, chat.id)?.id, second.id);
  assert.equal(findMessage(h.chats, `${other.id} #${elsewhere.seq}`, chat.id)?.id, elsewhere.id, 'a named chat beats the default');
  assert.equal(findMessage(h.chats, second.id)?.id, second.id, 'an old id still works');
  assert.equal(findMessage(h.chats, `#${second.seq}`), undefined, 'a bare number needs a chat');
  assert.equal(findMessage(h.chats, `${chat.id} #99`), undefined);
  assert.equal(findMessage(h.chats, 'msg_nothing00000000'), undefined);
});

test('storeIdOf and shownIdOf translate between what agents read and the store\'s key', () => {
  const { h, chat, second } = setup();
  assert.equal(storeIdOf(h.chats, `${chat.id} #${second.seq}`), second.id);
  assert.equal(storeIdOf(h.chats, `#${second.seq}`, chat.id), second.id);
  assert.equal(storeIdOf(h.chats, second.id), second.id, 'an old id stays itself');
  assert.equal(storeIdOf(h.chats, 'ri_call000000000'), 'ri_call000000000', 'a tool call keeps its own id');
  assert.equal(storeIdOf(h.chats, `${chat.id} #99`), `${chat.id} #99`, 'an unknown name comes back as given');
  assert.equal(shownIdOf(h.chats, second.id), `${chat.id} #${second.seq}`);
  assert.equal(shownIdOf(h.chats, 'ri_call000000000'), 'ri_call000000000');
});
