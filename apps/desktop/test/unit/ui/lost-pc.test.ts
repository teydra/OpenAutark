// 7.1.6: the PC that runs a call is gone (src/ui/chat/call/lost-pc.ts) – a live voice, which needs no PC to go on, ends by
// itself after DROP_GRACE_MS with its microphone, says why and starts no other voice; a short break of the link changes
// nothing; a hang-up the connection lost reaches the PC once when the link is back, and no other error is said again. The
// phone app knows before the page that the link is gone (relay/PageLink.java): its own words for it count like the page's.
// Owns: these assertions only. Never: a real microphone, peer connection or runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { CALL_LOST } from '../../../src/shared/voice/conversation-parts.ts';
import { heldElsewhere, leaveCall, notStarted, START_LOST, throughBreak, watchLostPc, whyGone } from '../../../src/ui/chat/call/lost-pc.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { realtimeChat, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { LOST_TEXT, NOT_SENT_PHONE } from '../../../src/ui/lib/rpc-error.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

const CHAT = 'ch_lostpc0001';
const CALL = 'call_lost_1';
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

afterEach(() => { stopRealtime(); rpc.status.value = 'connecting'; });

/** A device whose link to its PC is `rpc.status`: a call made without it is lost, as rpc.ts rejects it. `mic`: what opening it waits for. */
function device(mic: Promise<void> = Promise.resolve()) {
  const track = { kind: 'audio', enabled: true, stopped: false, stop() { this.stopped = true; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  const peer = {
    localDescription: null as { sdp: string } | null, iceGatheringState: 'complete', connectionState: 'new', closed: false,
    onicegatheringstatechange: null, onconnectionstatechange: null as (() => void) | null, ontrack: null,
    addTrack: () => ({ track, replaceTrack: async () => undefined }), getSenders: () => [],
    createDataChannel: () => ({ readyState: 'open', send: () => undefined, close: () => undefined }),
    createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
    async setLocalDescription() { this.localDescription = { sdp: 'v=0' }; },
    setRemoteDescription: async () => undefined, getStats: async () => [],
    close() { this.closed = true; },
  };
  const audio = { srcObject: null, volume: 1, muted: false, autoplay: false, play: async () => undefined, pause: () => undefined };
  const asked: string[] = [];
  const arrived: string[] = [];
  /** What the PC of the page tells: its list of running calls, and how the call's row stands. */
  const pc = { list: [] as unknown[], row: 'running', now: 1, changed: () => undefined as void, ticks: [] as Array<() => void> };
  const lists = (on: boolean) => { pc.list = on ? [{ callId: CALL, state: 'running', holder: 'device:dev_phone' }] : []; pc.changed(); };
  const later = (ms: number) => { pc.now += ms; for (const fn of pc.ticks) fn(); };
  const deps = {
    call: async (method: string, params: { callId?: string; dropped?: true }) => {
      asked.push(method);
      if (rpc.status.peek() !== 'open') throw new Error(NOT_SENT_PHONE);
      arrived.push(method === 'calls.end' ? `${method} ${params.callId}${params.dropped ? ' dropped' : ''}` : method); // dropped: nobody hung up
      if (method === 'calls.start') return { callId: CALL, holder: 'device:dev_phone', voice: { engine: 'codex-live', transport: 'webrtc' } };
      if (method === 'calls.recent' && pc.row === 'refused') throw new Error('Unknown method'); // a PC on an older Autark
      if (method === 'calls.recent') return { calls: [{ callId: 'call_other', state: 'running' }, pc.row === 'lost' ? { callId: CALL, state: 'ended', lost: true } : { callId: CALL, state: pc.row }] };
      return { sdp: 'v=0' };
    },
    on: () => () => undefined,
    peer: () => peer as unknown as LegPeer,
    mic: async () => { await mic; return stream; },
    audio: () => audio as unknown as LegAudio,
    meter: () => () => 0,
    calls: () => pc.list,
    watchCalls: (fn: () => void) => { pc.changed = fn; return () => undefined; },
    now: () => pc.now,
    every: (_ms: number, fn: () => void) => { pc.ticks.push(fn); return () => undefined; },
    wait: async () => undefined,
  } as unknown as MediaLegDeps;
  const ended: Array<string | undefined> = [];
  const hangUps = () => arrived.filter((one) => one.startsWith('calls.end'));
  return { track, peer, audio, asked, hangUps, pc, lists, later, deps, ended, start: () => startLive(CHAT, (reason) => { ended.push(reason); }, null, undefined, deps) };
}

test('a live voice whose PC is gone: it ends by itself after the grace, the microphone is closed, the person hears why; a PC that comes back is told once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const d = device();
  await d.start();
  rpc.status.value = 'closed';
  t.mock.timers.tick(DROP_GRACE_MS - 1);
  assert.equal(realtimeChat.peek(), CHAT, 'as long as the PC keeps this device in the call, it stays');
  assert.equal(d.track.enabled, true);
  t.mock.timers.tick(1);
  assert.equal(d.track.enabled, false, 'the microphone is off at once');
  assert.equal(d.audio.muted, true, 'and so is the voice');
  assert.equal(realtimeChat.peek(), null);
  assert.deepEqual(d.ended, [CALL_LOST]);
  await flush();
  assert.equal(d.track.stopped, true, 'the microphone is closed');
  assert.equal(d.peer.closed, true, 'the voice is gone');
  assert.deepEqual(d.hangUps(), [], 'no PC, nobody to tell');
  rpc.status.value = 'connecting';
  rpc.status.value = 'open';
  assert.deepEqual(d.hangUps(), [`calls.end ${CALL} dropped`], 'told in the moment the link is up, before anything else goes out');
  await flush();
  rpc.status.value = 'closed';
  rpc.status.value = 'open';
  t.mock.timers.tick(DROP_GRACE_MS);
  await flush();
  assert.deepEqual([d.hangUps().length, d.ended.length], [1, 1], 'once');
});

test('a link that is back in time leaves the call alone, and each break counts from its own start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const d = device();
  await d.start();
  for (let i = 0; i < 3; i++) {
    rpc.status.value = 'closed';
    t.mock.timers.tick(DROP_GRACE_MS / 2);
    rpc.status.value = 'connecting'; // a new try is no link yet
    t.mock.timers.tick(DROP_GRACE_MS / 2 - 1);
    rpc.status.value = 'open';
    t.mock.timers.tick(DROP_GRACE_MS);
  }
  assert.deepEqual([realtimeChat.peek(), d.track.enabled, d.ended, d.hangUps()], [CHAT, true, [], []]);
});

test('the person hangs up while the link is down: no end is reported later, the PC hears it when the link is back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const d = device();
  await d.start();
  rpc.status.value = 'closed';
  stopRealtime();
  await flush();
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.deepEqual(d.ended, []);
  rpc.status.value = 'open';
  assert.deepEqual(d.hangUps(), [`calls.end ${CALL}`]);
});

test('the PC goes while the microphone is still being allowed: the call ends, and the start opens no other voice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  let allow = () => undefined as void;
  const d = device(new Promise<void>((resolve) => { allow = resolve; }));
  const started = d.start();
  await flush();
  rpc.status.value = 'closed';
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.deepEqual(d.ended, [CALL_LOST]);
  allow();
  await started; // a LiveFailed here would start the voice conversation, with the microphone
  assert.equal(d.track.stopped, true);
  assert.equal(d.asked.includes('calls.voiceOffer'), false);
});

test('the page is on another PC, which finds the first one gone and takes the call out of its list: the live voice ends, says why and leaves the call; a call its own PC ended because this device stayed away says so too (2.1.217); one that was hung up, or that the PC cannot tell about, goes quietly', async () => {
  rpc.status.value = 'open';
  for (const [row, reason, left] of [['running', CALL_LOST, [`calls.end ${CALL} dropped`]], ['lost', CALL_LOST, []], ['ended', undefined, []], ['refused', undefined, []]] as const) {
    const d = device();
    await d.start();
    d.lists(true);
    d.pc.row = row;
    d.lists(false);
    assert.equal(d.track.enabled, true, 'a list may lose a call for a moment');
    d.later(3_000);
    await flush();
    assert.deepEqual([d.track.stopped, d.peer.closed, realtimeChat.peek()], [true, true, null]);
    assert.deepEqual([d.ended, d.hangUps()], [[reason], left]);
  }
});

test('the call left the list and the link breaks before the PC can say why: the live voice still says so, and leaves the call once the link is back', async () => {
  rpc.status.value = 'open';
  const d = device();
  await d.start();
  d.lists(true);
  d.lists(false);
  rpc.status.value = 'closed';
  d.later(3_000);
  await flush();
  assert.deepEqual([d.track.stopped, d.ended, d.hangUps()], [true, [CALL_LOST], []]);
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([d.ended, d.hangUps()], [[CALL_LOST], [`calls.end ${CALL} dropped`]]);
});

test('the watch counts only a link that was up, and its end stops it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let gone = 0;
  const off = watchLostPc(() => { gone += 1; });
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(gone, 0, 'the app is only starting');
  rpc.status.value = 'open';
  rpc.status.value = 'closed';
  off();
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(gone, 0);
});

test('a hang-up is said again only when the connection lost it', async () => {
  let said = 0;
  const failing = (text: string) => (async () => { said += 1; throw new Error(text); }) as unknown as typeof rpc.call;
  rpc.status.value = 'closed';
  await assert.rejects(leaveCall(failing('This call belongs to another device.'), CALL));
  rpc.status.value = 'open';
  await flush();
  assert.equal(said, 1, 'the PC answered');
  rpc.status.value = 'closed';
  await assert.rejects(leaveCall(failing(LOST_TEXT), CALL));
  rpc.status.value = 'open';
  await flush();
  assert.equal(said, 3, 'and never a third time');
});

test('7.1.9: a hang-up said again after the person joined again means the stay that is over, not the new one', async () => {
  const said: Array<string | undefined> = [];
  let lost = true;
  const page = staying((async (method: string, params: { stay?: string }) => {
    if (method === 'calls.start') return { callId: 'call_back' };
    said.push(params.stay);
    if (lost) throw new Error(LOST_TEXT);
    return { ok: true };
  }) as unknown as typeof rpc.call);
  rpc.status.value = 'open';
  await page('calls.start', { conversationId: 'ch_1' });
  rpc.status.value = 'closed';
  await assert.rejects(leaveCall(page, 'call_back'));
  lost = false;
  await page('calls.start', { conversationId: 'ch_1', callId: 'call_back' });
  rpc.status.value = 'open';
  await flush();
  await leaveCall(page, 'call_back');
  assert.equal(said.length, 3);
  assert.ok(said[0]);
  assert.equal(said[1], said[0], 'the repeat');
  assert.notEqual(said[2], said[0], 'the second stay');
});

test('7.1.13: a leave nobody hung up for says so, also when it is said again; a PC that does not know a word is asked without that word only', async () => {
  const leave = async (unknown: string[], linked = true) => {
    const said: string[][] = [];
    const page = staying((async (method: string, params: object) => {
      if (method === 'calls.start') return { callId: 'call_drop' };
      if (rpc.status.peek() !== 'open') throw new Error(LOST_TEXT);
      said.push(Object.keys(params).sort());
      const word = unknown.find((one) => one in params);
      if (word) throw new RpcError({ code: 'bad_request', message: `Invalid parameter "params.${word}": unknown property.`, details: { param: `params.${word}` } });
      return { ok: true };
    }) as unknown as typeof rpc.call);
    rpc.status.value = 'open';
    await page('calls.start', { conversationId: 'ch_1' });
    if (!linked) rpc.status.value = 'closed';
    const left = leaveCall(page, 'call_drop', true);
    if (linked) await left; else { await assert.rejects(left); rpc.status.value = 'open'; await flush(); }
    return said;
  };
  const whole = ['callId', 'dropped', 'stay'];
  assert.deepEqual(await leave([]), [whole]);
  assert.deepEqual(await leave([], false), [whole], 'the connection lost it: said again as it was');
  assert.deepEqual(await leave(['dropped']), [whole, ['callId', 'stay']]);
  assert.deepEqual(await leave(['stay']), [whole, ['callId', 'dropped']]);
  assert.deepEqual(await leave(['stay', 'dropped']), [whole, ['callId', 'dropped'], ['callId']], 'an older PC: a plain leave, as before');
});

/** The phone app's answer to a page's call while it has no channel to a PC (relay/PageLink.java UNLINKED). */
const unlinked = () => new RpcError({ code: 'unavailable', message: 'Autark is not reachable right now.' });

/** A call that the phone app refuses until `up`, as it does between the end of one PC's channel and the next PC's. */
function phoneApp() {
  const app = { up: false, asked: 0, arrived: 0 };
  const call = (async () => { app.asked += 1; if (!app.up) throw unlinked(); app.arrived += 1; return { ok: true }; }) as unknown as typeof rpc.call;
  return { app, call };
}

test('the phone app has no channel, the page does not know it yet: a hang-up is said again when the page\'s link is back, not at once', async () => {
  rpc.status.value = 'open';
  const { app, call } = phoneApp();
  await assert.rejects(leaveCall(call, CALL));
  await flush();
  assert.equal(app.asked, 1, 'at once it would only be refused again');
  rpc.status.value = 'closed';
  rpc.status.value = 'connecting';
  await flush();
  assert.equal(app.asked, 1);
  app.up = true;
  rpc.status.value = 'open';
  await flush();
  assert.deepEqual([app.asked, app.arrived], [2, 1], 'the call hears the hang-up');
  rpc.status.value = 'closed';
  rpc.status.value = 'open';
  await flush();
  assert.equal(app.asked, 2, 'once');
});

test('the phone app has no channel, the page does not know it yet: a line of the call goes out when the link is back', async () => {
  rpc.status.value = 'open';
  const { app, call } = phoneApp();
  const line = throughBreak(() => call('voice.transcribe', { fileId: 'f1' }), () => false);
  await flush();
  assert.equal(app.asked, 1, 'its repeats are not used up in the moment the link is away');
  rpc.status.value = 'closed';
  app.up = true;
  rpc.status.value = 'open';
  await line;
  assert.equal(app.asked, 2);
});

test('the page never hears that its link was away: the hang-up is said again after the grace all the same, once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const { app, call } = phoneApp();
  await assert.rejects(leaveCall(call, CALL));
  app.up = true;
  t.mock.timers.tick(DROP_GRACE_MS - 1);
  assert.equal(app.asked, 1);
  t.mock.timers.tick(1);
  assert.equal(app.arrived, 1);
  rpc.status.value = 'closed';
  rpc.status.value = 'open';
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(app.asked, 2, 'once');
});

test('the call left the list and the phone app has no channel to ask why: the call ends with its reason and is left', async () => {
  rpc.status.value = 'open';
  const { app, call } = phoneApp();
  assert.equal(await whyGone(call, CALL), CALL_LOST);
  app.up = true;
  rpc.status.value = 'closed';
  rpc.status.value = 'open';
  await flush();
  assert.equal(app.arrived, 1, 'the PC that still holds this device in the call hears it');
});

test('8.1.22: a voice that did not connect gives its call up only when the PC names another device as the holder', async () => {
  const ME = 'dev_b/device:dev_phone';
  const says = (answer: () => unknown) => (async () => answer()) as unknown as typeof rpc.call;
  const held = (holder: string, more: object = {}) => says(() => ({ calls: [{ callId: 'call_other', state: 'running', holder: 'dev_b/device:pc' }, { callId: CALL, state: 'running', holder, ...more }] }));
  assert.equal(await heldElsewhere(held('dev_a/device:pc'), CALL, ME), true);
  assert.equal(await heldElsewhere(held(ME), CALL, ME), false, 'it holds the call itself');
  assert.equal(await heldElsewhere(held('dev_a/device:dev_phone'), CALL, ME), false, 'the same phone, by another PC of the company');
  assert.equal(await heldElsewhere(held('dev_a/device:pc', { state: 'ringing' }), CALL, ME), false);
  assert.equal(await heldElsewhere(says(() => ({ calls: [] })), CALL, ME), false, 'not listed');
  assert.equal(await heldElsewhere(says(() => ({ sdp: 'v=0' })), CALL, ME), false, 'an answer it cannot read');
  assert.equal(await heldElsewhere(says(() => { throw new Error(NOT_SENT_PHONE); }), CALL, ME), false, 'no answer');
});

test('7.1.19: the live voice of a call ended and its voice conversation finds no link: the person reads that the call ended, not that it did not start', () => {
  const said = (error: Error, goesOn: boolean) => { const { error: why, title, stays } = notStarted(error, goesOn); return [title, (why as Error).message, stays]; };
  assert.deepEqual(said(new Error(START_LOST), true), ['Call ended', CALL_LOST, true]);
  assert.deepEqual(said(new Error(START_LOST), false), ['Conversation could not start', START_LOST, false]);
  assert.deepEqual(said(new Error('No microphone here.'), true), ['Call ended', 'No microphone here.', true]); // 7.1.30: that call is over here, whatever the reason
  assert.deepEqual(said(new Error('No microphone here.'), false), ['Conversation could not start', 'No microphone here.', false]);
});
