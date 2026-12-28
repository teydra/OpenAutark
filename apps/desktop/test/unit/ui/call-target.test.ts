// The page binds the voice at the tap, across retries, PC changes and a pick which opens a different chat.
// Owns: these assertions. Never: a real account, call, microphone or socket.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { AUDIENCE_CHANGED } from '../../../src/shared/model/room-visibility.ts';
import { VoiceTargetChanged } from '../../../src/shared/voice/conversation-parts.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { callTarget, forCall, openedTarget } from '../../../src/ui/chat/call/call-target.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession, resetSessionLink } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const original = { id: 'ch_room', chatRef: 'ref_original', settings: {}, members: [] };
const other = { ...original, chatRef: 'ref_other' };
async function link(person?: string) {
  rpc.status.value = 'open';
  await loadSession(async () => ({
    kind: person ? 'person' : 'owner', person: { id: person }, allowedMethods: [], chatRefs: true,
  }) as unknown as SessionInfo);
}

test('a start and its compatibility retry both carry the original chat; a stale retry never leaves the page', async () => {
  await link();
  conversations.value = [original] as never;
  const target = callTarget(original.id);
  const sent: Array<{ stay?: string; chatRef?: string }> = [];
  let change = false;
  const call = staying(forCall(target, (async (_method: string, params: typeof sent[number]) => {
    sent.push(params);
    if (params.stay) {
      if (change) conversations.value = [other] as never;
      throw Object.assign(new Error('older runtime'), { data: { details: { param: 'params.stay' } } });
    }
    return { callId: 'call_room' };
  }) as unknown as typeof rpc.call));
  await call('calls.start', { conversationId: original.id });
  assert.equal(sent.length, 2);
  assert.ok(sent[0].stay && !sent[1].stay);
  assert.ok(sent.every((row) => row.chatRef === original.chatRef));
  change = true;
  await assert.rejects(call('calls.start', { conversationId: original.id }), /reconnect/);
  assert.equal(sent.length, 3);
});

test('realtime waits for the handshake; an author change or reused number stops it', async () => {
  await link();
  conversations.value = [original] as never;
  const sent: unknown[] = [];
  const call = forCall(callTarget(original.id), (async (_method: string, params: unknown) => { sent.push(params); }) as unknown as typeof rpc.call);
  const open = () => call('calls.realtimeOpen', { conversationId: original.id });
  resetSessionLink();
  const first = open();
  assert.deepEqual(sent, []);
  await link();
  await first;
  assert.deepEqual(sent, [{ conversationId: original.id, chatRef: original.chatRef }]);
  await link('per_other');
  await assert.rejects(open(), /reconnect/);
  await link();
  conversations.value = [other] as never;
  await assert.rejects(open(), /reconnect/);
  assert.equal(sent.length, 1);
});

test('sharing changes the audience without changing the address; neither start path adopts it', async () => {
  await link();
  conversations.value = [original] as never;
  const conversationId = original.id, roomPublished = 'public-at-tap';
  const sent: unknown[] = [];
  const bind = () => forCall(callTarget(conversationId), (async (_method: string, params: unknown) => {
    sent.push(params);
  }) as unknown as typeof rpc.call);
  const old = bind();
  conversations.value = [{ ...original, settings: { room: true, roomPublished } }] as never;
  const audience = (e: unknown) => e instanceof VoiceTargetChanged && e.message === AUDIENCE_CHANGED;
  await assert.rejects(old('calls.start', { conversationId }), audience);
  await assert.rejects(old('calls.realtimeOpen', { conversationId }), VoiceTargetChanged);
  const fresh = bind();
  await fresh('calls.start', { conversationId });
  await fresh('calls.realtimeOpen', { conversationId });
  const expected = { conversationId, chatRef: original.chatRef, roomPublished };
  assert.deepEqual(sent, [expected, expected]);
  const refused = forCall(callTarget(conversationId), async () => { throw new RpcError({ code: 'conflict', message: AUDIENCE_CHANGED }); });
  await assert.rejects(refused('calls.start', { conversationId }), audience);
  await assert.rejects(refused('calls.realtimeOpen', { conversationId }), VoiceTargetChanged);
});

test('a scoped start requires the returned home reference, even if its summary arrives later', async () => {
  await link();
  conversations.value = [];
  const home = openedTarget(original.id, original.chatRef, 'owner');
  conversations.value = [original] as never;
  assert.deepEqual(await home, { author: 'owner', conversationId: original.id, chatRef: original.chatRef });
  await assert.rejects(openedTarget(original.id, undefined, 'owner'), /reconnect/);
  await assert.rejects(openedTarget(original.id, other.chatRef, 'owner'), /reconnect/);
});
