// 2.1.197: what a hung-up call leaves on the device (ui/chat/call/quiet-line.ts in media-leg.ts). For the person it is over at once –
// the microphone is let go and nothing plays –, while the voice keeps a silent connection until the runtime says that its last
// turn is over, or a fixed time has passed.
// Owns: these checks. Never: a real microphone, peer connection or loudspeaker.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAST_TURN, LAST_WORDS_MS } from '../../../src/shared/model/call-voice-keys.ts';
import { callMicrophone } from '../../../src/ui/chat/call/call-sound.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import { MediaLeg, type MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { lastTurnMs, silentTrack } from '../../../src/ui/chat/call/quiet-line.ts';

const CALL = 'call_quiet_1';
const TURN_MS = 10_500;

class FakeTrack { kind = 'audio'; enabled = true; stopped = false; stop() { this.stopped = true; } }
const streamOf = (track: FakeTrack) => ({ getAudioTracks: () => [track], getTracks: () => [track] }) as unknown as MediaStream;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** A leg that is connected and plays, on a clock the test turns. `silent: false`: this browser cannot make a silent track. `late`: the next microphone opens only once this resolves. `hold`: the call is still connecting, at this step, until go(). */
async function leg(options: { silent?: boolean; swap?: () => Promise<void>; late?: Promise<void>; hold?: 'microphone' | 'offer' | 'answer' | 'connection' } = {}) {
  let now = 0;
  const waits: Array<{ at: number; run: () => void }> = [];
  const listeners = new Set<(data: { callId: string; event: unknown }) => void>();
  const mic = new FakeTrack();
  const next = new FakeTrack();
  const quiet = new FakeTrack();
  let opened = 0;
  let offers = 0;
  let quietEnded = false;
  let go = () => {};
  const held = async (step: string) => { if (step === options.hold) await new Promise<void>((resolve) => { go = resolve; }); };
  const sent: unknown[] = []; // the track on the line, newest last
  const sender = { get track() { return sent.at(-1); }, replaceTrack: async (track: unknown) => { await options.swap?.(); sent.push(track); } };
  const peer = {
    localDescription: null, iceGatheringState: 'complete', connectionState: 'new', onicegatheringstatechange: null, onconnectionstatechange: null as (() => void) | null, ontrack: null as LegPeer['ontrack'], closed: false,
    addTrack(track: unknown) { sent.push(track); },
    getSenders: () => [sender], // as in a browser: the same one each time
    createDataChannel: () => ({ readyState: 'open', send() {}, close() {} }),
    createOffer: async () => { await held('offer'); return { type: 'offer', sdp: 'v=0' }; }, setLocalDescription: async () => {}, setRemoteDescription: async () => { await held('connection'); },
    close() { this.closed = true; },
  };
  const audio = { srcObject: null as MediaStream | null, muted: false, autoplay: false, volume: 1, paused: true, async play() { this.paused = false; }, pause() { this.paused = true; } };
  const ends: Array<string | undefined> = [];
  const deps = {
    call: async (method: string) => { if (method === 'calls.voiceOffer') { offers++; await held('answer'); } return { sdp: 'v=0' }; },
    on: (_event: string, fn: (data: { callId: string; event: unknown }) => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    peer: () => peer as unknown as LegPeer, mic: async () => { if (!opened++) { await held('microphone'); return streamOf(mic); } await options.late; return streamOf(next); }, audio: () => audio as unknown as LegAudio, meter: () => null,
    ...(options.silent === false ? {} : { silent: () => ({ track: quiet as unknown as MediaStreamTrack, stop: () => { quietEnded = true; } }) }),
    calls: () => [], watchCalls: () => () => {}, now: () => now, every: () => () => {},
    wait: (ms: number) => new Promise<void>((resolve) => { waits.push({ at: now + ms, run: resolve }); }),
  } as unknown as MediaLegDeps;
  const one = new MediaLeg(CALL, 'device:dev_ben', deps, { phase: () => {}, ended: (reason) => { ends.push(reason); } });
  const started = one.start();
  if (options.hold) { started.catch(() => undefined); await settle(); } else await started;
  const voice = new FakeTrack();
  peer.ontrack?.({ track: voice as unknown as MediaStreamTrack, streams: [streamOf(voice)] });
  if (!options.hold) { peer.connectionState = 'connected'; peer.onconnectionstatechange?.(); assert.equal(audio.paused, false, 'the voice plays'); }
  const says = async (event: unknown, callId = CALL) => { for (const fn of [...listeners]) fn({ callId, event }); await settle(); };
  const pass = async (ms: number) => { now += ms; for (const wait of waits.splice(0)) if (wait.at <= now) wait.run(); else waits.push(wait); await settle(); };
  /** Nothing of the person's goes out, nothing of the voice comes out. */
  const silent = () => { assert.ok(!mic.enabled || mic.stopped, 'the microphone sends nothing'); assert.ok(audio.muted || audio.srcObject === null, 'the voice is not heard'); };
  return { one, peer, audio, mic, next, quiet, sent, ends, listeners, says, pass, silent, quietEnded: () => quietEnded, started, go: () => go(), offers: () => offers, opened: () => opened };
}

test('hung up here: the microphone and the loudspeaker are let go at once, the silent connection stays until the last turn is over', async () => {
  const h = await leg();
  h.one.hangUp();
  h.silent();
  await settle();
  assert.equal(h.sent.at(-1), h.quiet, 'silence takes the microphone\'s place on the line');
  assert.equal(h.mic.stopped, true, 'the microphone itself is closed: its sign and the phone\'s call mode go');
  assert.equal(callMicrophone.value, null);
  assert.deepEqual([h.audio.srcObject, h.audio.paused], [null, true], 'the voice is on no loudspeaker any more');
  await h.says({ type: LAST_TURN, ms: TURN_MS });
  await h.pass(LAST_WORDS_MS);
  assert.equal(h.peer.closed, false, 'the voice has its last turn');
  await h.says({ type: 'autark.output_cut', on: false });
  h.silent();
  await h.says({ type: LAST_TURN, ms: 0 }, 'call_other');
  assert.equal(h.peer.closed, false, 'another call\'s word');
  await h.says({ type: LAST_TURN, ms: 0 });
  assert.equal(h.peer.closed, true);
  assert.equal(h.quietEnded(), true, 'nothing makes silence any more');
  assert.equal(h.listeners.size, 0);
  assert.deepEqual(h.ends, [], 'the person hung up: no end is reported to them');
});

test('without a word from the runtime – an older PC – the connection closes with the last words, as before', async () => {
  const h = await leg();
  h.one.hangUp();
  await h.pass(LAST_WORDS_MS - 1);
  assert.equal(h.peer.closed, false);
  await h.pass(1);
  assert.equal(h.peer.closed, true);
  assert.equal(h.mic.stopped, true);
});

test('the runtime\'s last word gets lost: the connection still closes by itself', async () => {
  const h = await leg();
  h.one.hangUp();
  await h.says({ type: LAST_TURN, ms: TURN_MS });
  await h.pass(TURN_MS);
  assert.equal(h.peer.closed, false);
  await h.pass(1_000);
  assert.equal(h.peer.closed, true);
  assert.equal(h.listeners.size, 0);
});

test('ended elsewhere: over for the person in that moment, silent, and the voice still gets its last turn', async () => {
  const h = await leg();
  await h.says({ type: LAST_TURN, ms: TURN_MS });
  assert.deepEqual(h.ends, [undefined], 'the call ended, without a fault');
  h.silent();
  assert.equal(h.mic.stopped, true);
  await h.pass(LAST_WORDS_MS);
  assert.equal(h.peer.closed, false);
  await h.says({ type: LAST_TURN, ms: 0 });
  assert.equal(h.peer.closed, true);
  assert.deepEqual(h.ends, [undefined], 'once');
});

test('no silent track to be had: the microphone does not stay open for it, the connection closes with the last words', async () => {
  for (const options of [{ silent: false }, { swap: async () => { throw new Error('no'); } }]) {
    const h = await leg(options);
    h.one.hangUp();
    await h.says({ type: LAST_TURN, ms: TURN_MS });
    h.silent();
    await h.pass(LAST_WORDS_MS);
    assert.equal(h.peer.closed, true);
    assert.equal(h.mic.stopped, true);
  }
});

test('a microphone picked just before the hang-up opens after it: it is closed at once and never comes onto the silent line', async () => {
  for (const when of ['before the silence', 'after the silence'] as const) {
    let open = () => {};
    const h = await leg({ late: new Promise<void>((resolve) => { open = resolve; }) });
    const picked = h.one.setInput('mic-2').catch(() => undefined);
    await settle();
    h.one.hangUp();
    if (when === 'before the silence') { open(); await picked; }
    await h.says({ type: LAST_TURN, ms: TURN_MS });
    if (when === 'after the silence') { open(); await picked; }
    assert.equal(h.next.stopped, true, `${when}: closed`);
    assert.ok(!h.sent.includes(h.next), 'it was on the line at no time');
    assert.equal(h.sent.at(-1), h.quiet);
    assert.equal(h.mic.stopped, true);
    await h.says({ type: LAST_TURN, ms: 0 });
    assert.equal(h.peer.closed, true);
    assert.equal(callMicrophone.value, null, 'no microphone stands as open');
  }
});

test('the last turn is over while the tracks change places: nothing stays open', async () => {
  let go = () => {};
  const h = await leg({ swap: () => new Promise<void>((resolve) => { go = resolve; }) });
  h.one.hangUp();
  await h.says({ type: LAST_TURN, ms: TURN_MS });
  await h.says({ type: LAST_TURN, ms: 0 });
  go();
  await settle();
  assert.deepEqual([h.peer.closed, h.mic.stopped, h.quietEnded()], [true, true, true]);
});

test('the connection fails in the last turn: the leg goes, the person hears nothing of it', async () => {
  const h = await leg();
  h.one.hangUp();
  await h.says({ type: LAST_TURN, ms: TURN_MS });
  h.peer.connectionState = 'failed';
  h.peer.onconnectionstatechange?.();
  assert.equal(h.peer.closed, true);
  assert.equal(h.quietEnded(), true);
  assert.deepEqual(h.ends, []);
});

test('only a LAST_TURN event is one, and a page without web audio makes no silent track', () => {
  assert.equal(lastTurnMs({ type: LAST_TURN, ms: 5 }), 5);
  assert.equal(lastTurnMs({ type: LAST_TURN, ms: -1 }), 0);
  for (const other of [null, 'x', { type: LAST_TURN }, { type: 'autark.voice_ended', ms: 5 }]) assert.equal(lastTurnMs(other), undefined);
  assert.equal(silentTrack(), null);
});

test('another microphone is just taking the line as the person hangs up: both are closed, also when the browser never says how the swap ended', async () => {
  for (const ends of [true, false]) {
    const swaps: Array<() => void> = []; // the picked one's, then the silence's
    const h = await leg({ swap: () => new Promise<void>((resolve) => { swaps.push(resolve); }) });
    const picked = h.one.setInput('mic-2');
    await settle();
    assert.equal(h.next.stopped, false, 'it is on its way');
    h.one.hangUp();
    assert.equal(h.next.stopped, true, 'closed in that moment, not when the swap is through');
    h.silent();
    if (ends) { for (const go of swaps) go(); await picked; }
    await h.says({ type: LAST_TURN, ms: TURN_MS });
    await h.pass(LAST_WORDS_MS);
    assert.deepEqual([h.mic.stopped, h.next.stopped, h.peer.closed], [true, true, false], 'the call\'s own goes with the last words, whatever the swap does');
    await h.says({ type: LAST_TURN, ms: 0 });
    assert.equal(h.peer.closed, true);
    assert.equal(callMicrophone.value, null);
  }
});

test('hung up while the voice still connects: its start ends at once, nothing goes on opening and no microphone stays', async () => {
  for (const hold of ['microphone', 'offer', 'answer', 'connection'] as const) {
    const h = await leg({ hold });
    h.one.hangUp();
    await assert.rejects(h.started, /ended while it started/, `${hold}: whoever waits for it hears it now`);
    h.go();
    await settle();
    assert.equal(h.mic.stopped, true, `${hold}: closed`);
    if (hold !== 'microphone') assert.equal(h.peer.closed, true);
    assert.equal(h.offers(), hold === 'answer' || hold === 'connection' ? 1 : 0, `${hold}: no voice is asked for after the end`);
    assert.equal(h.opened(), 1);
    assert.equal(h.listeners.size, 0);
    assert.equal(callMicrophone.value, null);
    assert.deepEqual(h.ends, []);
  }
});
