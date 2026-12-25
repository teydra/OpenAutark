// 7.1.13: the page's link to the PC goes away while this device's call starts (src/ui/chat/call/call-start.ts, realtime-call.ts,
// lost-pc.ts startThroughBreak, composer/pwa-conversation.ts). Seen on 23.12.2026: the phone app stood still for 7 s, the page gave
// its line up after 4 s + 3 s (lib/rpc.ts), and the call that was starting was gone without a word. Now the start is asked again
// once the link is back, and there is one call; a link that stays away ends the start with a sentence the toasts do show; hung up
// meanwhile, nothing starts, and a call the PC opened for it is left. The PC here answers like runtime/calls/call-log.ts start: a
// device that is in the chat's call already gets that call. The phone's app hears of the call from its tap on (boot/voice-live.ts),
// so a hang-up on its bubble ends a start that still waits.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { reportToApp, voiceSignals } from '../../../src/ui/boot/voice-live.ts';
import { startCall, startOpened, joinCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { throughBreak } from '../../../src/ui/chat/call/lost-pc.ts';
import { LATE_ROW_MS, leaveLost, liveEngine, realtimeChat, realtimePhase, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { START_ASK_MS, startingChat } from '../../../src/ui/chat/call/start-turn.ts';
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
  const dropped: string[] = []; // of those, the ones nobody hung up: another person in the call talks on
  const voices: string[] = [];
  let mics = 0;
  let deaf = false; // this device cannot hear the person: no microphone opens, for no voice
  let inCall: string | undefined; // this device's call on the PC
  const pc = (method: string, params: { callId?: string; dropped?: true } = {}): unknown => {
    if (method === 'calls.engines') return { engines: [{ id: 'codex-live', available: true }], expected: 'codex-live' };
    if (method === 'calls.start') {
      if (!inCall) { inCall = params.callId ?? running; if (!inCall) opened.push(inCall = `call_${opened.length + 1}`); }
      return { callId: inCall, holder: 'device:dev_phone', voice: { engine: 'codex-live', transport: 'webrtc' } };
    }
    if (method === 'calls.live') return { calls: inCall ? [{ callId: inCall, conversationId: CHAT, state: 'running', holder: 'device:dev_phone' }] : [] };
    if (method === 'calls.end') { left.push(params.callId!); if (params.dropped) dropped.push(params.callId!); inCall = undefined; return { ok: true }; }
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
    mic: async () => { mics++; if (deaf) throw new Error('No microphone here.'); return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream; },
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
    voice: async (_chat, callId) => { if (deaf) return false; voices.push(callId ?? ''); return true; },
    microphone: async () => { if (deaf) throw new Error('No microphone here.'); return { close: () => undefined }; },
    miss: () => undefined,
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
  };
  return { deps, asked, opened, left, dropped, voices, mics: () => mics, deafen: () => { deaf = true; }, times: (method: string) => asked.filter((one) => one === method).length };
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

for (const [name, start, longest] of [
  ['a call', (deps: TalkDeps) => startCall(CHAT, undefined, deps), START_ASK_MS],
  ['a join', (deps: TalkDeps) => joinCall(CHAT, 'call_run', deps), DROP_GRACE_MS],
] as const) {
  test(`the link stays away under ${name}: after ${longest / 1000} s the person reads that it did not start, and the PC's call is left`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const p = phone(['calls.start'], true, name === 'a join' ? 'call_run' : undefined);
    const work = settled(start(p.deps));
    await flush();
    t.mock.timers.tick(longest - 1);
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
    assert.deepEqual(p.dropped, p.left, 'nobody hung up');
    assert.equal(p.times('calls.start'), 1, 'nothing starts late');
  });
}

test('the breaks of one start share its time: two of them never add up to a microphone that opens long after the tap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const p = phone(['calls.engines', 'calls.start'], true);
  const work = settled(startCall(CHAT, undefined, p.deps));
  await flush();
  t.mock.timers.tick(10_000);
  rpc.status.value = 'open';
  await flush();
  assert.equal(p.times('calls.engines'), 2, 'the first break is over');
  assert.equal(rpc.status.peek(), 'closed', 'and the next one is there');
  t.mock.timers.tick(START_ASK_MS - 10_001);
  await flush();
  assert.equal(work.done, false);
  t.mock.timers.tick(1);
  await flush();
  assert.match(String((work.error as Error)?.message), /the call did not start here/);
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([p.left, p.voices, p.mics(), p.times('calls.start')], [['call_1'], [], 0, 1]);
});

test('with no time left nothing is sent again, although the link is back', async () => {
  rpc.status.value = 'open';
  let sent = 0;
  const send = async () => { sent++; throw new RpcError({ code: 'unavailable', message: LOST_TEXT }); };
  await assert.rejects(throughBreak(send, () => false, () => 0));
  assert.equal(sent, 1);
});

for (const [name, start] of [
  ['a ring answered on the PC that rang', (deps: TalkDeps) => startCall(CHAT, 'call_run', deps, true)],
  ['a join', (deps: TalkDeps) => joinCall(CHAT, 'call_run', deps)],
] as const) {
  test(`${name}: the PC took the first ask, the next one never went out, then the person hung up: the call is left all the same`, async () => {
    const p = phone(['calls.start'], true, 'call_run');
    let pauses = 0;
    const work = settled(start({ ...p.deps, pause: async () => { if (++pauses === 2) stopRealtime(CHAT); } }));
    await flush();
    if (!work.done) { // the join waits for the link: it is back for a moment only
      rpc.status.value = 'open';
      rpc.status.value = 'closed';
      await flush();
      stopRealtime(CHAT);
    }
    assert.ok(p.times('calls.start') >= 2, 'it was asked again');
    rpc.status.value = 'open';
    await flush();
    assert.deepEqual([work.done, work.error], [true, undefined]);
    assert.deepEqual([p.left, p.voices, p.mics()], [['call_run'], [], 0]);
    assert.deepEqual(p.dropped, [], '7.1.19: a hang-up, so a call of two ends for the other person too');
  });
}

test('a join beside another person whose voice does not start, while the link goes away under its leave: the PC hears of it once the link is back', async () => {
  const p = phone(['calls.end'], false, 'call_run');
  const call = (async (method: string, params?: object) => {
    const answer = await (p.deps.call as (method: string, params?: object) => Promise<object>)(method, params);
    return method === 'calls.start' ? { ...answer, joined: true } : answer;
  }) as unknown as TalkDeps['call'];
  const joining = settled(joinCall(CHAT, 'call_run', { ...p.deps, call, voice: async () => false }));
  await flush();
  assert.deepEqual([joining.done, joining.error, p.times('calls.end'), p.left], [true, undefined, 1, []], 'the leave did not reach the PC');
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([p.times('calls.end'), p.left], [2, ['call_run']]);
});
test('given up without a call id while a second call of the chat runs: this device leaves its own, the PC refuses the other', async () => {
  rpc.status.value = 'open';
  const ended: string[] = [];
  const call = (async (method: string, params?: { callId?: string }) => {
    if (method === 'calls.live') return { calls: ['call_other', 'call_mine'].map((callId) => ({ callId, conversationId: CHAT, state: 'running' })).concat({ callId: 'call_elsewhere', conversationId: 'ch_else', state: 'running' }) };
    if (params?.callId !== 'call_mine') throw new RpcError({ code: 'forbidden', message: 'This device is not in the call.' });
    ended.push(params.callId);
    return { ok: true };
  }) as unknown as TalkDeps['call'];
  await leaveLost(call, CHAT);
  await flush();
  assert.deepEqual(ended, ['call_mine']);
});

/** What the phone's app hears of the page's voice, wired like boot/desktop.ts. */
function app() {
  const voice = voiceSignals({ dictation: signal(false), chats: signal([]), realtime: realtimeChat, phase: realtimePhase, starting: startingChat, title: () => 'Call' });
  const heard: Array<{ on: boolean; connected?: true; starting?: true }> = [];
  const stop = reportToApp(voice.kind, { send: ({ on, connected, starting }) => { heard.push({ on, ...(connected ? { connected } : {}), ...(starting ? { starting } : {}) }); return true; }, onPort: () => () => undefined }, voice.connected, voice.held, voice.starting);
  return { heard, stop, live: voice.live };
}

test('the phone app hears of the call from its tap on, and hung up there while the link is away nothing starts any more', async () => {
  const p = phone(['calls.start'], true);
  const phoneApp = app();
  const work = settled(startCall(CHAT, undefined, p.deps));
  await flush();
  assert.deepEqual(phoneApp.heard, [{ on: true, starting: true }], 'a call on its way, not connected: its End goes to the page');
  assert.equal(phoneApp.live.peek(), false, 'no voice yet for the desktop window');
  stopRealtime(); // what the app's voice.stop does here (boot/desktop.ts stopAllVoice)
  assert.deepEqual(phoneApp.heard, [{ on: true, starting: true }, { on: false }]);
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([work.done, p.voices, p.mics(), p.left, p.dropped], [true, [], 0, ['call_1'], []]);
  assert.equal(phoneApp.heard.length, 2, 'and the app hears of no call after it');
  phoneApp.stop();
});

test('the phone app hears one call from the tap to the voice, never off between them; a start that failed is off again', async (t) => {
  const p = phone(['calls.start'], true);
  const phoneApp = app();
  void settled(startCall(CHAT, undefined, p.deps));
  await flush();
  rpc.status.value = 'open';
  await flush();
  assert.equal(realtimeChat.peek(), CHAT);
  assert.ok(phoneApp.heard.length >= 2 && phoneApp.heard.every((one) => one.on), JSON.stringify(phoneApp.heard));
  assert.deepEqual(phoneApp.heard.map((one) => !!one.starting), phoneApp.heard.map((_, i) => i === 0), 'starting until the voice is there, and never again after it');
  stopRealtime();
  assert.deepEqual(phoneApp.heard.at(-1), { on: false });
  await flush();
  phoneApp.heard.length = 0;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const lost = phone(['calls.start'], false);
  const work = settled(startCall(CHAT, undefined, lost.deps));
  await flush();
  t.mock.timers.tick(START_ASK_MS);
  await flush();
  assert.equal(work.done, true);
  assert.deepEqual(phoneApp.heard, [{ on: true, starting: true }, { on: false }]);
  phoneApp.stop();
});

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
  assert.deepEqual(p.dropped, [], '7.1.19: a hang-up, not a start that failed');
});

test('7.1.19: the link is back on another PC that does not know the call yet: this device leaves it all the same', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const p = phone(['calls.start'], true);
  let lists = 0;
  const call = (async (method: string, params?: object) => {
    const answer = await (p.deps.call as (method: string, params?: object) => Promise<object>)(method, params);
    return method === 'calls.live' && ++lists === 1 ? { calls: [] } : answer;
  }) as unknown as TalkDeps['call'];
  const start = settled(startCall(CHAT, undefined, { ...p.deps, call }));
  await flush();
  stopRealtime(CHAT);
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([start.done, lists, p.left], [true, 1, []], 'its list is still without the call');
  t.mock.timers.tick(LATE_ROW_MS);
  await flush();
  assert.deepEqual([lists, p.left, p.dropped], [2, ['call_1'], []]);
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

test('7.1.19: a call opened by this device in which none of its voices starts is left again, as one nobody hung up', async () => {
  const called = phone([], true);
  called.deafen();
  await startCall(CHAT, undefined, called.deps);
  assert.deepEqual([called.opened, called.left, called.dropped], [['call_1'], ['call_1'], ['call_1']], 'Call');
  const picked = phone([], true, 'call_picked');
  picked.deafen();
  await startOpened(CHAT, 'call_picked', picked.deps);
  assert.deepEqual([picked.left, picked.dropped], [['call_picked'], ['call_picked']], 'the call sheet, which opens the call first');
});

test('7.1.19: a ring is not taken by a device that cannot hear the person: it says why, and rings on at the others', async () => {
  const p = phone([], true, 'call_ring');
  p.deafen();
  await assert.rejects(startCall(CHAT, 'call_ring', p.deps), /No microphone here/);
  assert.deepEqual(p.asked.filter((method) => ['calls.start', 'calls.realtimeOpen', 'calls.decline', 'calls.end'].includes(method)), []);
});

for (const [name, second, dropped] of [
  ['another Join that finds no microphone takes its place', (p: ReturnType<typeof phone>) => { p.deafen(); return assert.rejects(joinCall(CHAT, 'call_run', p.deps), /No microphone here/); }, ['call_run']],
  ['the person hangs up', async () => { stopRealtime(CHAT); }, []],
] as const) {
  test(`7.1.19: the link breaks under a Join the PC took, then ${name}: the call is left, ${dropped.length ? 'nobody hung up' : 'as a hang-up'}`, async () => {
    const p = phone(['calls.start'], true, 'call_run');
    const first = settled(joinCall(CHAT, 'call_run', p.deps));
    await flush();
    await second(p);
    rpc.status.value = 'open';
    await flush();
    assert.deepEqual([first.done, first.error], [true, undefined]);
    assert.deepEqual([p.left, p.dropped], [['call_run'], dropped]);
  });
}
