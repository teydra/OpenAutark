// 7.1.13: the page's link to the PC goes away while this device's call starts (src/ui/chat/call/call-start.ts, realtime-call.ts,
// lost-pc.ts startThroughBreak, composer/pwa-conversation.ts). Seen on 23.12.2026: the phone app stood still for 7 s, the page gave
// its line up after 4 s + 3 s (lib/rpc.ts), and the call that was starting was gone without a word. Now the start is asked again
// once the link is back, and there is one call; a link that stays away ends the start with a sentence the toasts do show; hung up
// meanwhile, nothing starts, and a call the PC opened for it is left. The PC here answers like runtime/calls/call-log.ts start: a
// device that is in the chat's call already gets that call.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { startCall, joinCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { liveEngine, realtimeChat, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { connectionFailure, LOST_TEXT, NOT_SENT_PHONE, RpcError } from '../../../src/ui/lib/rpc-error.ts';

const CHAT = 'ch_break00001';
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

afterEach(async () => { stopRealtime(); rpc.status.value = 'connecting'; await flush(); });

/** A phone and its PC. `breaks`: the methods under whose next call the link goes away; `arrives`: the PC got that call all the same. */
function phone(breaks: string[], arrives: boolean, running?: string) {
  rpc.status.value = 'open';
  const asked: string[] = [];
  const opened: string[] = []; // the calls the PC opened
  const left: string[] = [];
  const voices: string[] = [];
  let mics = 0;
  let inCall: string | undefined; // this device's call on the PC
  const pc = (method: string, params: { callId?: string } = {}): unknown => {
    if (method === 'calls.engines') return { engines: [{ id: 'codex-live', available: true }], expected: 'codex-live' };
    if (method === 'calls.start') {
      if (!inCall) { inCall = params.callId ?? running; if (!inCall) opened.push(inCall = `call_${opened.length + 1}`); }
      return { callId: inCall, holder: 'device:dev_phone', voice: { engine: 'codex-live', transport: 'webrtc' } };
    }
    if (method === 'calls.live') return { calls: inCall ? [{ callId: inCall, conversationId: CHAT, state: 'running', holder: 'device:dev_phone' }] : [] };
    if (method === 'calls.end') { left.push(params.callId!); inCall = undefined; return { ok: true }; }
    return { sdp: 'v=0', line: '' };
  };
  const call = (async (method: string, params?: { callId?: string }) => {
    asked.push(method);
    if (rpc.status.peek() !== 'open') throw new RpcError({ code: 'unavailable', message: NOT_SENT_PHONE });
    const at = breaks.indexOf(method);
    if (at < 0) return pc(method, params);
    breaks.splice(at, 1);
    if (arrives) pc(method, params);
    rpc.status.value = 'closed';
    throw new RpcError({ code: 'unavailable', message: LOST_TEXT });
  }) as unknown as TalkDeps['call'];
  const track = { kind: 'audio', enabled: true, stop: () => undefined };
  const peer = {
    localDescription: null as { sdp: string } | null, iceGatheringState: 'complete', connectionState: 'new',
    addTrack: () => ({ track, replaceTrack: async () => undefined }), getSenders: () => [],
    createDataChannel: () => ({ readyState: 'open', send: () => undefined, close: () => undefined }),
    createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
    async setLocalDescription() { this.localDescription = { sdp: 'v=0' }; },
    setRemoteDescription: async () => undefined, getStats: async () => [], close: () => undefined,
  };
  const media = {
    call, on: () => () => undefined, peer: () => peer as unknown as LegPeer,
    mic: async () => { mics++; return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream; },
    audio: () => ({ srcObject: null, volume: 1, muted: false, autoplay: false, play: async () => undefined, pause: () => undefined }) as unknown as LegAudio,
    meter: () => () => 0, calls: () => [], watchCalls: () => () => undefined, now: () => 1, every: () => () => undefined, wait: async () => undefined,
  } as unknown as MediaLegDeps;
  const deps: TalkDeps = {
    call,
    prepare: () => null,
    discard: () => undefined,
    // the real question; this process has no WebRTC of its own, so what the page can carry is said here
    engine: async (chat) => { const live = await liveEngine(chat, call); return live && { engine: 'codex-live' }; },
    live: (chat, onEnd, output, callId, there) => startLive(chat, onEnd, output, callId, media, there),
    realtime: async () => { throw new Error('no realtime model'); },
    realtimeOn: () => false,
    voice: async (_chat, callId) => { voices.push(callId ?? ''); return true; },
    miss: () => undefined,
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
  };
  return { deps, asked, opened, left, voices, mics: () => mics, times: (method: string) => asked.filter((one) => one === method).length };
}

const settled = (work: Promise<void>) => { const state = { done: false, error: undefined as unknown }; void work.then(() => { state.done = true; }, (error) => { state.done = true; state.error = error; }); return state; };

for (const method of ['calls.engines', 'calls.start']) {
  for (const arrives of [true, false]) {
    test(`the link goes away under ${method}, which ${arrives ? 'reached' : 'did not reach'} the PC: the call starts once the link is back, one call with its live voice`, async () => {
      const p = phone([method], arrives);
      const start = settled(startCall(CHAT, undefined, p.deps));
      await flush();
      assert.equal(start.done, false, 'the start waits for the link');
      assert.equal(p.mics(), 0);
      rpc.status.value = 'open';
      await flush();
      assert.equal(start.error, undefined);
      assert.deepEqual(p.opened, ['call_1'], 'exactly one call');
      assert.equal(realtimeChat.peek(), CHAT, 'the live voice talks');
      assert.deepEqual([p.voices, p.left, p.mics()], [[], [], 1], 'no other voice took over');
    });
  }
}

test('the link goes away under a join: it goes on once the link is back', async () => {
  const p = phone(['calls.start'], true, 'call_run');
  const joining = settled(joinCall(CHAT, 'call_run', p.deps));
  await flush();
  assert.equal(joining.done, false);
  rpc.status.value = 'open';
  await flush();
  assert.equal(joining.error, undefined);
  assert.equal(realtimeChat.peek(), CHAT);
  assert.deepEqual([p.opened, p.left], [[], []]);
});

for (const [name, start] of [
  ['a call', (deps: TalkDeps) => startCall(CHAT, undefined, deps)],
  ['a join', (deps: TalkDeps) => joinCall(CHAT, 'call_run', deps)],
] as const) {
  test(`the link stays away under ${name}: after the grace the person reads that it did not start, and the PC's call is left`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const p = phone(['calls.start'], true, name === 'a join' ? 'call_run' : undefined);
    const work = settled(start(p.deps));
    await flush();
    t.mock.timers.tick(DROP_GRACE_MS - 1);
    await flush();
    assert.equal(work.done, false);
    t.mock.timers.tick(1);
    await flush();
    assert.match(String((work.error as Error)?.message), /the call did not start here/);
    assert.equal(connectionFailure(work.error), null, 'the toasts show it (lib/toasts.ts toastError)');
    assert.deepEqual([p.voices, p.mics()], [[], 0], 'no other voice opens the microphone');
    rpc.status.value = 'open';
    await flush();
    assert.deepEqual(p.left, [name === 'a join' ? 'call_run' : 'call_1']);
    assert.equal(p.times('calls.start'), 1, 'nothing starts late');
  });
}

test('hung up while the link is away: nothing starts when it is back, and the call the PC opened is left', async () => {
  const p = phone(['calls.start'], true);
  const start = settled(startCall(CHAT, undefined, p.deps));
  await flush();
  stopRealtime(CHAT);
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([start.done, start.error], [true, undefined], 'the person ended it: no error');
  assert.equal(p.times('calls.start'), 1);
  assert.deepEqual([p.left, p.voices, p.mics()], [['call_1'], [], 0]);
});

test('called again while the first start still waits for the link: one call, and the first start takes nothing from it', async () => {
  const p = phone(['calls.start'], true);
  const first = settled(startCall(CHAT, undefined, p.deps));
  await flush();
  const second = settled(startCall(CHAT, undefined, p.deps));
  await flush();
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([first.error, second.error], [undefined, undefined]);
  assert.deepEqual([p.opened, p.left, p.mics()], [['call_1'], [], 1]);
  assert.equal(realtimeChat.peek(), CHAT);
});
