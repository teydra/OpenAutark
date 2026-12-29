// 1.1.49: an audio take that starts in the Android app while a call's voice runs there records from the app's own microphone,
// which hears the call on a phone that gives the page's stream nothing but zeros (blocks/ui/take-microphone.ts). Without a
// call, without the app or where its microphone does not open, the take listens to its stream as before. When the app's
// microphone goes or a dictation takes it, the take ends and keeps what it has.
// Owns: these assertions only. Never: a real app, call or microphone.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { liveDeps } from '../../../src/ui/blocks/ui/live-words.ts';
import { PcmRecorder } from '../../../src/ui/blocks/ui/pcm-recorder.ts';
import { openStream } from '../../../src/ui/blocks/ui/recorder.ts';
import { withPhoneAudio } from '../../../src/ui/lib/phone-audio.ts';
import { callVoiceHere } from '../../../src/ui/lib/shell-state.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { parseWav } from '../../../src/shared/voice/wav.ts';

const APP = 'Mozilla/5.0 (Linux; Android 16; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 AutarkAndroid/1';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** The page's own audio graph: what is said into the stream, one processor per listener. */
const processors: Array<{ onaudioprocess: ((event: unknown) => void) | null }> = [];
class FakeContext {
  readonly sampleRate = pageRate;
  readonly destination = {};
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createScriptProcessor() { const node = { onaudioprocess: null, connect() {}, disconnect() {} }; processors.push(node); return node; }
  async resume() {}
  async close() {}
}

let sent: Array<{ t: string; id?: string }> = [];
let opens: boolean | 'wait' = true;
let pageRate = 16_000;
let port: { onmessage: (event: { data: unknown }) => void; postMessage(data: string): void; close(): void };
const say = (msg: Record<string, unknown>) => port.onmessage({ data: msg });
const starts = () => sent.filter((msg) => msg.t === 'mic.start');
const pcm = (id: string | undefined, value: number, count = 1600) => say({ t: 'mix.pcm', id, data: Buffer.from(new Int16Array(count).fill(value).buffer).toString('base64') });
const before = { agent: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), context: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext') };
const asked: unknown[] = [];

beforeEach(() => {
  sent = []; opens = true; pageRate = 16_000; processors.length = 0; asked.length = 0;
  const stream = { getTracks: () => [], getAudioTracks: () => [] };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: APP, maxTouchPoints: 5, mediaDevices: { getUserMedia: async (wanted: { audio: unknown }) => { asked.push(wanted.audio); return stream; } } } });
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, writable: true, value: FakeContext });
  port = {
    onmessage: () => {},
    postMessage(data) {
      const msg = JSON.parse(data) as { t: string; id?: string };
      sent.push(msg);
      if (msg.t === 'mic.start' && opens !== 'wait') say(opens ? { t: 'mix.started', id: msg.id, phone: false } : { t: 'mix.failed', id: msg.id });
    },
    close() {},
  };
  adoptPort(port as unknown as MessagePort);
  say({ t: 'status', dictationMic: true });
  sent = [];
});

afterEach(() => {
  callVoiceHere.value = false;
  resetNativePort();
  if (before.agent) Object.defineProperty(globalThis, 'navigator', before.agent); else delete (globalThis as { navigator?: unknown }).navigator;
  if (before.context) Object.defineProperty(globalThis, 'AudioContext', before.context); else delete (globalThis as { AudioContext?: unknown }).AudioContext;
});

/** A take on `stream`, started; `samples()`: what its file holds once it ended. */
async function take(stream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream) {
  const recorder = new PcmRecorder(stream);
  let began = false;
  let blob: Blob | undefined;
  recorder.onstart = () => { began = true; };
  recorder.ondataavailable = (event) => { blob = event.data; };
  recorder.start(1000);
  await settle();
  return { recorder, stream, began: () => began, samples: async () => (blob?.size ? parseWav(new Uint8Array(await blob.arrayBuffer())).samples : null) };
}

test('in a call in the Android app a take records from the app\'s own microphone, and stops it', async () => {
  callVoiceHere.value = true;
  const one = await take();
  assert.equal(starts().length, 1);
  assert.equal(one.began(), true);
  assert.equal(processors.length, 0, 'the page\'s stream, silent on such a phone, is not what the take hears');
  pcm(starts()[0].id, 16_384);
  pcm(starts()[0].id, 16_384);
  one.recorder.stop();
  const samples = await one.samples();
  assert.equal(samples?.length, 3200);
  assert.ok(Math.abs(samples![100] - 0.5) < 0.001);
  assert.deepEqual(sent.at(-1), { t: 'mix.stop', id: starts()[0].id });
});

test('without a call, or with an app that has no such microphone, the take listens to its stream', async () => {
  const alone = await take();
  assert.equal(starts().length, 0);
  assert.equal(processors.length, 1);
  alone.recorder.stop();
  callVoiceHere.value = true;
  say({ t: 'status', hear: true }); // an older app
  const older = await take();
  assert.equal(starts().length, 0);
  assert.equal(processors.length, 2);
  older.recorder.stop();
});

test('the app\'s microphone does not open: the take listens to its stream', async () => {
  callVoiceHere.value = true;
  opens = false;
  const one = await take();
  assert.equal(starts().length, 1);
  assert.equal(one.began(), true);
  processors[0].onaudioprocess!({ inputBuffer: { getChannelData: () => new Float32Array(1600).fill(0.25) } });
  one.recorder.stop();
  assert.equal((await one.samples())?.length, 1600);
});

test('the app\'s microphone goes: the take ends with what it has', async () => {
  callVoiceHere.value = true;
  const one = await take();
  pcm(starts()[0].id, 8000);
  say({ t: 'mix.lost', id: starts()[0].id });
  assert.equal(one.recorder.state, 'inactive');
  assert.equal((await one.samples())?.length, 1600);
});

test('a dictation started meanwhile takes the app\'s microphone: the take ends with what it has, the dictation goes on', async () => {
  callVoiceHere.value = true;
  const one = await take();
  pcm(starts()[0].id, 8000);
  let heard = 0;
  let lost = 0;
  const dictation = await withPhoneAudio(() => { heard++; }, () => Promise.reject(new Error('not wanted')), new AbortController().signal, () => { lost++; });
  assert.equal(one.recorder.state, 'inactive');
  assert.equal((await one.samples())?.length, 1600);
  pcm(starts()[1].id, 8000);
  dictation.close();
  assert.deepEqual([heard, lost], [1, 0]);
  const after = await take(); // a source given back is nobody's: the next take ends no one
  assert.equal(lost, 0);
  after.recorder.stop();
});

test('a take pushed out by a newer one gives the app\'s microphone back, also where the app then refuses the newer one', async () => {
  callVoiceHere.value = true;
  const one = await take();
  opens = false; // the app's page is no longer in front: it refuses before it would stop the older recorder itself
  const two = await take();
  assert.equal(one.recorder.state, 'inactive');
  assert.deepEqual(sent.map((msg) => [msg.t, msg.id]), [['mic.start', starts()[0].id], ['mix.stop', starts()[0].id], ['mic.start', starts()[1].id]]);
  assert.equal(two.began(), true, 'the newer take listens to its stream');
  two.recorder.stop();
});

test('the live words hear what the take gets, and the stream itself once no such take runs on it', async () => {
  callVoiceHere.value = true;
  const one = await take();
  const heard: number[] = [];
  const words = await liveDeps(one.stream).openMicrophone((samples) => heard.push(samples.length), new AbortController().signal, () => undefined);
  assert.equal(processors.length, 0);
  pcm(starts()[0].id, 8000, 512);
  words.close();
  pcm(starts()[0].id, 8000, 512);
  assert.deepEqual(heard, [512]);
  one.recorder.stop();
  (await liveDeps(one.stream).openMicrophone(() => undefined, new AbortController().signal, () => undefined)).close();
  assert.equal(processors.length, 1);
});

test('beside the app\'s microphone the take\'s stream only shares the call\'s; a video beside a call opens without processing, a take without a call as ever', async () => {
  await openStream('audio', 'any', undefined);
  callVoiceHere.value = true;
  await openStream('audio', 'any', undefined);
  await openStream('video', 'any', undefined); // a video records its stream
  const none = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const all = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  assert.deepEqual(asked, [all, all, none]);
});

test('the page keeps whether a call\'s voice runs here (source level)', () => {
  const boot = readFileSync(new URL('../../../src/ui/boot/desktop.ts', import.meta.url), 'utf8');
  assert.match(boot, /follow\(voice\.kind, \(kind\) => \{ callVoiceHere\.value = kind === 'call'; \}\);\s+if \(platform === 'pwa'\)/);
});

function pageBlock(value: number) {
  processors[0].onaudioprocess!({ inputBuffer: { getChannelData: () => new Float32Array(pageRate / 10).fill(value) } });
}

for (const rate of [16_000, 48_000]) test('a running take and its live words follow a call and back, one feed at a time: page rate ' + rate, async () => {
  pageRate = rate;
  const one = await take();
  const heard: number[] = [];
  const words = await liveDeps(one.stream).openMicrophone((block, hz) => {
    assert.equal(hz, 16_000);
    heard.push(...block);
  }, new AbortController().signal, () => undefined);
  try {
    pageBlock(0.25);
    callVoiceHere.value = true;
    await settle();
    assert.equal(starts().length, 1);
    const id = starts()[0].id;
    pageBlock(0.375); // still on the page until the first native sound
    pcm(id, 16_384);
    pageBlock(0); // silent Samsung stream must not double the length
    callVoiceHere.value = false;
    await settle();
    assert.deepEqual(sent.at(-1), { t: 'mix.stop', id });
    pcm(id, -8000);
    pageBlock(0.75);
    one.recorder.stop();
    const samples = await one.samples();
    for (const data of [samples!, heard]) {
      assert.ok(Math.abs(data.length - 6400) <= 2, 'four blocks, not ' + data.length + ' samples');
      assert.deepEqual([800, 2400, 4000, 5600].map((at) => Math.round(data[at] * 8)), [2, 3, 4, 6]);
    }
    callVoiceHere.value = true;
    assert.equal(starts().length, 1);
  } finally { words.close(); one.recorder.stop(); }
});

test('a take started on the app microphone returns to the page and follows the next call', async () => {
  callVoiceHere.value = true;
  const one = await take();
  pcm(starts()[0].id, 16_384);
  callVoiceHere.value = false;
  await settle();
  pageBlock(0.25);
  callVoiceHere.value = true;
  await settle();
  pcm(starts()[1].id, 8192);
  one.recorder.stop();
  assert.equal((await one.samples())?.length, 4800);
});

test('a refused switch keeps the page; hangup and Stop cancel a pending switch', async () => {
  const one = await take();
  opens = false;
  callVoiceHere.value = true;
  await settle();
  pageBlock(0.25);
  callVoiceHere.value = false;
  opens = 'wait';
  for (const stop of [false, true]) {
    callVoiceHere.value = true;
    await settle();
    const id = starts().at(-1)!.id;
    if (stop) one.recorder.stop(); else callVoiceHere.value = false;
    assert.deepEqual(sent.at(-1), { t: 'mix.stop', id });
    say({ t: 'mix.started', id });
    pcm(id, -8000);
    if (!stop) pageBlock(0.5);
  }
  assert.equal(starts().length, 3);
  assert.equal((await one.samples())?.length, 3200);
});

test('Stop while the initial app microphone is opening releases it without waiting for Android', async () => {
  opens = 'wait';
  callVoiceHere.value = true;
  const one = await take();
  let stops = 0;
  one.recorder.onstop = () => { stops++; };
  one.recorder.stop();
  assert.deepEqual(sent.at(-1), { t: 'mix.stop', id: starts()[0].id });
  await settle();
  assert.equal(stops, 1);
  assert.equal(processors.length, 0);
});
