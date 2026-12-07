// Calls rebuilt P4b: this device's media leg for a WebRTC voice (ui/chat/call/media-leg.ts) – the offer goes to the
// runtime and the answer comes back, Mute disables the track, a stop (calls.voiceControl 'autark.output_cut') mutes the
// voice here and nothing else reaches the provider unasked, the meters drive the phase, a lost connection, a call that
// ended or moved ends the leg – plus realtime-call.ts startLive (the call card's state, End ends the call, a failure
// carries the call it opened) and the remembered device choice (audio-devices.ts).
// Owns: these assertions only. Never: a real microphone, peer connection, speaker or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAKEN_OVER, type LiveCall } from '../../../src/shared/model/call.ts';
import { AUDIO_KEY, audioChoice, inputConstraints, rememberAudio, type ChoiceStore } from '../../../src/ui/chat/call/audio-devices.ts';
import { VOICE_ENDED, VOICE_RENEW } from '../../../src/shared/model/call-live.ts';
import { MediaLeg, OUTPUT_CUT, type LegAudio, type LegChannel, type LegPeer, type MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { callMuted, setCallMuted } from '../../../src/ui/chat/call/mute.ts';
import { LiveFailed, realtimeChat, realtimePhase, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';

const CHAT = 'ch_medialeg001';
const CALL = 'call_leg_1';
const ME = 'device:dev_ben';

class FakeTrack { kind = 'audio'; enabled = true; stopped = false; stop() { this.stopped = true; } }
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
  addTrack(track: MediaStreamTrack) { this.added.push(track); return {}; }
  createDataChannel(label: string) { const channel = new FakeChannel(); this.channels.push({ label, channel }); return channel; }
  async createOffer() { return { type: 'offer', sdp: 'v=0\r\no=- offer' }; }
  async setLocalDescription(description: { type: string; sdp?: string }) { this.localDescription = { sdp: description.sdp ?? '' }; }
  async setRemoteDescription(description: { type: 'answer'; sdp: string }) { this.remote = description; }
  close() { this.closed = true; }
  state(next: string) { this.connectionState = next; this.onconnectionstatechange?.(); }
}
class FakeAudio implements LegAudio { srcObject: MediaStream | null = null; muted = false; autoplay = false; played = 0; sink?: string; async play() { this.played++; } pause() {} async setSinkId(id: string) { this.sink = id; } }

function harness(options: { answer?: () => Promise<{ sdp: string }> } = {}) {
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
      if (method === 'calls.start') return { callId: CALL, holder: ME, voice: { engine: 'codex-live', transport: 'webrtc', offer: { id: 'codex-live', model: 'gpt-realtime', label: 'ChatGPT Live · your plan', paid: 'plan', available: true } } };
      if (method === 'calls.voiceOffer') return options.answer ? options.answer() : { sdp: 'v=0\r\no=- answer' };
      return { ok: true };
    }) as MediaLegDeps['call'],
    on: ((event: string, fn: (data: unknown) => void) => { listeners.set(event, fn); return () => listeners.delete(event); }) as MediaLegDeps['on'],
    peer: () => peer,
    mic: async (constraints) => { const stream = new FakeStream(); mics.push({ constraints, stream }); return stream as unknown as MediaStream; },
    audio: () => audio,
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
  assert.deepEqual(e.phases, ['listening']);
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

test('media leg: the runtime says the live voice ended – the leg ends with that reason and nothing goes to the provider', async () => {
  const h = harness();
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  const channel = h.peer.channels[0].channel;
  h.listeners.get('calls.voiceControl')!({ callId: CALL, event: { type: VOICE_ENDED, reason: 'The live voice ended – using the free voice' } });
  assert.deepEqual(e.ends, ['The live voice ended – using the free voice']);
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
  h.levels.voice = 0.6;
  h.tick();
  assert.equal(e.phases.at(-1), 'speaking');
  h.levels.voice = 0;
  h.clock.now += 300;
  h.tick();
  assert.equal(e.phases.at(-1), 'speaking', 'a short pause is still the answer');
  h.clock.now += 400;
  h.tick();
  assert.equal(e.phases.at(-1), 'listening');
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
    assert.deepEqual(e.ends, ['The live voice connection was lost.']);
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

test('media leg: a mute voice (autark.voice_renew) – a fresh connection on the same mic offers again, takes over, the old one closes without ending the leg', async () => {
  const h = harness();
  const peers: FakePeer[] = [];
  h.deps.peer = () => { const one = peers.length ? new FakePeer() : h.peer; peers.push(one); return one; };
  const e = events();
  const leg = new MediaLeg(CALL, ME, h.deps, e.events);
  await leg.start();
  h.peer.state('connected');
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
  const remote = new FakeStream();
  fresh.ontrack?.({ track: remote.tracks[0] as unknown as MediaStreamTrack, streams: [remote as unknown as MediaStream] });
  assert.equal(h.audio.srcObject, remote, 'the new voice plays');
  fresh.state('failed');
  assert.equal(e.ends.length, 1, 'the new connection is the leg now');
  leg.stop();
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
