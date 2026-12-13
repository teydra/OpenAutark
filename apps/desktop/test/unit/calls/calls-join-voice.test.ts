// Calls v3 (08.12.2026) / 3.1.182: a second device comes into a call whose voice runs over WebRTC, through the real RPC
// table. Another person's join leaves the first device's voice running – by calls.start, by calls.realtimeOpen with and
// without the callId, and by the voice engine's own socket path, which refuses a device that does not hold the call; it
// stays in the call without that voice. The holder's own person joining on another device takes the voice there (no flag),
// and the earlier device stays in as their quiet leg.
// Owns: these assertions only. Never: a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord, TAKEN_OVER } from '../../../src/shared/model/call.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import type { LiveVoiceEngine, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { engineCandidates, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import type { VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { voiceCallsOf } from '../../../src/runtime/calls/voice/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as voiceRpc } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { fakeVoice } from './voice-fake.ts';

const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';

function setup(t: { after: (fn: () => void) => void }) {
  const table = s1Table();
  calls(table);
  voiceRpc(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_alex', 'Alex'));
  const account = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 };
  const settings = f.services.settings.get();
  Object.assign(f.services, {
    accounts: { list: () => [account], get: () => account, apiKey: async () => 'sk-test' },
    catalog: { list: () => [{ provider: 'openai', model: 'gpt-realtime-mini', accounts: [] }] },
    settings: { ...f.services.settings, get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }) },
  });
  createCalls(f.services as RuntimeServices, { voice: fakeVoice(() => '').opener });
  t.after(() => stopCalls(f.services));
  const sessions: Array<{ closed: boolean }> = [];
  const voices = voiceCallsOf(f.services)!;
  (voices as unknown as { deps: VoiceCallsDeps }).deps.engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => {
    const state = { closed: false };
    sessions.push(state);
    const session = { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, close() { state.closed = true; } } as unknown as LiveVoiceSession;
    return { session, answer: OFFER };
  } });
  const offered = engineCandidates({ accounts: [account as never], realtime: 'auto', mayBill: () => true, liveOn: () => 0 }).filter((one) => one.offer.id === 'gpt-live');
  voices.candidates = () => offered;
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const chat = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const rows = () => f.chats.messages(chat.id, { limit: 50 }).map((m) => callRecord(m)).filter((record) => record !== undefined);
  const start = async () => {
    const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
    await owner.call('calls.voiceOffer', { callId, sdp: OFFER });
    return callId;
  };
  /** The call's holder is another person (as a synced row of a colleague's PC would show it): the phone joins beside them. */
  const someoneElse = (callId: string) => {
    const row = f.chats.messages(chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === callId)!;
    writeCallRow(f.services as RuntimeServices, row.id, (record) => ({ ...record, personId: 'user:9', person: 'Sam' }));
  };
  return { f, owner, phone, chat, rows, sessions, voices, start, someoneElse };
}

test('another person\'s join while a WebRTC voice runs: the first voice keeps running, the joining device is in the call without one', async (t) => {
  const { phone, chat, rows, sessions, voices, start, someoneElse } = setup(t);
  const callId = await start();
  someoneElse(callId);
  assert.equal(sessions.length, 1);

  await phone.call('calls.start', { conversationId: chat.id });
  await assert.rejects(phone.call('calls.realtimeOpen', { conversationId: chat.id }), /you are in the call/, 'without a callId');
  await assert.rejects(phone.call('calls.realtimeOpen', { conversationId: chat.id, callId }), /you are in the call/, 'with it');
  await assert.rejects(phone.call('calls.voiceOffer', { callId, sdp: OFFER }), /Another device holds/);

  assert.equal(sessions[0].closed, false, 'the first device\'s voice runs on');
  assert.equal(sessions.length, 1, 'no second voice was opened');
  assert.ok((voices as unknown as { voice(id: string): unknown }).voice(callId), 'still the call\'s voice');
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].participant, 'device:pc');
  assert.deepEqual(rows()[0].joined?.map((leg) => leg.participant), ['device:dev_phone']);
});

test('another person\'s realtime voice with the callId alone brings the device into the call and leaves the running voice', async (t) => {
  const { phone, chat, rows, sessions, start, someoneElse } = setup(t);
  const callId = await start();
  someoneElse(callId);
  await assert.rejects(phone.call('calls.realtimeOpen', { conversationId: chat.id, callId }), /you are in the call/);
  assert.equal(sessions[0].closed, false);
  assert.deepEqual(rows()[0].joined?.map((leg) => leg.participant), ['device:dev_phone']);
});

test('3.1.182: the same person\'s join replaces the voice – the earlier device stays in, quiet', async (t) => {
  const { owner, phone, chat, rows, sessions, start } = setup(t);
  const callId = await start();
  await phone.call('calls.start', { conversationId: chat.id, callId });
  await phone.call('calls.voiceOffer', { callId, sdp: OFFER });
  await assert.rejects(owner.call('calls.realtimeOpen', { conversationId: chat.id, callId, handoff: false }), new RegExp(TAKEN_OVER));
  assert.equal(sessions[0].closed, true, 'the window\'s voice ended');
  assert.equal(sessions[1].closed, false, 'the phone\'s runs');
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].participant, 'device:dev_phone');
  assert.deepEqual(rows()[0].joined?.map((leg) => leg.participant), ['device:pc'], 'the window is in as the quiet leg');
  assert.equal(rows()[0].endedAt, undefined);
});
