// The page sees private offers only for the current link and meeting. An offer is not an approval.
// Owns: invitation, response and late-answer checks with a stand-in runtime. Never: opens a call or sends a real request.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batch, signal } from '@preact/signals';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { RoomTopic } from '../../../src/shared/model/room-topics.ts';
import { conversations } from '../../../src/ui/lib/chat-map.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session, sessionDisconnected } from '../../../src/ui/lib/session.ts';
import { replyToRoom, roomDoor, useRoomTopics, watchRoomTopics } from '../../../src/ui/meeting/room-topics.ts';

const chat = { id: 'room', chatRef: 'ref', settings: { room: true, roomEntry: 'ask', roomMatching: true } } as ConversationSummary;
const call = { conversationId: chat.id, callId: 'live', state: 'running' };
const topic: RoomTopic = { conversationId: chat.id, callId: call.callId, entry: 'ask', state: 'ready', offer: 'Budget review', requests: [] };

test('only an exact approval, an existing seat, an open room or an empty room permits Join', () => {
  assert.equal(roomDoor(chat, undefined, []), 'Join');
  assert.equal(roomDoor({ id: chat.id, settings: { room: true } }, call.callId, []), 'Join');
  assert.equal(roomDoor(chat, call.callId, []), 'Checking');
  assert.equal(roomDoor(chat, call.callId, [topic]), 'Request');
  assert.equal(roomDoor(chat, call.callId, [{ ...topic, state: 'pending' }]), 'Pending');
  assert.equal(roomDoor(chat, call.callId, [{ ...topic, state: 'denied' }]), 'Denied');
  const approved: RoomTopic = { ...topic, state: 'approved' };
  assert.equal(roomDoor(chat, call.callId, [approved]), 'Join');
  assert.equal(roomDoor(chat, call.callId, [{ ...topic, state: 'inside' }]), 'Join');
  assert.equal(roomDoor(chat, 'new', [approved]), 'Checking');
  assert.equal(roomDoor({ ...chat, id: 'other' }, call.callId, [approved]), 'Checking');
});

test('one page read across views; no private data from a late poll, another company, or a call that ended', async (t) => {
  const calls = signal<typeof call[]>([]);
  const reads: ((topics: RoomTopic[]) => void)[] = [];
  const writes: unknown[] = [];
  t.mock.method(rpc, 'call', (method: string, params: unknown) => {
    if (method === 'calls.roomTopics') return new Promise<RoomTopic[]>((resolve) => reads.push(resolve));
    writes.push({ method, params });
    return Promise.resolve({ state: 'approved' });
  });
  const signIn = () => batch(() => {
    session.value = negotiated.value = { kind: 'device', secure: true, allowedMethods: ['calls.roomTopics', 'calls.roomReply', 'calls.start'] };
  });
  const stop = watchRoomTopics(() => calls.value);
  t.after(() => {
    stop();
    conversations.value = [];
    rpc.status.value = 'connecting';
    session.value = negotiated.value = null;
  });
  conversations.value = [chat];
  rpc.status.value = 'open';
  signIn();
  calls.value = [{ ...call, state: 'ringing' }];
  assert.equal(reads.length, 0, 'idle rooms and rings do not poll');
  calls.value = [call];
  calls.value = [{ ...call }, call]; // a live list update and the local state of the same call
  assert.deepEqual(useRoomTopics(), []);
  assert.deepEqual(useRoomTopics(), []);
  assert.equal(reads.length, 1);
  sessionDisconnected();
  session.value = negotiated.value = { kind: 'owner', secure: true, allowedMethods: ['calls.start'] };
  assert.equal(reads.length, 1, 'no private poll on an older PC');
  sessionDisconnected();
  signIn();
  assert.equal(reads.length, 2);
  reads[0]!([topic]);
  await Promise.resolve();
  assert.deepEqual(useRoomTopics(), [], 'late answer for the very same numbers on the old link');
  reads[1]!([topic, { ...topic, callId: 'ended' }, { ...topic, conversationId: 'hidden' }]);
  await Promise.resolve();
  assert.deepEqual(useRoomTopics(), [topic]);
  await replyToRoom(topic, 'request');
  assert.equal(reads.length, 3, 'a reply refreshes the shared view now');
  reads[2]!([{ ...topic, state: 'approved' }]);
  await Promise.resolve();
  assert.equal(roomDoor(chat, call.callId, useRoomTopics()), 'Join');
  assert.deepEqual(writes, [{ method: 'calls.roomReply', params: {
    conversationId: chat.id, callId: call.callId, action: 'request',
  } }], 'approval itself does not start audio');
  const card = useRoomTopics()[0]!;
  calls.value = [];
  assert.deepEqual(useRoomTopics(), []);
  await assert.rejects(replyToRoom(card, 'decline'), /meeting changed/);
  assert.equal(writes.length, 1);
  calls.value = [call];
  reads[3]!([topic]);
  await Promise.resolve();
  assert.deepEqual(useRoomTopics(), [topic]);
  conversations.value = [{ ...chat, settings: { ...chat.settings, roomMatching: false } }];
  assert.deepEqual(useRoomTopics(), [], 'turning off matching retires the private card immediately');
  reads[4]!([topic]);
  await Promise.resolve();
  assert.equal(useRoomTopics()[0]!.offer, undefined, 'an earlier offer stays hidden after a settings change');
  conversations.value = [];
  assert.deepEqual(useRoomTopics(), [], 'removing the chat immediately removes its private view');
});
