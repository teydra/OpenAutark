// 7.1.33: a call notices by itself that its microphone gives no sound – from the start or later –, opens it again in the same
// call, and says so on the screen when that does not help (src/ui/chat/call/call-microphone.ts over lib/live-microphone.ts,
// call-sound.ts microphoneSilent, call-phase.ts). Asserted on the two voices that send blocks: the realtime voice
// (chat/call/realtime-call.ts) and the chat's voice conversation (composer/conversation-audio.ts). When a microphone counts as
// dead, and how often it is opened again, is asserted in live-microphone.test.ts.
// Owns: these assertions only. Never: a real microphone, audio graph, runtime or wait (the clock is node:test's).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { callPhaseOf } from '../../../src/ui/chat/call/call-phase.ts';
import * as callSound from '../../../src/ui/chat/call/call-sound.ts';
import { setCallMuted } from '../../../src/ui/chat/call/mute.ts';
import { realtimePhase, startRealtime, stopRealtime, type RealtimeDeps } from '../../../src/ui/chat/call/realtime-call.ts';
import { ConversationCapture } from '../../../src/ui/chat/composer/conversation-audio.ts';
import type { SampleListener } from '../../../src/ui/lib/microphone.ts';

const CHAT = 'ch_callmic001';
/** What an opened microphone gives: sound, digital silence, or no blocks at all; 'refused': it does not open. */
type Kind = 'sound' | 'zeros' | 'nothing' | 'refused';
interface Fake { kind: Kind; rate: number; closed: number; stream: MediaStream; echoAsked: number; listener: SampleListener }

const mics: Fake[] = [];
/** The kinds in the order the microphone is opened (the last repeats). */
let kinds: Kind[] = ['sound'];
let rates: number[] = [48_000];
let asked = 0;
let hold: Promise<void> | null = null;

const openMicrophone: RealtimeDeps['openMicrophone'] = async (listener) => {
  const at = asked++;
  if (hold && at > 0) await hold;
  const kind = kinds[Math.min(at, kinds.length - 1)]!;
  if (kind === 'refused') throw Object.assign(new Error('Could not start audio source'), { name: 'NotReadableError' });
  const mic: Fake = { kind, rate: rates[Math.min(at, rates.length - 1)]!, closed: 0, stream: null as unknown as MediaStream, echoAsked: 0, listener };
  mic.stream = { getAudioTracks: () => { mic.echoAsked++; return []; } } as unknown as MediaStream;
  mics.push(mic);
  return { stream: mic.stream, close: () => { mic.closed++; } };
};

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
const openNow = () => mics.filter((mic) => !mic.closed);

/** Lets `ms` pass in steps of one block (32 ms); every open microphone delivers what its kind gives. */
async function pass(ms: number): Promise<void> {
  for (let at = 0; at < ms; at += 32) {
    mock.timers.tick(32);
    for (const mic of openNow()) if (mic.kind !== 'nothing') mic.listener(new Float32Array(mic.rate * 0.032).fill(mic.kind === 'sound' ? 0.1 : 0), mic.rate);
    await settle();
  }
}

function setUp(...next: Kind[]): void {
  mics.length = 0;
  asked = 0;
  kinds = next;
  rates = [48_000];
  hold = null;
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 16; SM-S918B) AutarkAndroid/1.1.2' });
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  mock.method(console, 'warn', () => undefined);
}

let capture: ConversationCapture | null = null;
afterEach(() => { stopRealtime(); capture?.close(); capture = null; setCallMuted(false); mock.timers.reset(); mock.restoreAll(); });

/** The realtime voice up in CHAT; `bytes`: how much PCM reached the PC; `heard`: samples of the fake's 0.1 signal, not silence. */
async function realtime(): Promise<{ bytes(): number; heard(): number }> {
  let bytes = 0;
  let heard = 0;
  await startRealtime(CHAT, () => undefined, {
    call: (async (method: string, params: { audio?: string }) => {
      if (method === 'calls.realtimeOpen') return { sessionId: 'rts_1', model: 'gpt-realtime', agentId: 'ag_ava' };
      if (method === 'calls.realtimePull') return new Promise(() => undefined);
      if (method === 'calls.realtimeSend') {
        const pcm = Buffer.from(params.audio!, 'base64');
        bytes += pcm.length;
        for (let i = 0; i < pcm.length; i += 2) {
          if (Math.abs(pcm.readInt16LE(i) - 3277) <= 2) heard++;
        }
      }
      return { ok: true };
    }) as unknown as RealtimeDeps['call'],
    openMicrophone,
    newOutput: () => ({ currentTime: 0, destination: {}, close: async () => undefined }) as unknown as AudioContext,
  });
  assert.equal(realtimePhase.value, 'listening');
  return { bytes: () => bytes, heard: () => heard };
}

test('realtime voice: a microphone that gives no sound is opened again in the same call, and the person is heard; the recorder gets the new one', async () => {
  for (const dead of ['nothing', 'zeros'] as const) {
    setUp(dead, 'sound');
    const voice = await realtime();
    assert.equal(callSound.callMicrophone.peek(), mics[0]!.stream, dead);
    await pass(1_500);
    assert.equal(asked, 2, `${dead}: opened once more, without a tap`);
    assert.deepEqual(openNow(), [mics[1]], `${dead}: the dead one is closed`);
    assert.equal(callSound.callMicrophone.peek(), mics[1]!.stream, dead);
    assert.ok(voice.heard() >= 2_400, `${dead}: at least 100 ms of the new microphone reached the PC, not just silent packets`);
    stopRealtime();
    assert.deepEqual([openNow().length, callSound.callMicrophone.peek()], [0, null], `${dead}: hung up`);
    mock.timers.reset();
    mock.restoreAll();
  }
});

test('realtime voice: a microphone that stops in the middle is opened again, and one with another rate is sent at its own pace', async () => {
  setUp('sound');
  rates = [48_000, 24_000];
  const voice = await realtime();
  await pass(960);
  assert.equal(asked, 1);
  mics[0]!.kind = 'nothing';
  await pass(1_500);
  assert.equal(asked, 2);
  const before = voice.bytes();
  await pass(3_200);
  const second = (voice.bytes() - before) / 3.2;
  assert.ok(Math.abs(second - 48_000) < 2_400, `24 kHz, 16 bit: 48000 bytes a second (${second})`);
});

test('the screens say it when the microphone stays silent although it was opened again, never while it is muted, and take it back with the first sound', async () => {
  setUp('nothing', 'nothing', 'nothing', 'sound');
  await realtime();
  await pass(1_500);
  assert.equal(asked, 2);
  assert.equal(callPhaseOf(CHAT, false), 'listening', 'opened again once: not a word yet');
  await pass(2_500);
  assert.equal(callPhaseOf(CHAT, false), 'deaf');
  assert.equal(callPhaseOf(CHAT, true), 'speaking', 'the answer still plays');
  setCallMuted(true);
  assert.equal(callPhaseOf(CHAT, false), 'listening', 'muted: nobody waits for the voice');
  setCallMuted(false);
  await pass(3_000);
  assert.equal(asked, 4);
  assert.equal(callPhaseOf(CHAT, false), 'listening', 'heard again');
});

test('a microphone that is refused when it is opened again is said, too, and asked for until it is there', async () => {
  setUp('nothing', 'refused', 'refused', 'sound');
  await realtime();
  await pass(1_500);
  assert.equal(callPhaseOf(CHAT, false), 'deaf');
  assert.equal(callSound.callMicrophone.peek(), null, 'none is open');
  await pass(8_000);
  assert.equal(callPhaseOf(CHAT, false), 'listening');
  assert.equal(callSound.callMicrophone.peek(), mics.at(-1)!.stream);
});

test('hung up with a silent microphone: nothing is opened any more, and the next call begins without the word', async () => {
  setUp('nothing');
  await realtime();
  await pass(4_000);
  assert.equal(callPhaseOf(CHAT, false), 'deaf');
  stopRealtime();
  const before = asked;
  await pass(30_000);
  assert.deepEqual([asked, openNow().length], [before, 0]);
  await realtime();
  assert.equal(callPhaseOf(CHAT, false), 'listening');
});

test('hung up while the microphone opens again: that one closes as soon as it is there and is never the call\'s', async () => {
  setUp('nothing', 'sound');
  const gate = Promise.withResolvers<void>();
  hold = gate.promise;
  await realtime();
  await pass(1_500);
  assert.equal(asked, 2, 'the second opening is under way');
  assert.equal(callSound.callMicrophone.peek(), null, 'the closed one is no longer the call\'s');
  stopRealtime();
  gate.resolve();
  await settle();
  assert.deepEqual(mics.map((mic) => mic.closed), [1, 1]);
  assert.equal(callSound.callMicrophone.peek(), null);
});

test('the voice conversation: the same, and the echo guard asks the microphone that is in use now', async () => {
  setUp('nothing', 'sound');
  let heard = 0;
  capture = new ConversationCapture({ utterance: async () => undefined }, () => undefined, {
    openMicrophone: (onSamples) => openMicrophone((samples, rate) => { heard++; onSamples(samples, rate); }),
    upload: async () => ({ id: 'file_1' }), now: () => Date.now(),
  });
  await capture.open();
  capture.follow({ id: 'mic_1', conversationId: CHAT, status: 'listening' });
  await pass(1_500);
  assert.equal(asked, 2);
  assert.deepEqual(openNow(), [mics[1]]);
  assert.ok(heard > 0);
  assert.deepEqual(mics.map((mic) => mic.echoAsked), [1, 1]);
  capture.close();
  assert.equal(openNow().length, 0);
});
