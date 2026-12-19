// 19.12.2026 (owner: on the phone every now and then a dictation shows no waves and transcribes nothing, the next try works):
// the page's dictation notices within a moment that the microphone it opened delivers no blocks – also when its audio context
// never starts – or, in the Android app, only digital silence, closes it and opens it again; a live one is never touched, a
// microphone that cannot be brought back is not asked for ever, and a take ended meanwhile leaves nothing open.
// Owns: these assertions only. Never: a real device, audio graph or wait (the clock is node:test's).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

type Block = { inputBuffer: { getChannelData(): Float32Array } };
/** What an opened microphone gives: sound, digital silence, or no blocks at all. */
type Kind = 'sound' | 'zeros' | 'nothing';

const contexts: FakeContext[] = [];
const tracks: Array<{ stopped: boolean }> = [];
/** The kinds in the order the microphone is opened (the last repeats); 'refused' rejects. */
let kinds: Array<Kind | 'refused'> = ['sound'];
let resumeHangs = false;
let hold: Promise<void> | null = null;
let asked = 0;

class FakeContext {
  readonly sampleRate: number;
  readonly destination = {};
  closed = false;
  kind: Kind = 'nothing';
  processor: { onaudioprocess: ((event: Block) => void) | null } | null = null;
  constructor(options?: { sampleRate?: number }) { this.sampleRate = options?.sampleRate ?? 48_000; contexts.push(this); }
  createMediaStreamSource(stream: { kind: Kind }) { this.kind = stream.kind; return { connect() {}, disconnect() {} }; }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createScriptProcessor() { const node = { onaudioprocess: null, connect() {}, disconnect() {} }; this.processor = node; return node; }
  resume(): Promise<void> { return resumeHangs ? new Promise(() => undefined) : Promise.resolve(); }
  async close() { this.closed = true; }
}

Object.assign(globalThis, { AudioContext: FakeContext });
Object.defineProperty(navigator, 'mediaDevices', {
  configurable: true,
  value: {
    getUserMedia: async () => {
      const kind = kinds[Math.min(asked, kinds.length - 1)];
      asked += 1;
      if (hold && asked > 1) await hold;
      if (kind === 'refused') throw Object.assign(new Error('Could not start audio source'), { name: 'NotReadableError' });
      const track = { stopped: false, stop() { this.stopped = true; } };
      tracks.push(track);
      return { kind, getTracks: () => [track] };
    },
  },
});
const agent = (value: string) => Object.defineProperty(navigator, 'userAgent', { configurable: true, value });

const { dictation, dictationLevels } = await import('../../../src/ui/lib/dictation.ts');
const { openMicrophone } = await import('../../../src/ui/lib/microphone.ts');
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const openNow = () => tracks.filter((track) => !track.stopped).length;

/** Lets `ms` pass in steps of one block (32 ms); every open microphone delivers what its kind gives. */
async function pass(ms: number): Promise<void> {
  for (let at = 0; at < ms; at += 32) {
    mock.timers.tick(32);
    for (const context of contexts) {
      if (context.closed || context.kind === 'nothing') continue;
      const samples = new Float32Array(512).fill(context.kind === 'sound' ? 0.1 : 0);
      context.processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
    }
    await settle();
  }
}

/** Starts the page's dictation and waits until it records; false when it never does. */
async function record(): Promise<boolean> {
  let recording = false;
  void dictation.start().then(() => { recording = true; }, () => undefined);
  for (let i = 0; i < 10; i++) await settle();
  return recording;
}

function setUp(...next: Array<Kind | 'refused'>): void {
  contexts.length = 0;
  tracks.length = 0;
  asked = 0;
  kinds = next;
  resumeHangs = false;
  hold = null;
  agent('Mozilla/5.0 (Linux; Android 16; SM-S918B) AutarkAndroid/1.1.2');
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  mock.method(console, 'warn', () => undefined);
}

afterEach(() => { dictation.cancel(); mock.timers.reset(); mock.restoreAll(); });

/** Whether sound of the take reached its waves since `version`. */
const heardSince = (version: number) => dictationLevels.version !== version;

test('a microphone that delivers no blocks is opened again by itself, and the same take hears', async () => {
  setUp('nothing', 'sound');
  assert.ok(await record());
  const before = dictationLevels.version;
  await pass(1_500);
  assert.equal(asked, 2, 'opened once more, without a tap');
  assert.ok(heardSince(before), 'the waves move');
  assert.equal(openNow(), 1, 'the dead one was closed');
  dictation.cancel();
  assert.equal(openNow(), 0);
  assert.ok(contexts.every((context) => context.closed));
});

test('an audio context that never starts does not hold the take on "starting"', async () => {
  setUp('nothing', 'sound');
  resumeHangs = true;
  assert.ok(await record(), 'the take records although resume() never answered');
  await pass(1_500);
  assert.equal(asked, 2);
});

test('in the Android app only digital silence since it opened is a dead microphone, too', async () => {
  setUp('zeros', 'sound');
  assert.ok(await record());
  await pass(1_500);
  assert.equal(asked, 2);
  assert.equal(openNow(), 1);
});

test('a live microphone is never touched, nor one that stays silent on a computer', async () => {
  setUp('sound');
  assert.ok(await record());
  await pass(20_000);
  assert.equal(asked, 1);
  dictation.cancel();
  mock.timers.reset();
  setUp('zeros');
  agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  assert.ok(await record());
  await pass(20_000);
  assert.equal(asked, 1, 'a headset that mutes pauses gives real zeros');
});

test('silence after the voice was heard is left alone; blocks that stop coming are not', async () => {
  setUp('sound');
  assert.ok(await record());
  await pass(500);
  contexts[0].kind = 'zeros';
  await pass(10_000);
  assert.equal(asked, 1);
  contexts[0].kind = 'nothing';
  await pass(1_500);
  assert.equal(asked, 2);
});

test('a refused reopening is tried again; a microphone that stays dead is not asked for ever', async () => {
  setUp('nothing', 'refused', 'sound');
  assert.ok(await record());
  await pass(4_000);
  assert.equal(asked, 3);
  assert.equal(openNow(), 1);
  dictation.cancel();
  mock.timers.reset();
  setUp('nothing');
  assert.ok(await record());
  await pass(120_000);
  assert.equal(asked, 5, 'the first opening and four more');
});

test('a microphone another app took is asked for until it is free again: the take never runs on with none', async () => {
  setUp('sound', ...Array<'refused'>(6).fill('refused'), 'sound');
  assert.ok(await record());
  await pass(500);
  contexts[0].kind = 'nothing';
  await pass(45_000);
  assert.equal(asked, 8);
  assert.equal(openNow(), 1);
  const before = dictationLevels.version;
  await pass(500);
  assert.ok(heardSince(before));
});

test('a computer gets longer for its first sound: a headset changes its mode', async () => {
  setUp('nothing', 'sound');
  agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  assert.ok(await record());
  await pass(1_500);
  assert.equal(asked, 1);
  await pass(1_500);
  assert.equal(asked, 2);
});

test('a hidden browser page is left alone until it is seen again', async () => {
  setUp('nothing', 'sound');
  agent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)');
  assert.ok(await record());
  const page = { hidden: true };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  try {
    await pass(20_000);
    assert.equal(asked, 1);
    page.hidden = false;
    await pass(3_000);
    assert.equal(asked, 2);
  } finally { Reflect.deleteProperty(globalThis, 'document'); }
});

test('only a watched microphone opens before its audio context runs; every other caller still waits for it', async () => {
  setUp('sound');
  resumeHangs = true;
  let opened = false;
  void openMicrophone(() => undefined).then(() => { opened = true; });
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(asked, 1);
  assert.equal(opened, false);
});

test('a take ended while its microphone opens again leaves nothing open', async () => {
  setUp('nothing', 'sound');
  let go = (): void => undefined;
  hold = new Promise<void>((resolve) => { go = resolve; });
  assert.ok(await record());
  await pass(1_500);
  assert.equal(asked, 2, 'the second opening is under way');
  dictation.cancel();
  go();
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(openNow(), 0);
  assert.ok(contexts.every((context) => context.closed));
});
