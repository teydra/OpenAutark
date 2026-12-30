// Calls rebuilt P4b: this device's media leg for a WebRTC voice (ui/chat/call/media-leg.ts) – the offer goes to the
// runtime and the answer comes back, Mute disables the track, a stop (calls.voiceControl 'autark.output_cut') mutes the
// voice here and nothing else reaches the provider unasked, the meters drive the phase, a lost connection, a call that
// ended or moved ends the leg – plus realtime-call.ts startLive (the call card's state, End ends the call, a failure
// carries the call it opened) and the remembered device choice (audio-devices.ts). F3: an agent's mouth (mouth-leg.ts) is
// a second, deaf connection that offers with its agentId, is cut and closed on its own and leaves the shared voice alone.
// Owns: these assertions only. Never: a real microphone, peer connection, speaker or runtime.

import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { TAKEN_OVER, type LiveCall } from '../../../src/shared/model/call.ts';
import { AUDIO_KEY, audioChoice, choiceNow, inputConstraints, rememberAudio, type ChoiceStore } from '../../../src/ui/chat/call/audio-devices.ts';
import { VOICE_ENDED, VOICE_RENEW, type CallLiveState } from '../../../src/shared/model/call-live.ts';
import { ARRIVAL, CALL_FROM, CUT_MAX_MS, MIC_LOUD, MOUTH, OUTPUT_CUT, PHONE_SOUND, PLAYBACK } from '../../../src/shared/model/call-voice-keys.ts';
import { cameFrom } from '../../../src/ui/chat/call/call-origin.ts';
import { callMicrophone, microphoneChanges } from '../../../src/ui/chat/call/call-sound.ts';
import { playMeter } from '../../../src/ui/chat/call/levels.ts';
import { MediaLeg, METER_MS, type MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import type { LegAudio, LegChannel, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { PhoneSound } from '../../../src/ui/chat/call/phone-sound.ts';
import { LOOK_MS, SOON_MS } from '../../../src/ui/chat/call/playback.ts';
import { callMuted, setCallMuted } from '../../../src/ui/chat/call/mute.ts';
import { keepSharing } from '../../../src/ui/chat/call/room-speech.ts';
import { LiveFailed, legConnecting, realtimeChat, realtimePhase, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { phaseOf, statusLine } from '../../../src/ui/chat/call/call-card-model.ts';
import { titleLine } from '../../../src/ui/calls/in-call-model.ts';
import { dropLive, putLive } from '../../../src/ui/calls/call-live-store.ts';
import { LOST_MS } from '../../../src/ui/chat/call/offer-sight.ts';

const CHAT = 'ch_medialeg001';
const CALL = 'call_leg_1';
const ME = 'device:dev_ben';

class FakeTrack extends EventTarget { kind = 'audio'; enabled = true; stopped = false; stop() { this.stopped = true; } clone() { const copy = new FakeTrack(); copy.enabled = this.enabled; return copy; } }
class FakeStream {
  readonly tracks = [new FakeTrack()];
  getAudioTracks() { return this.tracks; }
  getTracks() { return this.tracks; }
}
class FakeChannel implements LegChannel { readyState = 'open'; sent: string[] = []; closed = false; send(data: string) { this.sent.push(data); } close() { this.closed = true; } }
class FakePeer implements LegPeer {
  localDescription: { sdp: string } | null = null;
  iceGatheringState = 'complete';
  connectionState = 'new';
  onicegatheringstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: LegPeer['ontrack'] = null;
  added: unknown[] = [];
  channels: Array<{ label: string; channel: FakeChannel }> = [];
  remote?: { type: string; sdp: string };
  closed = false;
  replaced: unknown[] = [];
  private sender(track: unknown) { return { track: track as MediaStreamTrack, replaceTrack: async (next: unknown) => { this.replaced.push(next); } }; }
  addTrack(track: MediaStreamTrack) { this.added.push(track); return this.sender(track); }
  getSenders() { return this.added.map((track) => this.sender(track)); }
  createDataChannel(label: string) { const channel = new FakeChannel(); this.channels.push({ label, channel }); return channel; }
  async createOffer() { return { type: 'offer', sdp: 'v=0\r\no=- offer' }; }
  async setLocalDescription(description: { type: string; sdp?: string }) { this.localDescription = { sdp: description.sdp ?? '' }; }
  /** Set: the answer brings the voice's track, as in a browser – while setRemoteDescription still runs, never after it. */
  voice?: FakeStream;
  async setRemoteDescription(description: { type: 'answer'; sdp: string }) {
    this.remote = description;
    if (this.voice) this.ontrack?.({ track: this.voice.tracks[0] as unknown as MediaStreamTrack, streams: [this.voice as unknown as MediaStream] });
  }
  /** The voice's samples the output took; unset: this browser does not count them. */
  samples?: number;
  /** The energy of what arrived; unset: not counted. */
  energy?: number;
  async getStats() { return this.samples === undefined ? [] : [{ type: 'transport' }, { type: 'inbound-rtp', kind: 'audio', totalSamplesReceived: this.samples, ...(this.energy === undefined ? {} : { totalAudioEnergy: this.energy }) }]; }
  close() { this.closed = true; }
  state(next: string) { this.connectionState = next; this.onconnectionstatechange?.(); }
}
class FakeAudio implements LegAudio { srcObject: MediaStream | null = null; volume = 1; muted = false; autoplay = false; played = 0; paused = false; error: unknown = null; sink?: string; async play() { this.played++; this.paused = false; } pause() { this.paused = true; } async setSinkId(id: string) { this.sink = id; } }

beforeEach(() => { rememberAudio({ input: undefined, output: undefined }); }); // the last pick outlives a test

/** This device's storage; `elsewhere`: a microphone or speaker picked in another window, which says nothing to this one. */
function storage(t: TestContext) {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'localStorage'); });
  return { kept, elsewhere: (choice: Record<string, string>) => { kept.set(AUDIO_KEY, JSON.stringify(choice)); } };
}

function harness(options: { answer?: () => Promise<{ sdp: string }>; transport?: 'webrtc' | 'socket'; phone?: PhoneSound } = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const listeners = new Map<string, (data: unknown) => void>();
  const peer = new FakePeer();
  const audio = new FakeAudio();
  const mics: Array<{ constraints: MediaTrackConstraints; stream: FakeStream }> = [];
  const levels = { mic: 0, voice: 0 };
  let tick: (() => void) | undefined;
  let watcher: (() => void) | undefined;
  const clock = { now: 1_000 };
  const live: { calls: LiveCall[] } = { calls: [] };
  const deps: MediaLegDeps = {
    call: (async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'calls.start') return { callId: CALL, holder: ME, voice: { engine: 'codex-live', transport: options.transport ?? 'webrtc', offer:{ id: 'codex-live', model: 'gpt-realtime', label: 'ChatGPT Live · your plan', paid: 'plan', available: true } } };
      if (method === 'calls.voiceOffer') return options.answer ? options.answer() : { sdp: 'v=0\r\no=- answer' };
      return { ok: true };
    }) as MediaLegDeps['call'],
    on: ((event: string, fn: (data: unknown) => void) => { listeners.set(event, fn); return () => listeners.delete(event); }) as MediaLegDeps['on'],
    peer: () => peer,
    mic: async (constraints) => { const stream = new FakeStream(); mics.push({ constraints, stream }); return stream as unknown as MediaStream; },
    audio: () => audio,
    phone: options.phone,
    meter: (stream) => () => (mics.some((one) => (one.stream as unknown) === stream) ? levels.mic : levels.voice),
    calls: () => live.calls,
    watchCalls: (fn) => { watcher = fn; return () => { watcher = undefined; }; },
    now: () => clock.now,
    every: (_ms, fn) => { tick = fn; return () => { tick = undefined; }; },
    wait: async () => undefined,
  };
  return { deps, calls, listeners, peer, audio, mics, levels, clock, live, tick: () => tick?.(), watch: () => watcher?.(), running: () => !!tick };
}

function events() {
  const phases: string[] = [];
  const ends: Array<string | undefined> = [];
  return { phases, ends, events: { phase: (phase: string) => { phases.push(phase); }, ended: (reason?: string) => { ends.push(reason); } } };
}

test('media leg: the offer goes to the runtime, the answer is set, the voice plays on an audio element', async () => {
  const h = harness();
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  assert.deepEqual(h.mics[0].constraints, { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
  assert.equal(h.peer.added.length, 1);
  assert.deepEqual(h.peer.channels.map((one) => one.label), ['oai-events']);
  const offer = h.calls.find((one) => one.method === 'calls.voiceOffer');
  assert.deepEqual(offer?.params, { callId: CALL, sdp: 'v=0\r\no=- offer' });
  assert.deepEqual(h.peer.remote, { type: 'answer', sdp: 'v=0\r\no=- answer' });
  const remote = new FakeStream();
  h.peer.ontrack?.({ track: remote.tracks[0] as unknown as MediaStreamTrack, streams: [remote as unknown as MediaStream] });
  assert.equal(h.audio.srcObject, remote);
  assert.equal(h.audio.autoplay, true);
  assert.equal(h.audio.played, 1);
  assert.deepEqual(e.phases, [], 'the answer is set, but the connection is not up: nothing is listening yet');
  h.peer.state('connecting');
  assert.deepEqual(e.phases, []);
  h.peer.state('connected');
  assert.deepEqual(e.phases, ['listening']);
  h.peer.state('disconnected');
  h.peer.state('connected');
  assert.deepEqual(e.phases, ['listening'], 'said once');
  assert.ok(!h.calls.some((one) => one.method === 'calls.voiceEvents'), 'the runtime holds the sideband – nothing is relayed');
  leg.stop();
  assert.equal(h.peer.closed, true);
  assert.equal(h.mics[0].stream.tracks[0].stopped, true);
  assert.equal(h.running(), false);
});

test('media leg: a stop mutes the voice here and never reaches the provider; other control goes to the data channel', async () => {
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const control = h.listeners.get('calls.voiceControl')!;
  const channel = h.peer.channels[0].channel;
  control({ callId: CALL, event: { type: OUTPUT_CUT, on: true } });
  assert.equal(h.audio.muted, true);
  control({ callId: CALL, event: { type: OUTPUT_CUT, on: false } });
  assert.equal(h.audio.muted, false);
  assert.deepEqual(channel.sent, [], 'the cut is ours, not the provider\'s');
  control({ callId: 'call_other', event: { type: OUTPUT_CUT, on: true } });
  assert.equal(h.audio.muted, false, 'another call\'s control is not ours');
  control({ callId: CALL, event: { type: 'response.cancel' } });
  assert.deepEqual(channel.sent, ['{"type":"response.cancel"}']);
  leg.stop();
  assert.equal(h.listeners.has('calls.voiceControl'), false);
});

test('media leg: a cut whose end never reaches this device ends here by itself, and a renewed cut counts anew', async () => {
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const cut = () => h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: OUTPUT_CUT, on: true } });
  const pass = (ms: number) => { h.clock.now += ms; h.tick(); };
  cut();
  pass(CUT_MAX_MS - 1_000);
  cut(); // stopped again: the runtime's own limit starts anew
  pass(CUT_MAX_MS);
  assert.equal(h.audio.muted, true, 'the runtime ends its cut first');
  pass(5_000);
  assert.equal(h.audio.muted, false, 'the link dropped its word: the call must not stay silent for that');
  leg.stop();
});
test('media leg: the runtime says the live voice ended – the leg ends with that reason and nothing goes to the provider', async () => {
  const h = harness();
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  const channel = h.peer.channels[0].channel;
  h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_ENDED, reason: 'The live voice ended' } });
  assert.deepEqual(e.ends, ['The live voice ended']);
  assert.deepEqual(channel.sent, []);
  assert.equal(h.peer.closed, true);
  assert.equal(h.mics[0].stream.tracks[0].stopped, true);
  leg.stop();
});

test('media leg: Mute disables the microphone track, the meters drive the phase', async () => {
  const h = harness();
  const e = events();
  setCallMuted(false);
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  const remote = new FakeStream();
  h.peer.ontrack?.({ track: remote.tracks[0] as unknown as MediaStreamTrack, streams: [remote as unknown as MediaStream] });
  const track = h.mics[0].stream.tracks[0];
  setCallMuted(true);
  assert.equal(track.enabled, false);
  setCallMuted(false);
  assert.equal(track.enabled, true);
  h.tick();
  assert.equal(playMeter.playing(h.clock.now), false, 'silence is no audio playing: the card says Listening, not Speaking');
  h.levels.voice = 0.6;
  h.tick();
  assert.equal(e.phases.at(-1), 'speaking');
  assert.equal(playMeter.playing(h.clock.now), true);
  h.levels.voice = 0;
  h.clock.now += 300;
  h.tick();
  assert.equal(e.phases.at(-1), 'speaking', 'a short pause is still the answer');
  h.clock.now += 400;
  h.tick();
  assert.equal(e.phases.at(-1), 'listening');
  assert.equal(playMeter.playing(h.clock.now), false);
  leg.stop();
  assert.equal(callMuted.peek(), false);
});

test('media leg: a failed connection ends it with why; a call that moved or ended ends it quietly', async () => {
  {
    const h = harness();
    const e = events();
    const leg = new MediaLeg(CALL, ME, h.deps, e.events);
    await leg.start();
    h.peer.state('connected');
    h.peer.state('failed');
    assert.deepEqual(e.ends, ['The live voice ended.']);
    assert.equal(h.peer.closed, true);
  }
  {
    const h = harness();
    const e = events();
    const leg = new MediaLeg(CALL, ME, h.deps, e.events);
    await leg.start();
    h.live.calls = [{ callId: CALL, rowId: 'm1', conversationId: CHAT, state: 'running', holder: ME }];
    h.watch();
    assert.deepEqual(e.ends, []);
    h.live.calls = [{ callId: CALL, rowId: 'm1', conversationId: CHAT, state: 'running', holder: 'device:dev_ava' }];
    h.watch();
    assert.deepEqual(e.ends, [TAKEN_OVER]);
  }
  {
    const h = harness();
    const e = events();
    const leg = new MediaLeg(CALL, ME, h.deps, e.events);
    await leg.start();
    h.live.calls = [{ callId: CALL, rowId: 'm1', conversationId: CHAT, state: 'running', holder: ME }];
    h.watch();
    h.live.calls = [];
    h.watch();
    h.clock.now += 1_000;
    h.tick();
    assert.deepEqual(e.ends, [], 'one missed list is no end');
    h.clock.now += 2_000;
    h.tick();
    assert.deepEqual(e.ends, [undefined]);
  }
});

test('startLive: the call card shows the live call, End ends it; a voice that cannot connect carries its call', async () => {
  const h = harness();
  const ended: Array<string | undefined> = [];
  await startLive(CHAT, (reason) => { ended.push(reason); }, null, undefined, h.deps);
  assert.deepEqual(h.calls[0], { method: 'calls.start', params: { conversationId: CHAT } });
  assert.equal(realtimeChat.peek(), CHAT);
  h.peer.state('connected');
  assert.equal(realtimePhase.peek(), 'listening');
  stopRealtime();
  assert.equal(realtimeChat.peek(), null);
  assert.deepEqual(h.calls.at(-1), { method: 'calls.end', params: { callId: CALL } });
  assert.equal(h.mics[0].stream.tracks[0].enabled, false, 'hung up: the microphone is off at once');
  assert.equal(h.audio.muted, true, 'and the voice is muted');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.peer.closed, true, 'the leg closes after the last words (F2; the test\'s wait is at once)');
  assert.deepEqual(ended, []);

  const failing = harness({ answer: async () => { throw new Error('No live voice engine can take this call now.'); } });
  await assert.rejects(startLive(CHAT, () => undefined, null, 'call_ring', failing.deps), (error: unknown) => {
    assert.ok(error instanceof LiveFailed);
    assert.equal(error.callId, CALL);
    assert.equal(error.message, 'No live voice engine can take this call now.');
    return true;
  });
  assert.deepEqual(failing.calls[0].params, { conversationId: CHAT, callId: 'call_ring' });
  assert.equal(realtimeChat.peek(), null);
  assert.ok(!failing.calls.some((one) => one.method === 'calls.end'), 'the fallback takes the call, it does not end');
  assert.equal(failing.mics[0].stream.tracks[0].stopped, true);
});

test('3.1.63: the PC hears once what started the call: the bubble, a button in Autark, or a call that ran already', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const by = async (joined?: string) => {
    const h = harness();
    await startLive(CHAT, () => undefined, null, joined, h.deps);
    const told = h.calls.filter((one) => one.method === 'calls.voiceEvents').map((one) => one.params);
    stopRealtime();
    assert.equal(told.length, 1);
    assert.equal(told[0].callId, CALL);
    const [event] = told[0].events as Array<Record<string, unknown>>;
    assert.equal(event.type, CALL_FROM);
    return event.by;
  };
  assert.equal(await by(), 'page');
  assert.equal(await by('call_ring'), 'answer');
  cameFrom(CHAT, 'bubble');
  assert.equal(await by(), 'bubble');
  assert.equal(await by(), 'page', 'the next start is its own');
  cameFrom(CHAT, 'spoken');
  t.mock.timers.setTime(1_000_000 + 30_000);
  assert.equal(await by(), 'page', 'a request that led to no call says nothing about a later one');
});

test('startLive: a call that takes the place of a running one and cannot start leaves no call shown, and nothing muted', async () => {
  const refused = harness();
  const other = harness({ transport: 'socket' });
  const none = { ...refused.deps, call: (async () => { throw new Error('This call has ended.'); }) as MediaLegDeps['call'] };
  for (const [deps, why] of [[none, /has ended/], [other.deps, /another voice/]] as const) {
    const first = harness();
    await startLive(CHAT, () => undefined, null, undefined, first.deps);
    setCallMuted(true);
    const next = startLive('ch_next', () => undefined, null, undefined, deps);
    assert.equal(realtimeChat.peek(), CHAT, 'no gap while the next one starts: a phone\'s app pauses a page without a voice');
    await assert.rejects(next, why);
    assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [null, false]);
    assert.deepEqual(first.calls.at(-1), { method: 'calls.end', params: { callId: CALL } });
  }
});

test('startLive: hung up while the next call was still asked for, its late failure touches nothing: another voice stays muted', async () => {
  const first = harness();
  await startLive(CHAT, () => undefined, null, undefined, first.deps);
  let refuse: (error: Error) => void = () => undefined;
  const asked = { ...harness().deps, call: (() => new Promise((_, reject) => { refuse = reject; })) as MediaLegDeps['call'] };
  const next = startLive('ch_next', () => undefined, null, undefined, asked);
  stopRealtime();
  setCallMuted(true); // the person is in a meeting or a voice conversation by now, which share the one Mute
  try {
    refuse(new Error('This call has ended.'));
    await assert.rejects(next, /has ended/);
    assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [null, true]);
  } finally { setCallMuted(false); }
});

test('startLive: the card and the call bar say Connecting… until the connection is up, then Listening; a connect that fails ends the leg with why', async () => {
  const said = () => statusLine(phaseOf(realtimeChat.peek() ? realtimePhase.peek() : undefined, undefined), 1_000, 4_000);
  {
    const h = harness();
    await startLive(CHAT, () => undefined, null, undefined, h.deps);
    assert.equal(said(), 'Connecting…');
    assert.equal(legConnecting(CHAT), true);
    assert.equal(legConnecting('ch_other'), false, 'only this call');
    assert.equal(titleLine('Team', 1_000, 4_000, legConnecting(CHAT)), 'Connecting… · Team', 'no clock before anyone hears; the state first, never cut off');
    h.peer.state('connected');
    assert.equal(said(), 'Listening · 0:03');
    assert.equal(legConnecting(CHAT), false);
    assert.equal(titleLine('Team', 1_000, 4_000, legConnecting(CHAT)), 'Team · 0:03');
    stopRealtime();
  }
  {
    const h = harness();
    const ended: Array<string | undefined> = [];
    await startLive(CHAT, (reason) => { ended.push(reason); }, null, undefined, h.deps);
    h.peer.state('connecting');
    h.peer.state('failed');
    assert.deepEqual(ended, ['The live voice ended.']);
    assert.equal(realtimeChat.peek(), null);
    assert.equal(legConnecting(CHAT), false);
    assert.equal(h.peer.closed, true);
    assert.equal(h.mics[0].stream.tracks[0].stopped, true);
  }
});

test('media leg: a mute voice (autark.voice_renew) – a fresh connection on the same mic offers again, takes over, the old one closes without ending the leg', async () => {
  const h = harness();
  const peers: FakePeer[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; peers.push(one); return one; };
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  h.peer.state('connected');
  const changes = microphoneChanges.peek();
  const control = h.listeners.get('calls.voiceControl')!;
  control({ callId: CALL, event: { type: VOICE_RENEW, agentId: 'ag_ben' } }); // another agent's mouth: not this leg's
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers.length, 1);
  control({ callId: CALL, event: { type: VOICE_RENEW } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers.length, 2);
  const fresh = peers[1];
  assert.deepEqual(fresh.added, [h.mics[0].stream.tracks[0]], 'the same microphone, no new prompt');
  assert.equal(h.mics.length, 1);
  assert.deepEqual(h.calls.filter((one) => one.method === 'calls.voiceOffer').map((one) => one.params), [
    { callId: CALL, sdp: 'v=0\r\no=- offer' }, { callId: CALL, sdp: 'v=0\r\no=- offer', renew: true },
  ]);
  assert.deepEqual(fresh.remote, { type: 'answer', sdp: 'v=0\r\no=- answer' });
  assert.equal(h.peer.closed, true, 'the mute connection closed');
  assert.deepEqual(h.peer.channels[0].channel.sent, [], 'nothing of it reached the provider');
  assert.deepEqual(e.ends, [], 'its close is no lost voice');
  h.peer.state('failed');
  assert.deepEqual(e.ends, [], 'a late event of the old connection is no lost voice either');
  const remote = new FakeStream();
  fresh.ontrack?.({ track: remote.tracks[0] as unknown as MediaStreamTrack, streams: [remote as unknown as MediaStream] });
  assert.equal(h.audio.srcObject, remote, 'the new voice plays');
  assert.equal(microphoneChanges.peek(), changes, 'the same microphone goes on');
  fresh.state('failed');
  assert.equal(e.ends.length, 1, 'the new connection is the leg now');
  assert.ok(microphoneChanges.peek() > changes, 'and with the leg its microphone is gone');
  leg.stop();
});

test('media leg: a renewed voice is heard – its track comes with the answer, before the new connection has taken over', async () => {
  const h = harness();
  const peers: FakePeer[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; one.voice = new FakeStream(); peers.push(one); return one; };
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  assert.equal(h.audio.srcObject, h.peer.voice, 'the first voice plays');
  h.peer.state('connected');
  h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_RENEW } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.peer.closed, true);
  assert.equal(h.audio.srcObject, peers[1].voice, 'the new voice plays, not the closed connection\'s');
  assert.equal(h.audio.played, 2);
  leg.stop();
});

test('media leg: a renewal the provider refuses leaves the old voice playing', async () => {
  let offers = 0;
  const h = harness({ answer: async () => { if (++offers > 1) throw new Error('refused'); return { sdp: 'v=0\r\no=- answer' }; } });
  const peers: FakePeer[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; one.voice = new FakeStream(); peers.push(one); return one; };
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  h.peer.state('connected');
  h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_RENEW } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers[1].closed, true);
  assert.equal(h.peer.closed, false);
  assert.equal(h.audio.srcObject, h.peer.voice);
  leg.stop();
});

test('media leg: the connection of a voice that looks over the API is lost – the runtime hears it and offers again, the call does not end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const peers: FakePeer[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; peers.push(one); return one; };
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  h.peer.state('connected');
  putLive({ callId: CALL, conversationId: CHAT, voice: { engine: 'gpt-live', apiVideo: true } } as unknown as CallLiveState);
  t.after(() => { dropLive(CALL); });
  const lost = () => h.calls.filter((one) => one.method === 'calls.voiceEvents' && JSON.stringify(one.params).includes('session.closed')).length;
  h.peer.state('failed');
  assert.deepEqual(e.ends, [], 'the call goes on');
  assert.equal(lost(), 1, 'the runtime knows');
  h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_RENEW } });
  await new Promise((resolve) => setImmediate(resolve));
  putLive({ callId: CALL, conversationId: CHAT, voice: { engine: 'codex-live' } } as unknown as CallLiveState);
  peers[1].state('connected');
  t.mock.timers.tick(LOST_MS);
  assert.deepEqual(e.ends, [], 'the plan carries it on');
  peers[1].state('failed');
  assert.equal(e.ends.length, 1, 'a plan voice that is lost ends the leg at once, as ever');
  leg.stop();
});

test('media leg: a lost API voice nothing takes over ends the leg after all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  h.peer.state('connected');
  putLive({ callId: CALL, conversationId: CHAT, voice: { engine: 'gpt-live', apiVideo: true } } as unknown as CallLiveState);
  t.after(() => { dropLive(CALL); });
  h.peer.state('failed');
  t.mock.timers.tick(LOST_MS - 1);
  assert.deepEqual(e.ends, []);
  t.mock.timers.tick(1);
  assert.equal(e.ends.length, 1);
  leg.stop();
});

test('media leg: the old connection fails while the next one is on its way – no end; the next one refused – then it ends', async () => {
  for (const refused of [false, true]) {
    let offers = 0;
    let answer: (() => void) | undefined;
    const h = harness({ answer: async () => {
      if (++offers > 1) { await new Promise<void>((resolve) => { answer = resolve; }); if (refused) throw new Error('refused'); }
      return { sdp: 'v=0\r\no=- answer' };
    } });
    const peers: FakePeer[] = [];
    h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; peers.push(one); return one; };
    const e = events();
    const leg = new MediaLeg(CALL, ME, h.deps, e.events);
    await leg.start();
    h.peer.state('connected');
    h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_RENEW } });
    await new Promise((resolve) => setImmediate(resolve));
    h.peer.state('failed');
    assert.deepEqual(e.ends, [], 'the next one is on its way');
    answer!();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(e.ends.length, refused ? 1 : 0);
    leg.stop();
  }
});

test('audio choice: one key, defaults stay absent, a bad value is ignored', async () => {
  const map = new Map<string, string>();
  const store: ChoiceStore = { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value); } };
  assert.deepEqual(audioChoice(store), {});
  rememberAudio({ input: 'mic-2', output: 'cable-in' }, store);
  assert.deepEqual(JSON.parse(map.get(AUDIO_KEY)!), { input: 'mic-2', output: 'cable-in' });
  rememberAudio({ output: undefined }, store);
  assert.deepEqual(audioChoice(store), { input: 'mic-2' });
  map.set(AUDIO_KEY, '{"input":5,"output":"x"}');
  assert.deepEqual(audioChoice(store), { output: 'x' });
  map.set(AUDIO_KEY, 'not json');
  assert.deepEqual(audioChoice(store), {});
  assert.deepEqual(inputConstraints('mic-2').deviceId, { exact: 'mic-2' });
  assert.equal('deviceId' in inputConstraints(undefined), false);
});

// ------------------------------------------------------------------ F3: mouths

const AVA = 'ag_ava';
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A running leg whose every further connection and audio element is a new fake: [0] the shared voice's, then the mouths'. */
async function withMouths(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  const peers: FakePeer[] = [];
  const audios: FakeAudio[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; peers.push(one); return one; };
  h.deps.audio = () => { const one = audios.length ? new FakeAudio() : h.audio; audios.push(one); return one; };
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  const control = (event: Record<string, unknown>) => h.listeners.get('calls.voiceControl')?.({ callId: CALL, event });
  const mouth = async (agentId: string, open = true) => { control({ type: MOUTH, agentId, open }); await settle(); };
  const offers = () => h.calls.filter((one) => one.method === 'calls.voiceOffer').map((one) => one.params);
  /** The track a connection sends. */
  const sent = (index: number) => peers[index].added[0] as FakeTrack;
  /** The provider's audio arrives on a connection. */
  const voiceOn = (index: number) => { const remote = new FakeStream(); peers[index].ontrack?.({ track: remote.tracks[0] as unknown as MediaStreamTrack, streams: [remote as unknown as MediaStream] }); return remote; };
  return { h, e, leg, peers, audios, control, mouth, offers, sent, voiceOn };
}

test('media leg: its open microphone stands ready for the meeting\'s recorder – a chosen one takes its place, a hang-up takes it away', async () => {
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  assert.equal(callMicrophone.value, h.mics[0].stream);
  await leg.setInput('mic-2');
  assert.equal(h.mics.length, 2);
  assert.equal(callMicrophone.value, h.mics[1].stream);
  leg.stop();
  assert.equal(callMicrophone.value, null);
});

/** The leg's one sender, whose swaps end when the test says so. */
function slowSender(peer: FakePeer) {
  const swaps: Array<{ track: FakeTrack; done(): void; refuse(): void }> = [];
  const sender = { track: peer.added[0], replaceTrack: (track: unknown) => new Promise<void>((resolve, reject) => { swaps.push({ track: track as FakeTrack, done: () => { sender.track = track; resolve(); }, refuse: () => reject(new Error('InvalidStateError')) }); }) };
  peer.getSenders = () => [sender] as unknown as ReturnType<FakePeer['getSenders']>;
  return { sender, swaps };
}

test('media leg: Mute while another microphone is swapped in holds for the new one too, and so does taking it back', async () => {
  setCallMuted(false);
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const { swaps } = slowSender(h.peer);
  try {
    let swapped = leg.setInput('mic-2');
    await settle();
    setCallMuted(true);
    swaps[0].done();
    await swapped;
    assert.deepEqual([h.mics[1].stream.tracks[0].enabled, h.mics[0].stream.tracks[0].stopped], [false, true]);
    swapped = leg.setInput('mic-3');
    await settle();
    setCallMuted(false);
    swaps[1].done();
    await swapped;
    assert.equal(h.mics[2].stream.tracks[0].enabled, true);
  } finally { setCallMuted(false); leg.stop(); }
});

test('media leg: a new microphone that is not used closes again – the swap is refused, the call ends during it, or another was picked meanwhile', async () => {
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const { swaps } = slowSender(h.peer);
  const track = (index: number) => h.mics[index].stream.tracks[0];
  const refused = leg.setInput('mic-2');
  await settle();
  swaps[0].refuse();
  await assert.rejects(refused);
  assert.deepEqual([track(0).stopped, track(1).stopped], [false, true], 'the old one goes on');

  const opening: Array<() => void> = [];
  const open = h.deps.mic;
  h.deps.mic = async (constraints) => { await new Promise<void>((resolve) => { opening.push(resolve); }); return open(constraints); };
  const slow = leg.setInput('mic-3');
  const last = leg.setInput('mic-4');
  opening[1]();
  await settle();
  swaps[1].done();
  await last;
  opening[0]();
  await slow;
  assert.deepEqual([track(2).stopped, track(3).stopped, swaps.length], [false, true, 2], 'the last pick wins, whichever opens first');

  h.deps.mic = open;
  const late = leg.setInput('mic-5');
  await settle();
  leg.stop();
  swaps[2].done();
  await late;
  assert.deepEqual([track(4).stopped, callMicrophone.peek()], [true, null], 'nothing stays open after the call');
});

for (const [how, end] of [['the call ends', (leg: MediaLeg) => leg.stop()], ['the person hangs up', (leg: MediaLeg) => leg.hangUp()]] as const) {
  test(`media leg: ${how} in the very moment another microphone took the line – none goes on hearing (7.1.44)`, async () => {
    for (let step = 0; step < 8; step++) {
      const h = harness();
      const leg = new MediaLeg(CALL, ME, h.deps, events().events);
      await leg.start();
      const { swaps } = slowSender(h.peer);
      const picked = leg.setInput('mic-2');
      await settle();
      swaps[0].done();
      let moment = Promise.resolve();
      for (let i = 0; i < step; i++) moment = moment.then(() => undefined);
      await moment.then(() => end(leg));
      await picked;
      await settle();
      const hearing = h.mics.map((mic) => mic.stream.tracks[0]).filter((track) => !track.stopped && track.enabled);
      assert.equal(hearing.length, 0, `step ${step}: a microphone still hears after the end`);
      leg.stop();
      assert.deepEqual([h.mics.map((mic) => mic.stream.tracks[0].stopped), callMicrophone.peek()], [[true, true], null], `step ${step}: all closed`);
    }
  });
}

test('mouth: a second connection offers with the agentId, hears nobody, and plays on the same speaker', async () => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  try {
    setCallMuted(false);
    rememberAudio({ output: 'speaker-2' });
    const m = await withMouths();
    await m.mouth(AVA);
    assert.equal(m.peers.length, 2);
    assert.deepEqual(m.offers().at(-1), { callId: CALL, sdp: 'v=0\r\no=- offer', agentId: AVA });
    assert.deepEqual(m.peers[1].remote, { type: 'answer', sdp: 'v=0\r\no=- answer' });
    assert.deepEqual(m.peers[1].channels.map((one) => one.label), ['oai-events']);
    const mic = m.h.mics[0].stream.tracks[0];
    assert.equal(m.peers[1].added.length, 1);
    assert.notEqual(m.sent(1), mic, 'a copy of the microphone, not the track the shared voice hears with');
    assert.equal(m.sent(1).enabled, false);
    assert.equal(mic.enabled, true, 'the shared voice still hears');
    setCallMuted(true);
    setCallMuted(false);
    assert.equal(m.sent(1).enabled, false, 'unmuting never opens the mouth\'s ears');
    assert.equal(m.h.mics.length, 1, 'no second microphone');
    const remote = m.voiceOn(1);
    assert.equal(m.audios[1].srcObject, remote);
    assert.equal(m.audios[1].played, 1);
    assert.equal(m.audios[1].sink, 'speaker-2');
    assert.equal(m.h.audio.srcObject, null, 'the shared voice\'s element is not touched');
    await m.leg.setOutput('speaker-3');
    assert.deepEqual([m.h.audio.sink, m.audios[1].sink], ['speaker-3', 'speaker-3']);
    await m.mouth(AVA);
    assert.equal(m.peers.length, 2, 'asked twice: one mouth');
    assert.deepEqual(m.peers[0].channels[0].channel.sent, [], 'the mouth word never reaches the provider');
    m.leg.stop();
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('mouth: a stop mutes the shared voice only – a mouth is closed, never muted or renewed', async () => {
  const m = await withMouths();
  await m.mouth(AVA);
  m.voiceOn(0);
  m.voiceOn(1);
  const [shared, own] = m.audios;
  m.control({ type: OUTPUT_CUT, on: true });
  assert.deepEqual([shared.muted, own.muted], [true, false]);
  m.control({ type: OUTPUT_CUT, on: false });
  assert.deepEqual([shared.muted, own.muted], [false, false]);
  m.control({ type: VOICE_RENEW, agentId: AVA });
  await settle();
  assert.equal(m.peers.length, 2);
  assert.equal(m.offers().length, 2);
  assert.deepEqual(m.peers.map((one) => one.channels[0].channel.sent), [[], []]);
  m.leg.stop();
});

test('mouth: its voice shows on the call card, also while the shared voice is cut', async () => {
  const m = await withMouths();
  await m.mouth(AVA);
  m.control({ type: OUTPUT_CUT, on: true });
  m.voiceOn(1);
  m.h.levels.voice = 0.6;
  m.h.tick();
  assert.equal(m.e.phases.at(-1), 'speaking');
  await m.mouth(AVA, false);
  m.h.clock.now += 700;
  m.h.tick();
  assert.equal(m.e.phases.at(-1), 'listening');
  m.leg.stop();
});

test('mouth: closed by the runtime, by hang-up and with the leg – connection, copy of the microphone and playback', async () => {
  const gone = (m: Awaited<ReturnType<typeof withMouths>>) => [m.peers[1].closed, m.peers[1].channels[0].channel.closed, m.sent(1).stopped, m.audios[1].paused, m.audios[1].srcObject];
  const all = [true, true, true, true, null];
  {
    const m = await withMouths();
    await m.mouth(AVA);
    m.voiceOn(1);
    await m.mouth(AVA, false);
    assert.deepEqual(gone(m), all);
    m.peers[1].state('failed');
    assert.ok(!m.h.calls.some((one) => one.method === 'calls.voiceEvents'), 'the runtime closed it: nothing to tell, also on its late events');
    assert.equal(m.peers[0].closed, false, 'the shared voice goes on');
    assert.equal(m.h.mics[0].stream.tracks[0].stopped, false);
    await m.mouth(AVA);
    assert.equal(m.peers.length, 3, 'the next turn opens a fresh one');
    m.leg.stop();
    assert.equal(m.peers[2].closed, true);
  }
  {
    const m = await withMouths();
    m.h.deps.wait = () => new Promise(() => undefined); // the last words are still on their way
    await m.mouth(AVA);
    m.voiceOn(1);
    m.leg.hangUp();
    assert.deepEqual(gone(m), all, 'hung up: the mouth is gone at once');
    assert.equal(m.peers[0].closed, false);
    m.leg.stop();
  }
  {
    const m = await withMouths();
    await m.mouth(AVA);
    m.control({ type: VOICE_ENDED, reason: 'The live voice ended' });
    assert.equal(m.peers[1].closed, true);
    assert.equal(m.sent(1).stopped, true);
  }
});

test('mouth: a refused offer or a lost connection drops the mouth quietly and tells the runtime – the shared voice goes on', async () => {
  let refuse = false;
  const m = await withMouths({ answer: async () => { if (refuse) throw new Error('No plan voice can open another session.'); return { sdp: 'v=0\r\no=- answer' }; } });
  m.voiceOn(0);
  m.peers[0].state('connected');
  refuse = true;
  await m.mouth(AVA);
  assert.equal(m.peers[1].closed, true);
  assert.equal(m.sent(1).stopped, true);
  assert.deepEqual([m.peers[0].closed, m.h.audio.muted, m.h.audio.paused, m.h.mics[0].stream.tracks[0].stopped], [false, false, false, false]);
  assert.deepEqual(m.e.ends, []);
  assert.deepEqual(m.e.phases, ['listening']);
  refuse = false;
  await m.mouth(AVA);
  assert.equal(m.peers.length, 3, 'a later turn may try again');
  m.peers[2].state('connected');
  const told = () => m.h.calls.filter((one) => one.method === 'calls.voiceEvents').map((one) => one.params);
  const before = told().length;
  m.peers[2].state('failed');
  assert.equal(m.peers[2].closed, true);
  assert.deepEqual(m.e.ends, [], 'a mouth\'s lost connection is not the call\'s');
  assert.deepEqual(told().slice(before), [{ callId: CALL, agentId: AVA, events: [{ type: 'session.closed', reason: 'its connection or sound on the device was lost' }] }], 'the runtime closes the session nobody hears');
  await m.mouth(AVA);
  assert.equal(m.peers.length, 4);
  m.leg.stop();
});

test('mouth: closed while still connecting – its late answer or refusal leaves the newer mouth alone', async () => {
  const waiting: Array<{ resolve(answer: { sdp: string }): void; reject(error: Error): void }> = [];
  let hold = false;
  const m = await withMouths({ answer: () => (hold ? new Promise<{ sdp: string }>((resolve, reject) => { waiting.push({ resolve, reject }); }) : Promise.resolve({ sdp: 'v=0\r\no=- answer' })) });
  hold = true;
  for (const open of [true, false, true, false, true]) await m.mouth(AVA, open);
  assert.equal(m.peers.length, 4);
  waiting[0].resolve({ sdp: 'v=0\r\no=- late' });
  waiting[1].reject(new Error('The call ended while its voice opened.'));
  await settle();
  assert.equal(m.peers[1].remote, undefined);
  assert.equal(m.peers[3].closed, false);
  waiting[2].resolve({ sdp: 'v=0\r\no=- new' });
  await settle();
  assert.deepEqual(m.peers[3].remote, { type: 'answer', sdp: 'v=0\r\no=- new' });
  await m.mouth(AVA);
  assert.equal(m.peers.length, 4, 'the newer mouth is still the one held');
  m.leg.stop();
});

test('mouth: another microphone during the call – the mouth lets go of the old one and stays deaf', async () => {
  const m = await withMouths();
  await m.mouth(AVA);
  const old = m.sent(1);
  await m.leg.setInput('mic-2');
  await settle();
  assert.equal(old.stopped, true);
  const next = m.peers[1].replaced as FakeTrack[];
  assert.deepEqual(next.map((one) => [one.enabled, one.stopped]), [[false, false]]);
  assert.notEqual(next[0], m.h.mics[1].stream.tracks[0]);
  m.leg.stop();
  assert.equal(next[0].stopped, true);
});

test('mouth: the call ends while another microphone is on its way to the mouth, and the browser never says how that went – its copy closes too (7.1.44)', async () => {
  const m = await withMouths();
  const coming: FakeTrack[] = [];
  const { addTrack } = FakePeer.prototype;
  FakePeer.prototype.addTrack = function (track) { return { ...addTrack.call(this, track), replaceTrack: (next: unknown) => { coming.push(next as FakeTrack); return new Promise<void>(() => undefined); } }; };
  try { await m.mouth(AVA); } finally { FakePeer.prototype.addTrack = addTrack; }
  await m.leg.setInput('mic-2');
  await settle();
  assert.deepEqual(coming.map((one) => [one.enabled, one.stopped]), [[false, false]]);
  m.leg.stop();
  assert.deepEqual([m.sent(1).stopped, coming[0].stopped], [true, true], 'neither holds the microphone after the call');
});

test('mouth: ignored where no WebRTC leg runs the call – another transport, or a leg that ended', async () => {
  const h = harness({ transport: 'socket' });
  let peers = 0;
  h.deps.peer = () => { peers++; return h.peer; };
  await assert.rejects(startLive(CHAT, () => undefined, null, undefined, h.deps), LiveFailed);
  assert.equal(h.listeners.has('calls.voiceControl'), false, 'nothing here hears the mouth word');
  assert.equal(peers, 0);

  const m = await withMouths();
  const control = m.h.listeners.get('calls.voiceControl')!;
  m.leg.stop();
  control({ callId: CALL, event: { type: MOUTH, agentId: AVA, open: true } });
  await settle();
  assert.equal(m.peers.length, 1);
});

test('Meetings v2: the voice that plays here is also sent on – mouths too; a stop and a hang-up mute it; the microphone stays the leg\'s one input', async () => {
  const h = harness();
  const taps: Array<{ stream: unknown; muted: boolean[]; off: boolean }> = [];
  h.deps.relay = (stream) => {
    const tap = { stream: stream as unknown, muted: [] as boolean[], off: false };
    taps.push(tap);
    return { mute: (on) => { tap.muted.push(on); }, off: () => { tap.off = true; } };
  };
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const voice = new FakeStream();
  h.peer.ontrack?.({ track: voice.tracks[0] as unknown as MediaStreamTrack, streams: [voice as unknown as MediaStream] });
  assert.equal(taps.length, 1);
  assert.equal(taps[0].stream, voice, 'what plays here goes out');
  assert.equal(h.peer.added.length, 1, 'only the microphone goes to the voice');
  h.listeners.get('calls.voiceControl')?.({ callId: CALL, event: { type: OUTPUT_CUT, on: true } });
  h.listeners.get('calls.voiceControl')?.({ callId: CALL, event: { type: OUTPUT_CUT, on: false } });
  assert.deepEqual(taps[0].muted, [false, true, false], 'a stop is a stop for everyone');
  leg.hangUp();
  assert.equal(taps[0].muted.at(-1), true);
  leg.stop();
  assert.equal(taps[0].off, true);
  callMuted.value = false;
});

// ------------------------------------------------------------------ sound that no longer comes out here (playback.ts)

/** A connected leg whose output takes samples (`plays`: per look) – and one look later. */
async function withSound(phone?: PhoneSound) {
  const m = await withMouths({ phone });
  const voice = m.voiceOn(0);
  m.h.peer.samples = 0;
  m.h.peer.state('connected');
  const look = async (plays: boolean, ms = LOOK_MS) => { m.h.clock.now += ms; if (plays) m.peers[0].samples! += 48_000; m.h.tick(); await settle(); };
  const told = () => m.h.calls.filter((one) => one.method === 'calls.voiceEvents').flatMap((one) => one.params.events as Array<Record<string, unknown>>);
  await look(true);
  return { ...m, voice, look, told };
}

test('playback: the output stops taking the voice – the runtime is told, the voice plays anew, then on a fresh element, until it is heard again', async () => {
  const s = await withSound();
  await s.look(true);
  await s.look(false);
  assert.deepEqual(s.told(), [], 'one look without a new sample is no silence yet');
  await s.look(false);
  assert.deepEqual(s.told(), [{ type: PLAYBACK, still: true, ms: 2 * LOOK_MS, why: 'still' }]);
  assert.equal(s.audios.length, 1);
  assert.equal(s.audios[0].played, 2, 'the same element first');
  assert.equal(s.audios[0].srcObject, s.voice);
  await s.look(false);
  assert.equal(s.audios.length, 1, 'the repair gets its time');
  await s.look(false);
  assert.equal(s.audios.length, 2, 'then a fresh element');
  assert.equal(s.audios[0].srcObject, null);
  assert.equal(s.audios[1].srcObject, s.voice);
  assert.equal(s.audios[1].autoplay, true);
  await s.look(true);
  assert.deepEqual(s.told().at(-1), { type: PLAYBACK, still: false, ms: 5 * LOOK_MS, by: 'element' });
  await s.look(true);
  assert.equal(s.told().length, 2, 'each change is told once');
  assert.equal(s.peers.length, 1, 'the voice itself, and what it remembers of the call, stays');
  assert.deepEqual(s.e.ends, []);
  s.leg.stop();
});

test('playback: a headset picked in another window while a fresh element goes in takes the agents\' voices along, and one that hangs holds nobody back', async (t) => {
  const { elsewhere } = storage(t);
  rememberAudio({ output: 'speaker-2' });
  const s = await withSound();
  await s.mouth(AVA);
  await s.mouth('ag_ben');
  const open = s.h.deps.audio;
  s.h.deps.audio = () => { elsewhere({ output: 'headset' }); return open(); };
  s.audios[1].setSinkId = () => new Promise(() => {});
  assert.deepEqual(s.audios.map((one) => one.sink), ['speaker-2', 'speaker-2', 'speaker-2']);
  for (let i = 0; i < 4; i++) await s.look(false);
  assert.equal(s.audios.length, 4, 'a fresh element for the shared voice');
  assert.equal(s.audios[3].srcObject, s.voice, 'it plays');
  await s.look(true);
  assert.deepEqual([s.audios[3].sink, s.audios[2].sink], ['headset', 'headset']);
  s.leg.stop();
});

test('playback: repairs that do not help come more and more rarely', async () => {
  const s = await withSound();
  for (let i = 0; i < 150; i++) await s.look(false); // five minutes
  const repairs = s.audios.length - 1 + s.audios.reduce((sum, one) => sum + one.played - 1, 0);
  assert.ok(repairs >= 8 && repairs <= 16, String(repairs));
  assert.equal(s.told().length, 1);
  s.leg.stop();
});

type Sounding = Awaited<ReturnType<typeof withSound>>;
/** Meter ticks, the voice's connection going on as ever. */
async function meter(s: Sounding, ticks = 1) {
  for (let i = 0; i < ticks; i++) { s.h.clock.now += METER_MS; s.peers[0].samples! += 2_400; s.h.tick(); await settle(); }
}
const restarts = (s: Sounding) => s.audios.length - 1 + s.audios.reduce((sum, one) => sum + one.played - 1, 0);

test('playback: a player that failed or was paused plays the voice anew at the next meter tick, and the log hears why (10.1.56)', async () => {
  for (const [why, breaks] of [['error 3 audio render error', { error: { code: 3, message: 'audio render error' } }], ['paused', { paused: true }]] as const) {
    const s = await withSound();
    await meter(s, 3);
    Object.assign(s.audios[0], breaks);
    await meter(s);
    assert.deepEqual(s.told(), [{ type: PLAYBACK, still: true, ms: METER_MS, why }]);
    assert.deepEqual([s.audios.length, s.audios[0].played, s.audios[0].paused], [1, 2, false]);
    assert.equal(s.audios[0].srcObject, s.voice);
    s.audios[0].error = null; // a player that takes the voice anew forgets its error
    await meter(s, SOON_MS / METER_MS);
    assert.deepEqual(s.told().at(-1), { type: PLAYBACK, still: false, ms: SOON_MS + METER_MS, by: 'play' });
    await meter(s, 100);
    assert.equal(s.told().length, 2);
    assert.equal(restarts(s), 1, 'once');
    s.leg.stop();
  }
});

test('playback: a player that never plays is restarted ever more rarely', async () => {
  const s = await withSound();
  const refuses = (one: Sounding['audios'][number]) => { Object.defineProperty(one, 'paused', { get: () => true, set: () => undefined }); return one; };
  const open = s.h.deps.audio;
  s.h.deps.audio = () => { const one = open(); refuses(s.audios.at(-1)!); return one; };
  refuses(s.audios[0]);
  await meter(s, 1_000 / METER_MS);
  assert.ok(restarts(s) >= 2 && restarts(s) <= 4, `the first second: ${restarts(s)}`);
  await meter(s, 299_000 / METER_MS); // five minutes
  assert.ok(restarts(s) <= 20, String(restarts(s)));
  assert.equal(s.told().length, 1);
  s.leg.stop();
});

test('playback: a player that plays for a moment and breaks again gets longer pauses, one that held starts afresh', async () => {
  const s = await withSound();
  const breaks = () => { const one = s.audios.at(-1)!; one.error = { code: 3 }; const play = one.play.bind(one); one.play = async () => { one.error = null; await play(); }; };
  for (let at = 0; at < 60_000; at += 300) { breaks(); await meter(s, 300 / METER_MS); }
  assert.ok(restarts(s) <= 10, String(restarts(s)));
  await meter(s, 40_000 / METER_MS); // the last one holds
  const before = restarts(s);
  breaks();
  await meter(s);
  assert.equal(restarts(s), before + 1, 'at once again');
  s.leg.stop();
});

test('playback: a stop of our own never starts the voice again – hang-up, stop, a cut, another device', async () => {
  const stops: Array<[string, (s: Sounding) => void]> = [
    ['hang-up', (s) => s.leg.hangUp()],
    ['stop', (s) => s.leg.stop()],
    ['a cut', (s) => s.control({ type: OUTPUT_CUT, on: true })],
    ['another device', (s) => { s.h.live.calls = [{ callId: CALL, rowId: 'm1', conversationId: CHAT, state: 'running', holder: 'device:dev_ava' }]; s.h.watch(); }],
  ];
  for (const [how, stop] of stops) {
    const s = await withSound();
    await meter(s, 3);
    stop(s);
    await meter(s, 200);
    assert.equal(restarts(s), 0, how);
    assert.deepEqual(s.told().filter((one) => one.type === PLAYBACK), [], how);
    if (how === 'another device') assert.deepEqual(s.e.ends, [TAKEN_OVER]);
    s.leg.stop();
  }
});

test('playback: Mute is the microphone\'s alone – the agent\'s voice plays on, and one that broke starts again', async () => {
  const s = await withSound();
  setCallMuted(true);
  try {
    await meter(s, 200);
    assert.equal(restarts(s), 0);
    s.audios[0].paused = true;
    await meter(s);
    assert.equal(restarts(s), 1);
  } finally { setCallMuted(false); s.leg.stop(); }
});

/** The next count of the output takes its time: it gives what stood when it was asked, once `come` is called. */
function slowCount(s: Sounding) {
  const peer = s.peers[0];
  const real = peer.getStats.bind(peer);
  let come = () => {};
  peer.getStats = async () => { peer.getStats = real; const then = await real(); await new Promise<void>((done) => { come = done; }); return then; };
  return async () => { come(); await settle(); };
}

test('playback: a count that comes late does not call a player heard that broke again meanwhile', async () => {
  const s = await withSound();
  s.audios[0].paused = true;
  await meter(s); // restarted at once
  const heard = () => s.told().filter((one) => one.type === PLAYBACK && one.still === false).length;
  await meter(s, SOON_MS / METER_MS - 1);
  s.audios[0].paused = true;
  await meter(s, SOON_MS / METER_MS); // and once more: from here its next restart waits longer than its next look
  assert.equal(restarts(s), 2);
  const late = slowCount(s);
  while (s.peers[0].getStats.name !== 'bound getStats') await meter(s);
  s.audios.at(-1)!.paused = true;
  await meter(s);
  await late();
  assert.equal(heard(), 0, 'it is silent');
  await meter(s, 2 * LOOK_MS / METER_MS);
  assert.equal(heard(), 1, 'restarted, and heard');
  s.leg.stop();
});

test('playback: a count that comes after a hang-up, a stop or a cut says and repairs nothing', async () => {
  const stops: Array<[string, (s: Sounding) => void]> = [
    ['hang-up', (s) => s.leg.hangUp()],
    ['stop', (s) => s.leg.stop()],
    ['a cut', (s) => s.control({ type: OUTPUT_CUT, on: true })],
  ];
  for (const [how, stop] of stops) {
    const s = await withSound();
    await s.look(false); // the first look without a new sample; the second would count as still
    const late = slowCount(s);
    await s.look(false);
    stop(s);
    await late();
    assert.equal(restarts(s), 0, how);
    assert.deepEqual(s.told().filter((one) => one.type === PLAYBACK), [], how);
    s.leg.stop();
  }
});

test('playback: a player that broke during a cut plays again once the cut ends, not before', async () => {
  const s = await withSound();
  s.control({ type: OUTPUT_CUT, on: true });
  s.audios[0].error = { code: 3 };
  await meter(s, 20);
  assert.equal(restarts(s), 0);
  s.control({ type: OUTPUT_CUT, on: false });
  await meter(s);
  assert.equal(restarts(s), 1);
  s.leg.stop();
});

test('playback: a quiet voice, a page that slept, a stop and a browser without the count are no silence', async () => {
  const s = await withSound();
  await s.look(true);
  await s.look(false, 600_000); // display off: the page did not look for ten minutes
  await s.look(true);
  s.control({ type: OUTPUT_CUT, on: true });
  for (let i = 0; i < 4; i++) await s.look(false);
  s.control({ type: OUTPUT_CUT, on: false });
  await s.look(true);
  s.peers[0].samples = undefined;
  for (let i = 0; i < 4; i++) await s.look(false);
  assert.deepEqual(s.told(), []);
  assert.equal(s.audios[0].played, 1);
  s.leg.stop();
});

test('playback: on a phone its app takes the sound back when the voice connected and when it stands still, and what it says goes to the PC', async () => {
  const asked: string[] = [];
  let say: ((state: Record<string, unknown>) => void) | undefined;
  const s = await withSound({ watch: (fn) => { say = fn; return () => { say = undefined; }; }, mend: (why) => { asked.push(why); } });
  assert.deepEqual(asked, ['connected']);
  say?.({ why: 'focus', focus: 'lost', type: 'session.closed' });
  assert.deepEqual(s.told(), [{ why: 'focus', focus: 'lost', type: PHONE_SOUND }]);
  await s.look(false);
  await s.look(false);
  assert.deepEqual(asked, ['connected', 'still']);
  await s.look(true);
  assert.deepEqual(asked, ['connected', 'still'], 'heard again: nothing to take back');
  s.leg.stop();
  assert.equal(say, undefined);
});

// ------------------------------------------------------------------ somebody speaks into the microphone (mic-voice.ts)

/** A connected leg; `hears`: what the microphone reads, every METER_MS, the voice at `voice`. `told`: how often the PC heard of it. */
async function withMic() {
  const s = await withSound();
  s.h.levels.voice = 0;
  const hears = (ms: number, mic: number, voice = 0) => {
    s.h.levels.mic = mic; s.h.levels.voice = voice;
    for (let at = 0; at < ms; at += METER_MS) { s.h.clock.now += METER_MS; s.h.tick(); }
  };
  return { ...s, hears, told: () => s.told().filter((one) => one.type === MIC_LOUD).length };
}

test('microphone: the PC hears at the first reading that somebody speaks, and again each second while they go on', async () => {
  const s = await withMic();
  s.hears(3_000, 0.05);
  assert.equal(s.told(), 0);
  s.hears(METER_MS, 0.6);
  assert.deepEqual(s.told(), 1, 'at once');
  s.hears(900, 0.6);
  assert.equal(s.told(), 1);
  s.hears(2_000, 0.6);
  assert.equal(s.told(), 3);
  s.hears(5_000, 0.1);
  assert.equal(s.told(), 3);
  s.leg.stop();
});

test('microphone: a quiet room, breath, a fan that is there all the time and a muted microphone tell nothing', async () => {
  const s = await withMic();
  s.hears(4_000, 0);
  s.hears(4_000, 0.25);
  assert.equal(s.told(), 0);
  callMuted.value = true;
  s.hears(4_000, 0.9);
  callMuted.value = false; // a fan runs in the room, and the muted time before says nothing about it
  s.hears(4_000, 0.5);
  s.hears(2_000, 0.62);
  assert.equal(s.told(), 0);
  s.hears(METER_MS, 0.8);
  assert.equal(s.told(), 1, 'and over the fan somebody speaks');
  s.leg.stop();
});

test('microphone: while the voice is heard here a loud microphone may be its echo; whoever spoke into its end is told right after it', async () => {
  const s = await withMic();
  s.hears(3_000, 0.05);
  s.hears(3_000, 0.5, 0.7);
  s.hears(150, 0.5);
  s.hears(2_000, 0.05);
  assert.equal(s.told(), 0, 'its echo ends just after it');
  s.hears(1_000, 0.6, 0.7);
  assert.equal(s.told(), 0);
  s.hears(200, 0.6);
  assert.equal(s.told(), 1);
  s.leg.hangUp();
  s.hears(2_000, 0.6);
  assert.equal(s.told(), 1, 'hung up: nothing more');
  s.leg.stop();
});

/** A page that shares this call's microphone with rooms: `quiet` is what its next word to the PC says. */
function sharingPage(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: Array<{ quiet?: true }> = [];
  const share = (callId = CALL) => keepSharing({ conversationId: CHAT, callId, ticket: 'ticket' }, undefined, async (now) => { told.push(now); return { active: true }; }, () => undefined);
  const quiet = async () => {
    const before = told.length;
    t.mock.timers.tick(1_000);
    await settle();
    assert.equal(told.length, before + 1);
    return told.at(-1)!.quiet ?? false;
  };
  return { share, quiet };
}

test('microphone: a page that shares speech with rooms says when it was quiet here for four seconds since the tap', async (t) => {
  const s = await withMic();
  const { share, quiet } = sharingPage(t);
  s.hears(5_000, 0);
  let stop = share();
  assert.equal(await quiet(), false, 'the time before the tap says nothing');
  s.hears(3_900, 0.1);
  s.hears(METER_MS, 0.6);
  s.hears(3_900, 0.1);
  assert.equal(await quiet(), false, 'a word in between');
  s.hears(9_000, 0.5);
  assert.equal(await quiet(), false, 'a fan: somebody may speak under it');
  callMuted.value = true;
  s.hears(9_000, 0);
  callMuted.value = false;
  s.hears(3_900, 0);
  assert.equal(await quiet(), false, 'muted: nobody knows what was said');
  s.h.clock.now += 1_000; // the page stood still
  s.hears(3_900, 0);
  assert.equal(await quiet(), false, 'nor here');
  s.hears(200, 0);
  assert.equal(await quiet(), true);
  s.hears(1_000, 0.6);
  assert.equal(await quiet(), true, 'once is enough');
  stop();
  stop = share('call_other');
  s.hears(5_000, 0);
  assert.equal(await quiet(), false, 'the microphone of another call');
  stop();
  s.leg.stop();
});

test('microphone: no quiet counts for sharing while another microphone is heard than the picked one, here or in another window', async (t) => {
  const { elsewhere } = storage(t);
  const s = await withMic();
  const { share, quiet } = sharingPage(t);
  const open = s.h.deps.mic;
  let opens = () => {};
  s.h.deps.mic = (constraints) => new Promise((done) => { opens = () => done(open(constraints)); });
  const picks: Record<string, () => unknown> = { here: () => s.leg.setInput('desk'), 'in another window': () => { elsewhere({ input: 'headset' }); } };
  for (const [where, pick] of Object.entries(picks)) {
    const stop = share();
    const picked = pick();
    s.hears(9_000, 0);
    assert.equal(await quiet(), false, `${where}: the old one is still heard`);
    opens();
    await picked;
    await settle();
    s.hears(3_900, 0);
    assert.equal(await quiet(), false, `${where}: the four seconds begin with the picked one`);
    s.hears(200, 0);
    assert.equal(await quiet(), true, where);
    stop();
  }
  s.leg.stop();
});
test('arrival: a leg that counts what arrives offers to say so once, and says how long ago the voice\'s sound last came', async () => {
  const s = await withSound();
  const asked = async () => { const before = s.told().length; s.control({ type: ARRIVAL }); await settle(); return s.told().slice(before); };
  assert.deepEqual(await asked(), [], 'this browser does not count it');
  s.peers[0].energy = 0;
  await s.look(true);
  await s.look(true);
  assert.deepEqual(s.told(), [], 'no sound yet: the count may not work in this browser');
  s.peers[0].energy = 0.002; // speech
  await s.look(true);
  s.peers[0].energy += 0.002;
  await s.look(true);
  assert.deepEqual(s.told(), [{ type: ARRIVAL }], 'said once');
  s.peers[0].energy += 0.000_001; // a hiss
  await s.look(true);
  await s.look(true);
  assert.deepEqual(await asked(), [{ type: ARRIVAL, ms: 2 * LOOK_MS }]);
  s.peers[0].energy += 0.002;
  s.h.clock.now += 500;
  assert.deepEqual(await asked(), [{ type: ARRIVAL, ms: 0 }], 'what came since the last look counts too');
  s.audios[0].volume = 0;
  assert.deepEqual(await asked(), [], 'turned down here: the energy says nothing');
  s.audios[0].volume = 1;
  s.control({ type: OUTPUT_CUT, on: true });
  assert.deepEqual(await asked(), [], 'cut here: nothing to say');
  s.control({ type: OUTPUT_CUT, on: false });
  await s.look(false);
  await s.look(false);
  assert.equal(s.told().at(-1)?.type, PLAYBACK);
  assert.deepEqual(await asked(), [], 'it stands still here: that is said already');
  assert.deepEqual(s.h.peer.channels[0].channel.sent, [], 'the question never reaches the provider');
  s.leg.stop();
});

test('playback: counts that each take longer than the time between two looks still say that the voice is heard again', async () => {
  const s = await withSound();
  const peer = s.peers[0];
  const real = peer.getStats.bind(peer);
  const waiting: Array<{ at: number; come: () => void }> = [];
  peer.getStats = async () => { const then = await real(); await new Promise<void>((come) => { waiting.push({ at: s.h.clock.now + 2_100, come }); }); return then; };
  s.audios[0].paused = true;
  for (let i = 0; i < 6_000 / METER_MS; i++) {
    while (waiting.length && waiting[0].at <= s.h.clock.now) waiting.shift()!.come();
    await settle();
    await meter(s);
  }
  assert.deepEqual(s.told().map((one) => one.still), [true, false]);
  assert.equal(restarts(s), 1);
  s.leg.stop();
});

test('playback: a count asked for before a restart says nothing of the restarted player', async () => {
  const s = await withSound();
  const late = slowCount(s);
  while (s.peers[0].getStats.name !== 'bound getStats') await meter(s);
  s.audios[0].paused = true;
  s.h.clock.now += METER_MS;
  s.peers[0].samples! += 2_400;
  s.h.tick(); // restarted at once, and its first count stands
  await late();
  assert.deepEqual(s.told().map((one) => one.still), [true]);
  await meter(s, SOON_MS / METER_MS);
  assert.deepEqual(s.told().map((one) => one.still), [true, false]);
  s.leg.stop();
});

test('playback: a fresh element that comes after the voice got a new connection does not play the old one', async (t) => {
  storage(t);
  rememberAudio({ output: 'speaker-2' });
  const s = await withSound();
  let there = () => {};
  const open = s.h.deps.audio;
  s.h.deps.audio = () => { const one = open(); one.setSinkId = () => new Promise<void>((done) => { there = done; }); return one; };
  while (s.audios.length < 2) await s.look(false);
  s.control({ type: VOICE_RENEW });
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(s.peers.length, 2);
  there();
  await settle();
  assert.equal(s.audios[1].srcObject, null, 'the old voice is gone');
  const voice = s.voiceOn(1);
  assert.equal(s.audios[1].srcObject, voice);
  s.leg.stop();
});

test('playback: a mouth whose player pauses for a moment stays, one that stays paused goes', async () => {
  const s = await withSound();
  await s.mouth(AVA);
  s.voiceOn(1);
  s.peers[1].samples = 0;
  s.peers[1].state('connected');
  const ticks = async (ms: number) => { for (let i = 0; i < ms / METER_MS; i++) { s.peers[1].samples! += 2_400; await meter(s); } };
  await ticks(2 * LOOK_MS);
  s.audios[1].paused = true;
  await ticks(LOOK_MS / 2);
  s.audios[1].paused = false;
  await ticks(2 * LOOK_MS);
  assert.equal(s.peers[1].closed, false);
  s.audios[1].paused = true;
  await ticks(LOOK_MS + 2 * METER_MS);
  assert.equal(s.peers[1].closed, true);
  s.leg.stop();
});

test('playback: a mouth nobody hears goes, and the runtime lets the shared voice speak for its agent', async () => {
  const s = await withSound();
  await s.mouth(AVA);
  s.voiceOn(1);
  s.peers[1].samples = 0;
  s.peers[1].state('connected');
  for (let i = 0; i < 2; i++) { s.peers[1].samples! += 48_000; await s.look(true); }
  assert.equal(s.peers[1].closed, false);
  for (let i = 0; i < 2; i++) await s.look(true);
  assert.equal(s.peers[1].closed, true);
  assert.equal(s.told().at(-1)?.type, 'session.closed');
  assert.equal(s.h.peer.closed, false);
  s.leg.stop();
});

test('2.1.114: the microphone\'s turns are followed from the leg\'s start to its end, once', async () => {
  const h = harness();
  const turns: string[] = [];
  const leg = new MediaLeg(CALL, ME, { ...h.deps, turns: (callId) => { turns.push(`on ${callId}`); return () => { turns.push('off'); }; } }, events().events);
  await leg.start();
  assert.deepEqual(turns, [`on ${CALL}`]);
  leg.stop();
  leg.stop();
  assert.deepEqual(turns, [`on ${CALL}`, 'off']);
});

test('startLive: hung up while the voice connects – the call ends once and quietly, so no other voice opens the microphone again', async () => {
  for (const step of ['the microphone', 'the answer'] as const) {
    const h = harness(step === 'the answer' ? { answer: () => new Promise(() => undefined) } : {});
    let open = () => {};
    const mic = h.deps.mic;
    if (step === 'the microphone') h.deps.mic = async (constraints) => { await new Promise<void>((resolve) => { open = resolve; }); return mic(constraints); };
    const ends: unknown[] = [];
    const start = startLive(CHAT, (reason) => { ends.push(reason); }, null, undefined, h.deps);
    await settle();
    assert.equal(realtimeChat.value, CHAT);
    stopRealtime();
    await start; // a refusal (LiveFailed) would start the free voice (call-start.ts)
    open();
    await settle();
    assert.deepEqual(h.mics.map((one) => one.stream.tracks[0].stopped), [true], `${step}: closed`);
    assert.equal(h.calls.filter((one) => one.method === 'calls.end').length, 1);
    assert.deepEqual(ends, []);
    assert.equal(realtimeChat.value, null);
  }
});

test('media leg: a renewal under way as the person hangs up – its connection closes at once, also when its answer never comes', async () => {
  let hold = false;
  const m = await withMouths({ answer: () => (hold ? new Promise<{ sdp: string }>(() => undefined) : Promise.resolve({ sdp: 'v=0\r\no=- answer' })) });
  m.h.deps.wait = () => new Promise(() => undefined); // the last words are still on their way
  hold = true;
  m.control({ type: VOICE_RENEW });
  await settle();
  assert.deepEqual(m.peers.map((peer) => peer.closed), [false, false]);
  m.leg.hangUp();
  assert.deepEqual(m.peers.map((peer) => peer.closed), [false, true], 'the old one takes the last words');
  m.leg.stop();
  assert.equal(m.peers[0].closed, true);
});

test('media leg: another microphone picked while the voice is renewed is the one the new connection carries', async () => {
  let answer = () => {};
  let hold = false;
  const m = await withMouths({ answer: async () => { if (hold) await new Promise<void>((resolve) => { answer = resolve; }); return { sdp: 'v=0\r\no=- answer' }; } });
  hold = true;
  m.control({ type: VOICE_RENEW });
  await settle();
  await m.leg.setInput('mic-2');
  const next = m.h.mics[1].stream.tracks[0];
  answer();
  await settle();
  assert.equal(m.peers[0].closed, true, 'the new connection has taken over');
  assert.deepEqual(m.peers[1].replaced, [next], 'else it would carry the old microphone, which is closed');
  assert.equal(next.stopped, false);
  m.leg.stop();
  assert.equal(next.stopped, true);
});

test('media leg: its microphone ends by itself (unplugged) – the choice is opened again, not after a hang-up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  const heard: boolean[] = []; // whether the newest microphone was already heard when the page was told of it (RoomSpeechControl ends sharing then)
  t.after(microphoneChanges.subscribe(() => { heard.push(h.peer.replaced.includes(h.mics.at(-1)!.stream.tracks[0])); }));
  const unplug = async () => { h.mics.at(-1)!.stream.tracks[0].dispatchEvent(new Event('ended')); t.mock.timers.tick(2_000); for (let round = 0; round < 10; round++) await Promise.resolve(); };
  await unplug();
  assert.equal(h.mics.length, 2);
  assert.equal(h.peer.replaced.at(-1), h.mics[1].stream.tracks[0], 'what goes out is the new one');
  await unplug();
  assert.equal(h.mics.length, 3, 'the new one is watched too');
  await leg.setInput('mic-2');
  assert.deepEqual(heard, [false, false, false, false], 'on subscribing, then before each of the three is heard');
  leg.hangUp(0);
  assert.ok(heard.length > 4);
  await unplug();
  assert.equal(h.mics.length, 4);
});

test('media leg: an ended microphone and none that opens keeps the choice; the next change of the devices brings it back', async (t) => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  const devices = new EventTarget();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices });
  t.after(() => { Reflect.deleteProperty(navigator, 'mediaDevices'); Reflect.deleteProperty(globalThis, 'localStorage'); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = async () => { t.mock.timers.tick(2_000); for (let round = 0; round < 20; round++) await Promise.resolve(); };
  rememberAudio({ input: 'headset' });
  const h = harness();
  const open = h.deps.mic;
  let none = false;
  h.deps.mic = async (constraints) => { if (none) throw new Error('NotFoundError'); return open(constraints); };
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  none = true;
  h.mics[0].stream.tracks[0].dispatchEvent(new Event('ended'));
  await run();
  assert.equal(audioChoice().input, 'headset');
  none = false;
  devices.dispatchEvent(new Event('devicechange'));
  await run();
  assert.equal(h.mics.length, 2);
  assert.equal(h.peer.replaced.at(-1), h.mics[1].stream.tracks[0]);
  leg.stop();
});

test('media leg: a microphone picked while the ended one is opened again stays', async (t) => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'localStorage'); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async () => { for (let round = 0; round < 20; round++) await Promise.resolve(); };
  rememberAudio({ input: 'headset' });
  const h = harness();
  const open = h.deps.mic;
  let refuse: ((error: Error) => void) | undefined;
  let gone = false;
  h.deps.mic = (constraints) => (gone && (constraints.deviceId as { exact?: string } | undefined)?.exact === 'headset' ? new Promise<MediaStream>((_, no) => { refuse = no; }) : open(constraints));
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  await leg.start();
  gone = true;
  h.mics[0].stream.tracks[0].dispatchEvent(new Event('ended'));
  t.mock.timers.tick(2_000);
  await flush();
  await leg.setInput('desk');
  refuse!(new Error('NotFoundError'));
  await flush();
  assert.equal(audioChoice().input, 'desk');
  assert.equal(h.peer.replaced.at(-1), h.mics[1].stream.tracks[0], 'what goes out is the picked one');
  assert.equal(h.mics.at(-1)!.stream.tracks[0].stopped, true, 'the late default is closed again');
  leg.stop();
});

for (const fails of [false, true]) {
  test(`media leg: ended timer waits for a slow microphone pick that ${fails ? 'fails' : 'succeeds'}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    const leg = new MediaLeg(CALL, ME, h.deps, events().events);
    await leg.start();
    const open = h.deps.mic;
    let attempts = 0;
    let resume!: () => void;
    h.deps.mic = async (constraints) => {
      if (++attempts === 1) {
        await new Promise<void>((done) => { resume = done; });
        if (fails) throw new Error('device busy');
      }
      return open(constraints);
    };
    h.mics[0].stream.tracks[0].dispatchEvent(new Event('ended'));
    const picked = leg.setInput(undefined);
    t.mock.timers.tick(2_000);
    assert.equal(attempts, 1, 'no duplicate open while the picked device is pending');
    resume();
    if (fails) await assert.rejects(picked, /device busy/);
    else await picked;
    for (let round = 0; round < 20; round++) await Promise.resolve();
    assert.equal(attempts, fails ? 2 : 1);
    assert.equal(h.peer.replaced.at(-1), h.mics[1].stream.tracks[0]);
    leg.stop();
  });
}

/** A leg whose microphones open only when the test says so ('' is the default one). */
function slowMics() {
  const h = harness();
  const open = h.deps.mic;
  const tries: Array<{ id: string; opens(): Promise<FakeTrack>; fails(): Promise<void> }> = [];
  h.deps.mic = (constraints) => new Promise((done, no) => {
    tries.push({
      id: (constraints.deviceId as { exact?: string } | undefined)?.exact ?? '',
      opens: async () => { const stream = await open(constraints); done(stream); await settle(); return (stream as unknown as FakeStream).tracks[0]; },
      fails: async () => { no(new Error('NotFoundError')); await settle(); },
    });
  });
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  /** The microphones asked for so far. */
  const ids = () => tries.map((one) => one.id);
  /** What goes out. */
  const sent = () => (h.peer.replaced.at(-1) ?? h.peer.added[0]) as FakeTrack;
  /** A call that stands on the microphone `id`. */
  const stands = async (id = '') => { rememberAudio({ input: id }); const up = leg.start(); await settle(); const track = await tries[0].opens(); await up; return track; };
  return { h, leg, tries, ids, sent, stands };
}
const chosen = () => choiceNow().input;
const NOT_OPEN = /NotFoundError/;

test('media leg: a microphone picked while the first one opens takes over right after it; of two picks the last', async () => {
  for (const picks of [['desk'], ['headset', 'desk']]) {
    rememberAudio({ input: undefined });
    const { leg, tries, ids, sent } = slowMics();
    const up = leg.start();
    await settle();
    const picked = Promise.all(picks.map((one) => leg.setInput(one)));
    const first = await tries[0].opens();
    await up;
    assert.deepEqual(ids(), ['', 'desk'], 'one that was replaced before it could open stays closed');
    assert.equal(sent(), first, 'the call stands on the first one meanwhile');
    const desk = await tries[1].opens();
    await picked;
    assert.deepEqual([sent(), first.stopped, desk.stopped, chosen()], [desk, true, false, 'desk']);
    leg.stop();
    assert.equal(desk.stopped, true);
  }
});

test('media leg: a pick while the speaker is being set holds too, and so does a speaker picked while the microphone opens', async () => {
  const { h, leg, tries, ids, sent } = slowMics();
  const sinks: string[] = [];
  let set = () => {};
  h.audio.setSinkId = (id) => { sinks.push(id); return new Promise<void>((done) => { set = done; }); };
  const up = leg.start();
  await settle();
  await leg.setOutput('cable');
  await tries[0].opens();
  assert.deepEqual(sinks, ['cable']);
  const picked = leg.setInput('desk');
  await settle();
  assert.deepEqual([ids(), h.peer.added], [[''], []], 'no line yet it could go on');
  set();
  await settle();
  const desk = await tries[1].opens();
  await Promise.all([up, picked]);
  assert.equal(sent(), desk);
  leg.stop();
});

test('media leg: a microphone that does not open gives the choice back to the one in use, also when it was picked before the call stood', async () => {
  const early = slowMics();
  const up = early.leg.start();
  await settle();
  const refused = assert.rejects(early.leg.setInput('desk'), NOT_OPEN);
  const first = await early.tries[0].opens();
  await early.tries[1].fails();
  await Promise.all([up, refused]);
  assert.deepEqual([chosen(), early.sent(), first.stopped], [undefined, first, false], 'the call goes on with the first one');
  early.leg.stop();

  const later = slowMics();
  const headset = await later.stands('headset');
  const again = assert.rejects(later.leg.setInput('desk'), NOT_OPEN);
  assert.equal(chosen(), 'desk');
  await later.tries[1].fails();
  await again;
  assert.deepEqual([chosen(), later.sent(), headset.stopped], ['headset', headset, false]);
  later.leg.stop();
});

test('media leg: picks that cross leave the choice with the microphone that is in use at the end', async () => {
  const one = slowMics();
  const headset = await one.stands('headset');
  const slow = one.leg.setInput('desk');
  const refused = assert.rejects(one.leg.setInput('gone'), NOT_OPEN);
  await one.tries[2].fails();
  await refused;
  assert.equal(chosen(), 'headset');
  const desk = await one.tries[1].opens();
  await slow;
  assert.deepEqual([chosen(), one.sent(), desk.stopped], ['headset', headset, true], 'the older pick no longer counts');
  one.leg.stop();

  const two = slowMics();
  await two.stands('headset');
  const { swaps, sender } = slowSender(two.h.peer);
  const taken = two.leg.setInput('desk');
  const next = await two.tries[1].opens(); // on its way to the line, when the next one is picked
  const missing = assert.rejects(two.leg.setInput('gone'), NOT_OPEN);
  swaps[0].done();
  await taken;
  assert.equal(chosen(), 'gone', 'that one still opens');
  await two.tries[2].fails();
  await missing;
  assert.deepEqual([chosen(), sender.track, next.stopped], ['desk', next, false]);
  two.leg.stop();
});

test('media leg: a microphone picked again while its first pick still opens: the last pick alone counts', async () => {
  for (const opens of [true, false]) {
    const { leg, tries, sent, stands } = slowMics();
    const headset = await stands('headset');
    const older = leg.setInput('desk');
    const ended = opens ? older : assert.rejects(older, NOT_OPEN);
    const between = leg.setInput('camera');
    const last = leg.setInput('desk');
    if (opens) assert.equal((await tries[1].opens()).stopped, true); else await tries[1].fails();
    await ended;
    assert.deepEqual([chosen(), sent(), headset.stopped], ['desk', headset, false], 'the last one still opens');
    const desk = await tries[3].opens();
    assert.equal((await tries[2].opens()).stopped, true);
    await Promise.all([between, last]);
    assert.deepEqual([chosen(), sent(), headset.stopped, desk.stopped], ['desk', desk, true, false]);
    leg.stop();
  }
});

test('media leg: a hang-up while a picked microphone opens keeps the pick for the next call', async () => {
  for (const opens of [true, false]) {
    const { leg, tries, stands } = slowMics();
    await stands();
    const picked = leg.setInput('desk');
    const ended = opens ? picked : assert.rejects(picked, NOT_OPEN);
    leg.stop();
    if (opens) assert.equal((await tries[1].opens()).stopped, true); else await tries[1].fails();
    await ended;
    assert.equal(chosen(), 'desk');
    await leg.setInput('headset');
    assert.deepEqual([chosen(), tries.length], ['headset', 2], 'one picked after the hang-up opens nothing');
    rememberAudio({ input: undefined });
  }
  for (const next of ['cable', 'desk']) {
    const old = slowMics();
    await old.stands();
    const slow = old.leg.setInput('desk');
    const refused = assert.rejects(old.leg.setInput('gone'), NOT_OPEN);
    await old.tries[2].fails();
    await refused;
    old.leg.stop();
    rememberAudio({ input: next }); // chosen for the next call
    assert.equal((await old.tries[1].opens()).stopped, true);
    await slow;
    assert.equal(chosen(), next, 'a pick from before the hang-up says nothing about the choice any more');
    rememberAudio({ input: undefined });
  }

  const { leg, tries, ids } = slowMics();
  const up = assert.rejects(leg.start(), /ended while it started/);
  await settle();
  const picked = leg.setInput('desk');
  leg.stop();
  await Promise.all([up, picked]); // the picker is told, though that microphone never opens
  assert.equal((await tries[0].opens()).stopped, true);
  assert.deepEqual([chosen(), ids()], ['desk', ['']]);

  const late = slowMics();
  const lost = assert.rejects(late.leg.start(), /ended while it started/);
  await settle();
  late.leg.stop();
  await late.tries[0].fails();
  await lost;
  assert.deepEqual([chosen(), late.ids()], ['desk', ['desk']], 'no other one is tried any more');
});

test('media leg: the first microphone is the chosen one, else the default – that forgets the choice, but no newer pick', async () => {
  const start = async () => { rememberAudio({ input: 'gone' }); const one = slowMics(); const up = one.leg.start(); up.catch(() => undefined); await settle(); assert.deepEqual(one.ids(), ['gone']); return { ...one, up }; };
  const fell = await start();
  await fell.tries[0].fails();
  assert.equal(chosen(), 'gone', 'nothing is in use yet');
  await fell.tries[1].opens();
  await fell.up;
  assert.deepEqual([fell.ids(), chosen()], [['gone', ''], undefined]);
  fell.leg.stop();

  const none = await start();
  await none.tries[0].fails();
  await none.tries[1].fails();
  await assert.rejects(none.up, NOT_OPEN);
  assert.equal(chosen(), 'gone');
  none.leg.stop();

  const newer = await start();
  const picked = newer.leg.setInput('desk');
  await newer.tries[0].fails();
  await newer.tries[1].opens();
  assert.equal(chosen(), 'desk');
  const desk = await newer.tries[2].opens();
  await Promise.all([newer.up, picked]);
  assert.deepEqual([newer.ids(), chosen(), newer.sent()], [['gone', '', 'desk'], 'desk', desk]);
  newer.leg.stop();
});

test('media leg: a pick that fails while the ended microphone is opened again leaves the call with a microphone', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { leg, tries, ids, sent, stands } = slowMics();
  const headset = await stands('headset');
  headset.dispatchEvent(new Event('ended'));
  t.mock.timers.tick(2_000);
  await settle();
  assert.deepEqual(ids(), ['headset', 'headset']);
  const refused = assert.rejects(leg.setInput('desk'), NOT_OPEN);
  assert.equal((await tries[1].opens()).stopped, true, 'a pick is under way');
  await tries[2].fails();
  await refused;
  assert.deepEqual(ids(), ['headset', 'headset', 'desk', 'headset']);
  const back = await tries[3].opens();
  assert.deepEqual([sent(), back.stopped, chosen()], [back, false, 'headset']);
  leg.stop();
});

test('media leg: a microphone chosen again in another window while its first pick here still opens is not taken back', async (t) => {
  const { elsewhere } = storage(t);
  const { h, leg, tries, ids, sent, stands } = slowMics();
  t.after(() => leg.stop());
  await stands('headset');
  const first = leg.setInput('desk');
  const second = leg.setInput('camera');
  await tries[2].opens();
  await second;
  elsewhere({ input: 'desk' });
  const late = await tries[1].opens(); // before this window looked at the new choice
  await first;
  assert.deepEqual([late.stopped, chosen()], [true, 'desk'], 'the old try closes, the newer choice stays');
  h.tick();
  assert.deepEqual(ids().slice(3), ['desk']);
  const desk = await tries[3].opens();
  assert.equal(sent(), desk);
});

test('media leg: a speaker picked in another window takes over here too; one that is gone gives way to the default and forgets no newer pick', async (t) => {
  const { elsewhere } = storage(t);
  rememberAudio({ output: 'desk' });
  const h = harness();
  const leg = new MediaLeg(CALL, ME, h.deps, events().events);
  t.after(() => leg.stop());
  await leg.start();
  const asked: string[] = [];
  let refuse: (() => void) | undefined;
  h.audio.setSinkId = (id) => { asked.push(id); return id === 'gone' ? new Promise((_, no) => { refuse = () => no(new Error('NotFoundError')); }) : Promise.resolve(); };
  const look = async () => { h.tick(); await settle(); };
  await look();
  assert.deepEqual(asked, [], 'it is there already');
  elsewhere({ output: 'headset' });
  await look();
  await look();
  assert.deepEqual(asked, ['headset'], 'once');
  elsewhere({ output: 'gone' });
  await look();
  refuse?.();
  await settle();
  assert.equal(choiceNow().output, undefined);
  await look();
  assert.deepEqual(asked.splice(0), ['headset', 'gone', ''], 'the default');
  elsewhere({ output: 'gone' });
  await look();
  elsewhere({ output: 'headset' });
  refuse?.();
  await settle();
  assert.equal(choiceNow().output, 'headset', 'a late refusal forgets its own speaker only');
  await look();
  assert.deepEqual(asked, ['gone', 'headset']);
});

test('media leg: a microphone picked in another window takes over here once; one that does not open gives the choice back there too', async (t) => {
  const { kept, elsewhere } = storage(t);
  const { h, leg, tries, ids, sent, stands } = slowMics();
  const first = await stands();
  elsewhere({ input: 'desk' });
  h.tick();
  h.tick();
  assert.deepEqual(ids(), ['', 'desk']);
  const desk = await tries[1].opens();
  assert.deepEqual([sent(), first.stopped, desk.stopped], [desk, true, false]);
  elsewhere({ input: 'gone' });
  h.tick();
  await tries[2].fails();
  h.tick();
  assert.deepEqual([ids(), JSON.parse(kept.get(AUDIO_KEY)!), sent()], [['', 'desk', 'gone'], { input: 'desk' }, desk]);
  leg.hangUp(0);
  elsewhere({ input: 'headset' });
  h.tick();
  assert.equal(tries.length, 3, 'hung up: nothing opens any more');
  leg.stop();
});

test('media leg: another window picks again while the pick before still opens: the last one holds, in every window', async (t) => {
  const { kept, elsewhere } = storage(t);
  const { h, leg, tries, ids, sent, stands } = slowMics();
  t.after(() => leg.stop());
  const remembered = () => JSON.parse(kept.get(AUDIO_KEY)!) as unknown;
  const headset = await stands('headset');
  elsewhere({ input: 'desk' });
  h.tick();
  elsewhere({ input: 'headset' });
  const desk = await tries[1].opens();
  h.tick();
  assert.deepEqual([ids(), remembered(), sent(), headset.stopped, desk.stopped], [['headset', 'desk'], { input: 'headset' }, headset, false, true], 'back to the one in use');

  elsewhere({ input: 'desk' });
  h.tick();
  elsewhere({ input: 'camera' });
  await tries[2].fails();
  assert.deepEqual(remembered(), { input: 'camera' }, 'a refusal takes back its own pick alone');
  h.tick();
  assert.deepEqual(ids(), ['headset', 'desk', 'desk', 'camera']);
  const camera = await tries[3].opens();
  assert.deepEqual([remembered(), sent(), headset.stopped, camera.stopped], [{ input: 'camera' }, camera, true, false]);
});

test('media leg: a microphone that ends before the call has a line for it is opened again once there is one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rememberAudio({ output: 'cable' });
  const { h, leg, tries, ids, sent } = slowMics();
  let set = () => {};
  h.audio.setSinkId = () => new Promise<void>((done) => { set = done; });
  const up = leg.start();
  await settle();
  const first = await tries[0].opens();
  first.dispatchEvent(new Event('ended'));
  t.mock.timers.tick(2_000);
  await settle();
  assert.deepEqual([ids(), h.peer.added], [[''], []], 'the speaker is still being set');
  set();
  await up;
  await settle();
  assert.deepEqual(ids(), ['', '']);
  const next = await tries[1].opens();
  assert.deepEqual([sent(), first.stopped, next.stopped], [next, true, false]);
  leg.stop();
});
