// 8.1.22: a person's call moves from the phone (PC A) to the window of PC B, B's live voice does not connect, and the window's
// voice conversation stands in. The phone's one Join must bring the call back for good: also when it comes while B's voice is
// still opening, the window must not take the call again.
// Real: both PCs (two-pcs.ts), the window's joinCall, startLive with its MediaLeg, and VoiceSessions.
// Played: the provider's refusal, when its answer reaches the window, the microphone and the peer connection.
// Owns: these assertions only. Never: the reach check before a Join (moved-voice.test.ts) or the page's buttons.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { stopVoice, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import { joinCall, startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { OWNER, TestClient } from '../rpc/s1-helpers.ts';
import { PHONE, settle, world } from './two-pcs.ts';

const plan = { id: 'acc_plan', provider: 'codex', auth: 'cli', home: '/logins/plan', state: 'ok', enabled: true, priority: 0, planVoice: true } as unknown as Account;
const ON_PHONE = `dev_a/device:${PHONE}`, ON_WINDOW = 'dev_b/device:pc';
const refused: LiveFetch = async () => ({ status: 401, headers: { get: () => null }, text: async () => '' });

/** A call on A – the phone's, or `begin`'s –, and B's window as the page: its Join and Call, its live voice and the voice conversation that stands in. */
async function moving(begin?: (w: Awaited<ReturnType<typeof world>>) => string) {
  const w = await world();
  const callId: string = begin ? begin(w) : (await w.phone.asPage('calls.start', { conversationId: w.chat.id })).callId;
  await settle();
  const opening: { until?: Promise<void>; live?: Promise<void> } = {}; // when B's voice offer, and its list of running calls, are answered
  Object.assign(w.b.services, { accounts: { list: () => [plan], get: () => plan, apiKey: async () => '' } });
  stopVoice(w.b.services);
  wireVoice(w.b.services, { log: w.b.log } as never, { fetch: refused });

  const window = new TestClient(w.b.rpc, OWNER);
  const asked: string[] = [];
  const call = async (method: string, params?: unknown): Promise<any> => {
    asked.push(method);
    if (method === 'agents.activity') return [];
    try { return await window.call(method, params); } catch (error) { throw new RpcError(error as never); } finally { if (method === 'calls.voiceOffer') await opening.until; if (method === 'calls.live') await opening.live; }
  };
  const on = (event: string, fn: (data: any) => void) => window.raw.onFrame((frame) => { const one = frame as { event?: string; data?: unknown }; if (one.event === event) fn(one.data); });
  await call('events.subscribe', { topics: ['chats', 'org', `chat:${w.chat.id}`] });

  const told: string[] = [], read: string[] = [];
  let ids = 0;
  const standIn = new VoiceSessions({
    rpc: { call, on, subscribe: async () => () => undefined } as unknown as ConversationRpc,
    publish: (_mic, error) => { if (error) told.push(error); }, speak: (_mic, text) => { read.push(text); }, silence: () => undefined, newId: () => `w${++ids}`, after: (ms, fn) => w.time.after(ms, fn),
  });
  const mic = { open: false };
  const track = { kind: 'audio', enabled: true, stop: () => { mic.open = false; }, clone: () => track };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const peer = {
    localDescription: { sdp: 'v=0\r\n' }, iceGatheringState: 'complete', connectionState: 'new', addTrack: () => ({}), getSenders: () => [],
    createDataChannel: () => ({ readyState: 'open', send: () => undefined, close: () => undefined }), createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => undefined, setRemoteDescription: async () => undefined, getStats: async () => [], close: () => undefined,
  };
  const media = {
    call, on, peer: () => peer, mic: async () => { mic.open = true; return stream; }, audio: () => ({ play: async () => undefined, pause: () => undefined }), meter: () => () => 0,
    calls: () => [], watchCalls: () => () => undefined, now: () => w.time.now, wait: async () => undefined, every: () => () => undefined,
  } as unknown as MediaLegDeps;
  const deps = {
    call, prepare: () => null, discard: () => undefined, engine: async () => ({ engine: 'codex-live' }), realtimeOn: () => false,
    live: ((chat, onEnd, output, id, there) => startLive(chat, onEnd, output, id, media, there)) as TalkDeps['live'],
    voice: (async (chat, id) => { try { await standIn.start(chat, id); return true; } catch { return false; } }) as TalkDeps['voice'],
    microphone: async () => ({ close: () => undefined }),
    miss: ((_chat, miss) => { told.push(miss.why); }) as TalkDeps['miss'], error: (error: unknown) => { told.push((error as Error).message); }, pause: async () => undefined, move: async () => false,
  } as unknown as TalkDeps;
  return {
    ...w, callId, opening, asked, told, read, mic, standIn,
    join: async () => { await joinCall(w.chat.id, callId, deps); await settle(); },
    tap: async () => { await startCall(w.chat.id, undefined, deps); await settle(); },
    says: async (body: string) => { w.a.h.chats.send({ conversationId: w.chat.id, body, authorId: 'ag_ava', authorKind: 'agent', meta: { call: { id: callId, participant: 'agent:ag_ava', name: 'Ava', spoken: true } } }); await settle(); },
    back: async () => { const got = await w.phone.asPage('calls.start', { conversationId: w.chat.id, callId }); await settle(); return got.holder as string; },
    holders: () => [w.holder(w.a, callId), w.holder(w.b, callId)],
    stop: () => { stopRealtime(); standIn.stopAll(); window.detach(); stopVoice(w.b.services); w.stop(); },
  };
}

test('the window goes on without its live voice: the phone\'s one Join brings the call back, and the window lets go', async (t) => {
  const w = await moving();
  t.after(w.stop);
  await w.join();
  assert.deepEqual(w.holders(), [ON_WINDOW, ON_WINDOW]);
  assert.equal(w.standIn.sessions().length, 1, 'the voice conversation stands in for the live voice');
  const told = w.told.length;
  assert.equal(await w.back(), ON_PHONE);
  await w.time.to(30);
  assert.deepEqual(w.holders(), [ON_PHONE, ON_PHONE]);
  assert.equal(w.standIn.sessions().length, 0, 'the window shows no call of its own any more');
  assert.equal(w.told.length, told, 'and says nothing: the call goes on on the phone');
});

test('the phone takes the call back while the window\'s live voice still opens: the window does not take it again', async (t) => {
  const w = await moving();
  t.after(w.stop);
  let answer!: () => void;
  w.opening.until = new Promise((resolve) => { answer = resolve; });
  const joining = w.join();
  await settle();
  await settle();
  assert.ok(w.asked.includes('calls.voiceOffer'), 'the window\'s voice is opening');
  assert.deepEqual(w.holders(), [ON_WINDOW, ON_WINDOW]);
  assert.equal(await w.back(), ON_PHONE);
  answer();
  await joining;
  await w.time.to(30);
  assert.deepEqual(w.holders(), [ON_PHONE, ON_PHONE]);
  assert.equal(w.standIn.sessions().length, 0);
  assert.deepEqual(w.told, [], 'no word of a voice that did not connect: nobody waits for it here');
});

test('hung up while the window asks where the call is after its live voice failed: nothing opens the microphone again', async (t) => {
  const w = await moving();
  t.after(w.stop);
  let answer!: () => void;
  w.opening.live = new Promise((resolve) => { answer = resolve; });
  const joining = w.join();
  for (let i = 0; i < 20 && !w.asked.includes('calls.live'); i++) await settle();
  assert.ok(w.asked.includes('calls.live'), 'the window asks');
  assert.equal(w.mic.open, false, 'its microphone is closed already');
  stopRealtime(w.chat.id);
  answer();
  await joining;
  await w.time.to(30);
  assert.equal(w.standIn.sessions().length, 0);
  assert.equal(w.mic.open, false);
  assert.deepEqual(w.told, []);
});

test('7.1.11: Call while another person\'s device holds the call: the window comes in beside it, and does not read out what that device says already', async (t) => {
  const w = await moving(({ a, chat }) => a.log.start(chat.id, { key: 'dev_bob', name: 'Bob', personId: 'per_bob' }));
  t.after(w.stop);
  await w.tap();
  assert.deepEqual(w.holders(), ['dev_a/device:dev_bob', 'dev_a/device:dev_bob'], 'the call stays Bob\'s');
  assert.equal(w.standIn.sessions().length, 1, 'the window is in the call');
  await w.says('Bob, the report is ready.');
  assert.deepEqual(w.read, []);
  assert.deepEqual(w.told, [], 'its live voice did not fail: the call has one already');
});
