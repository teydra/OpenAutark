// Phone voice routing through the real chat list and RPC handlers, without a model or a live call.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { code, MARA, pc } from '../rpc/ceo-pc.ts';

test('both phone voice routes see the empty Company room even though the sidebar does not', async (t) => {
  const { services, chats, phone } = pc(t, 1);
  createCompanyRoom(services);
  const room = chats.get(COMPANY_ROOM_ID)!;
  assert.ok(!chats.list().some((chat) => chat.id === room.id));
  const words = 'Join Company Room';
  const said = await phone.call('calls.said', { words, final: true });
  assert.deepEqual(said, { kind: 'join', conversationId: room.id, chatRef: room.chatRef, name: room.title });
  assert.deepEqual(await phone.call('calls.said', { words: 'Geh in den Company Room', final: true }), said);
  const auto = await phone.call<{ conversationId: string; chatRef: string }>('calls.auto', { words });
  assert.deepEqual([auto?.conversationId, auto?.chatRef], [room.id, room.chatRef]);
  assert.deepEqual(chats.messages(room.id), []);
});

test('voice uses the meeting title, not the other member’s name, and respects invitations', async (t) => {
  const { chats, phone } = pc(t, 2);
  const room = chats.create({ title: 'Board', agentIds: [MARA], createdBy: 'human', settings: { meeting: 'restricted' } });
  const words = 'Join Board';
  assert.deepEqual(await phone.call('calls.said', { words, final: true }),
    { kind: 'join', conversationId: room.id, chatRef: room.chatRef, name: 'Board' });
  chats.setMembers(room.id, { remove: ['human'] }, 'human');
  assert.equal(await code(phone, 'calls.auto', { words }), 'conflict');
  assert.doesNotMatch(JSON.stringify(await phone.call('calls.said', { words: 'Join the meeting', final: true })), /Board/);
});

test('voice does not open other hidden chats, archived rooms or private phone calls', async (t) => {
  const { chats, phone } = pc(t, 1);
  chats.create({ title: 'Workshop', agentIds: [MARA], createdBy: MARA, humans: false });
  const old = chats.create({ title: 'Old stage', agentIds: [], createdBy: 'human', settings: { room: true } });
  chats.archive(old.id);
  chats.create({ title: 'Private line', agentIds: [], createdBy: 'human', settings: { meeting: 'restricted', source: { kind: 'phone' } } });
  assert.equal(await phone.call('calls.auto', { words: 'Call Workshop' }), null);
  for (const words of ['Join Old stage', 'Join Private line']) {
    assert.equal(await code(phone, 'calls.auto', { words }), 'conflict', words);
  }
});
