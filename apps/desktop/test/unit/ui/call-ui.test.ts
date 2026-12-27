// Realtime voice on this device (ui/chat/call/realtime-call.ts – microphone at 24 kHz in 100 ms pieces, answer
// audio played in order, the person talking over it stops playback and reports what was heard, the session ending
// ends it) and the 24 kHz PCM helpers.
// Owns: these assertions only. Never: a real microphone, speaker, audio context or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RealtimePull } from '../../../src/shared/model/call.ts';
import { fallbackLine } from '../../../src/shared/model/voice-line.ts';
import { liveCalls } from '../../../src/ui/chat/call/call-notices.ts';
import { recordingEnd } from '../../../src/ui/meeting/recording-end.ts';
import { RealtimeCall } from '../../../src/ui/chat/call/realtime-call.ts';
import type { RealtimeDeps } from '../../../src/ui/chat/call/realtime-call.ts';
import { Pcm16Encoder } from '../../../src/ui/lib/pcm.ts';
import { pcm16Samples } from '../../../src/shared/voice/wav.ts';

const CHAT = 'ch_callui00001';

class FakeSource { buffer: { duration: number } | null = null; started?: number; stopped = false; onended: (() => void) | null = null; connect() {} start(at: number) { this.started = at; } stop() { this.stopped = true; } }
class FakeOutput {
  currentTime = 0;
  sources: FakeSource[] = [];
  destination = {};
  createBuffer(_channels: number, length: number, rate: number) { const data = new Float32Array(length); return { duration: length / rate, getChannelData: () => data }; }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source; }
  async close() {}
}

test('realtime voice: 100 ms pieces at 24 kHz go out, answers play in order, talking over them stops playback', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const pulls: Array<(pull: RealtimePull) => void> = [];
  let onSamples: ((samples: Float32Array, rate: number) => void) | undefined;
  const output = new FakeOutput();
  let micClosed = false;
  const deps: RealtimeDeps = {
    call: (async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'calls.realtimeOpen') return { sessionId: 'rts_1', model: 'gpt-realtime', agentId: 'ag_ava' };
      if (method === 'calls.realtimePull') return new Promise((resolve) => pulls.push(resolve));
      return { ok: true };
    }) as RealtimeDeps['call'],
    openMicrophone: async (listener) => { onSamples = listener; return { stream: {} as MediaStream, close: () => { micClosed = true; } }; },
    newOutput: () => output as unknown as AudioContext,
  };
  const ended: Array<string | undefined> = [];
  const session = new RealtimeCall(CHAT, deps);
  await session.start((reason) => ended.push(reason));
  assert.deepEqual(calls[0], { method: 'calls.realtimeOpen', params: { conversationId: CHAT } });
  onSamples!(new Float32Array(4800).fill(0.5), 48_000); // 100 ms at 48 kHz → 2400 samples at 24 kHz = 4800 bytes
  const sent = calls.filter((entry) => entry.method === 'calls.realtimeSend');
  assert.equal(sent.length, 1);
  assert.equal(atob(String(sent[0].params.audio)).length, 4800);

  const pcm = new Pcm16Encoder(24_000, 24_000).push(new Float32Array(2400).fill(0.25));
  const audio = btoa(String.fromCharCode(...pcm));
  pulls.shift()!({ events: [{ seq: 1, type: 'speaking' }, { seq: 2, type: 'audio', data: audio }, { seq: 3, type: 'audio', data: audio }], next: 3 });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(output.sources.map((source) => source.started), [0, 0.1], 'gap-free, in order');
  assert.deepEqual(calls.filter((entry) => entry.method === 'calls.realtimePull').map((entry) => entry.params.after), [0, 3]);
  output.currentTime = 0.05;
  pulls.shift()!({ events: [{ seq: 4, type: 'interrupted' }], next: 4 });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(output.sources.every((source) => source.stopped));
  assert.deepEqual(calls.find((entry) => entry.method === 'calls.realtimeInterrupt')?.params, { sessionId: 'rts_1', playedMs: 50 });
  pulls.shift()!({ events: [], next: 4, closed: 'The call ended.' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(ended, ['The call ended.']);
  assert.equal(micClosed, true);
  assert.ok(!calls.some((entry) => entry.method === 'calls.realtimeClose'), 'the session is over on the PC already; a goodbye is for a person who leaves');
});

test('pcm helpers: 24 kHz encoding and decoding round-trip', () => {
  const bytes = new Pcm16Encoder(48_000, 24_000).push(new Float32Array([0, 0, 0.5, 0.5, -0.5, -0.5]));
  assert.equal(bytes.length, 6);
  assert.deepEqual([...pcm16Samples(bytes)].map((value) => Math.round(value * 100) / 100), [0, 0.5, -0.5]);
});

for (const late of [false, true]) test('End waits for the recorded tail, never for a new call: ' + (late ? 'late open' : 'running voice'), async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = () => new Promise<void>((done) => setImmediate(done));
  const sent: string[] = [];
  let open!: () => void;
  let micClosed = false;
  const deps: RealtimeDeps = {
    call: (async (method: string, params: { sessionId?: string; piece?: number; id?: string }) => {
      if (method === 'calls.realtimeOpen') {
        if (late) await new Promise<void>((done) => { open = done; });
        return { sessionId: 'old' };
      }
      if (method === 'calls.realtimePull') return new Promise(() => {});
      if (method === 'calls.realtimeClose') sent.push('close ' + params.sessionId);
      if (method === 'calls.recordAudio') {
        sent.push('piece ' + params.piece);
        if (sent.length === 1) return new Promise(() => {}); // lost answer
      }
      if (method === 'calls.recordStop') sent.push('stop ' + params.id);
      return { ok: true };
    }) as RealtimeDeps['call'],
    openMicrophone: async () => ({ stream: {} as MediaStream, close: () => { micClosed = true; } }),
    newOutput: () => new FakeOutput() as unknown as AudioContext,
  };
  const page = { call: deps.call, end: async () => 4000, close() {}, ended() {}, tellEnd: (error: unknown) => { throw error; } };
  const before = liveCalls.peek();
  t.after(() => { Object.assign(liveCalls, { value: before }); });
  Object.assign(liveCalls, { value: [{ conversationId: CHAT, callId: 'first', state: 'running' }] });
  const session = new RealtimeCall(CHAT, deps, null, late ? 'first' : undefined);
  const started = session.start(() => {});
  if (!late) await started;
  const old = recordingEnd('first', 'old', true, page);
  old.feed.sound(async () => Uint8Array.of(1));
  old.feed.sound(async () => Uint8Array.of(2));
  await flush();
  t.mock.timers.tick(4000);
  session.stop();
  if (!late) assert.ok(micClosed, 'microphone closed at the tap');
  Object.assign(liveCalls, { value: [{ conversationId: CHAT, callId: 'second', state: 'running' }] });
  const next = recordingEnd('second', 'new', true, page);
  if (late) { open(); await started; }
  await flush();
  assert.deepEqual(sent, ['piece 1']);
  t.mock.timers.tick(1000);
  await flush();
  assert.deepEqual(sent, ['piece 1', 'piece 1', 'piece 2', 'stop old', 'close old']);
  await next.finish(false);
  assert.equal(sent.at(-1), 'stop new');
});

for (const [what, answer, told] of [
  ['the provider ends the session', async () => ({ events: [], next: 0, closed: 'Realtime voice ends after an hour. Turn it on again to go on.' }), 'Realtime voice ends after an hour. Turn it on again to go on.'],
  ['the connection loses its poll', async () => { throw new Error('The connection to the PC broke.'); }, fallbackLine('ended')],
] as const) test('7.1.36: a voice that stops by itself leaves the call and its recording alone: ' + what, async (t) => {
  const flush = () => new Promise<void>((done) => setImmediate(done));
  const sent: string[] = [];
  let poll!: (pull: Promise<RealtimePull>) => void;
  let micClosed = false;
  const deps: RealtimeDeps = {
    call: (async (method: string, params: { id?: string }) => {
      if (method === 'calls.realtimeOpen') return { sessionId: 'old' };
      if (method === 'calls.realtimePull') return new Promise<RealtimePull>((done) => { poll = done; });
      if (method !== 'calls.voiceSound') sent.push([method, params.id].filter(Boolean).join(' ')); // how the sound output stands (voice-out.ts) is a line for the log, no goodbye
      return { ok: true };
    }) as RealtimeDeps['call'],
    openMicrophone: async () => ({ stream: {} as MediaStream, close: () => { micClosed = true; } }),
    newOutput: () => new FakeOutput() as unknown as AudioContext,
  };
  const before = liveCalls.peek();
  t.after(() => { Object.assign(liveCalls, { value: before }); });
  Object.assign(liveCalls, { value: [{ conversationId: CHAT, callId: 'first', state: 'running' }] });
  const recording = recordingEnd('first', 'rec', true, { call: deps.call, end: async () => 0, close() {}, ended() {}, tellEnd: (error: unknown) => { throw error; } });
  const ended: Array<string | undefined> = [];
  const session = new RealtimeCall(CHAT, deps);
  await session.start((reason) => ended.push(reason));
  await flush();
  poll(answer());
  await flush();
  await flush();
  assert.deepEqual([ended, micClosed], [[told], true], 'this voice is over');
  session.stop(); // what may still stop it later is no goodbye either
  await flush();
  assert.deepEqual(sent, [], 'the call goes on in another voice (call-start.ts goOn), and the recording with it');
  await recording.finish(false);
  assert.deepEqual(sent, ['calls.recordStop rec']);
});
