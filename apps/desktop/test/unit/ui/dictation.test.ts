// Dictation, the one path of the desktop and the phone (ui/lib/dictation.ts): the take is the microphone's
// 16 kHz PCM as a WAV, uploaded and heard by voice.transcribe; a newer start ends the older take, a start a
// cancel overtook gives up and closes its microphone, a failed transcription hands a take from 1 s on back for
// attaching (stored again when the answer was lost with the connection), keep() only uploads, and while this
// PC's first speech model downloads with nothing else to hear, the mic says "Speech model downloading NN %".
// B-082: a long take is cut into pieces while recording, each heard at once with the earlier text as `before`; the
// texts are joined, a failed piece is kept while the others' text comes back, and with the link down
// a piece is held in the page (and dropped when the take is discarded). F27: a take another way heard after the plan
// gave no text brings one notice. Einfach-Runde 29.11.2026: every piece is a 16 kHz WAV (no Ogg switch), a piece without voice is asked once (voiced.ts) and never uploaded.
// Owns: these assertions only. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, DictationCancelled, TOO_LONG_NOTE, TakeNotTranscribed } from '../../../src/ui/lib/dictation.ts';
import type { DictationDeps } from '../../../src/ui/lib/dictation.ts';
import type { SampleListener } from '../../../src/ui/lib/microphone.ts';
import { parseWav } from '../../../src/shared/voice/wav.ts';

const ID = 'a'.repeat(64);
/** A file may hold this much in the tests of a take too long for one (the app with an older PC: 300 MB, nearly three hours of WAV). */
const SMALL_FILE = 20 * 1024 * 1024;

function setup(options: { text?: string; transcribeError?: unknown; openGate?: Promise<void>; heard?: (call: number) => unknown; offline?: boolean; direct?: boolean; cutter?: DictationDeps['cutter']; most?: number } = {}) {
  const log: string[] = [];
  const befores: Array<string | undefined> = [];
  const held: string[] = [];
  const dropped: string[] = [];
  const uploads: Array<{ blob: Blob; name: string }> = [];
  const notices: Array<{ title: string; body: string }> = [];
  const listeners: SampleListener[] = [];
  let clock = 1000;
  let lost = false;
  const deps: DictationDeps = {
    problem: () => undefined,
    openMicrophone: async (onSamples) => {
      log.push('open');
      listeners.push(onSamples);
      await options.openGate;
      return { stream: {} as MediaStream, close: () => log.push('close') };
    },
    upload: async (blob, name) => { uploads.push({ blob, name }); return { id: ID, name, mime: blob.type, size: blob.size } as never; },
    transcribe: async (params) => {
      log.push(`transcribe ${params.fileId === ID} ${params.language ?? '-'}`);
      befores.push(params.before);
      if (options.transcribeError) throw options.transcribeError;
      if (options.heard) { const heard = options.heard(befores.length); if (heard instanceof Error) throw heard; return heard as never; }
      return { text: options.text ?? '  hello there ' };
    },
    now: () => clock,
    lost: () => lost,
    offline: () => options.offline === true,
    hold: async (blob, name, owner) => { held.push(`${name}|${owner ?? '-'}`); return { key: `k${held.length}`, name, size: blob.size, at: clock, ...(owner ? { owner } : {}) }; },
    drop: (key) => { dropped.push(key); },
    notice: (note) => { notices.push(note); },
    ...(options.direct ? { direct: { ready: () => true, hear: async () => 'heard here' } } : {}),
    ...(options.cutter ? { cutter: options.cutter } : {}),
  };
  return {
    dictation: new Dictation(deps, options.most === undefined ? undefined : () => options.most!), log, uploads, befores, held, dropped, notices,
    speak: (seconds: number) => listeners.at(-1)!(new Float32Array(16_000 * seconds).fill(0.25), 16_000),
    /** `ms` of microphone blocks (32 ms each) at `level`. */
    say: (ms: number, level = 0.25) => { for (let at = 0; at < ms; at += 32) listeners.at(-1)!(new Float32Array(512).fill(level), 16_000); },
    advance: (ms: number) => { clock += ms; },
    loseConnection: () => { lost = true; },
  };
}

test('a take is a 16 kHz WAV, uploaded and transcribed with the language hint; the microphone closes', async () => {
  const t = setup();
  await t.dictation.start();
  t.speak(1);
  const result = await t.dictation.finish('de-DE');
  assert.deepEqual(result, { text: 'hello there' });
  assert.deepEqual(t.log, ['open', 'close', `transcribe true de-DE`]);
  assert.equal(t.uploads.length, 1);
  const bytes = new Uint8Array(await t.uploads[0].blob.arrayBuffer());
  assert.equal(t.uploads[0].blob.type, 'audio/wav');
  assert.match(t.uploads[0].name, /^Dictation \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.wav$/);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF');
  assert.equal(new DataView(bytes.buffer).getUint32(24, true), 16_000);
  assert.ok(bytes.byteLength > 44 + 31_000, 'one second of PCM16');
  assert.equal(t.dictation.active, false);
});

test('a failed transcription hands a take from 1 s on back for attaching, a shorter one not; a lost answer stores the take again', async () => {
  const long = setup({ transcribeError: new Error('Speech to text is not set up yet.') });
  await long.dictation.start();
  long.speak(1);
  long.advance(3000);
  long.loseConnection();
  const error = await long.dictation.finish().catch((caught: unknown) => caught);
  assert.ok(error instanceof TakeNotTranscribed);
  assert.equal(error.message, 'Speech to text is not set up yet.');
  assert.equal(error.recording?.id, ID);
  assert.equal(long.uploads.length, 2, 'stored again in the background');

  const short = setup({ transcribeError: new Error('nope') });
  await short.dictation.start();
  short.speak(0.5);
  short.advance(500);
  const shortError = await short.dictation.finish().catch((caught: unknown) => caught) as TakeNotTranscribed;
  assert.equal(shortError.recording, undefined);
  const field = setup({ transcribeError: new Error('nope') });
  await field.dictation.start();
  field.speak(1);
  field.advance(5000);
  const fieldError = await field.dictation.finish().catch((caught: unknown) => caught) as TakeNotTranscribed;
  assert.equal(fieldError.recording?.id, ID, 'kept everywhere (B-082): the caller decides between chip and toast');
  assert.equal(fieldError.kept[0].error, 'nope');
});

test('a newer start ends the older take (its caller is told); a cancel while the microphone opens gives up and closes it', async () => {
  const t = setup();
  let told = 0;
  await t.dictation.start(() => { told += 1; });
  await t.dictation.start();
  assert.equal(told, 1);
  assert.deepEqual(t.log, ['open', 'close', 'open']);
  t.dictation.cancel();

  let release!: () => void;
  const gated = setup({ openGate: new Promise<void>((resolve) => { release = resolve; }) });
  const starting = gated.dictation.start();
  gated.dictation.cancel();
  release();
  await assert.rejects(starting, DictationCancelled);
  assert.deepEqual(gated.log, ['open', 'close']);
  assert.equal(gated.dictation.active, false);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a long take is heard piece by piece while recording, with the earlier text as context; the texts are joined', async () => {
  const t = setup({ heard: (call) => ({ text: call === 1 ? 'Hello world' : ' again' }) });
  await t.dictation.start(undefined, { language: 'de', chatId: 'chat-1' });
  t.say(26_000);
  t.say(700, 0);
  await tick();
  assert.equal(t.uploads.length, 1, 'the first piece is uploaded while recording');
  assert.deepEqual(t.log, ['open', 'transcribe true de'], 'and heard at once');
  t.say(2_000);
  const result = await t.dictation.finish();
  assert.equal(result.text, 'Hello world again');
  assert.deepEqual(t.befores, [undefined, 'Hello world']);
  assert.match(t.uploads[1].name, / \(2\)\.wav$/);
  assert.equal(result.kept, undefined);
});

test("a failed piece is kept (with why) while the other pieces' text comes back", async () => {
  const t = setup({ heard: (call) => (call === 2 ? new Error('plan limit reached') : { text: `part ${call}` }) });
  await t.dictation.start();
  for (let piece = 0; piece < 2; piece++) { t.say(26_000); t.say(700, 0); await tick(); }
  t.say(2_000);
  const result = await t.dictation.finish();
  assert.equal(result.text, 'part 1 part 3');
  assert.equal(result.kept?.length, 1);
  assert.equal(result.kept?.[0].error, 'plan limit reached');
  assert.equal(result.kept?.[0].ref?.id, ID);
  assert.deepEqual(t.befores, [undefined, 'part 1', 'part 1']);
});

test('a voice message asks for the sound: every voiced piece in one WAV, only when all of it was heard and it fits a message', async () => {
  const t = setup({ heard: (call) => ({ text: `part ${call}` }) });
  const longTake = async () => { await t.dictation.start(); t.say(30_000); t.say(800, 0); t.say(5_000); };
  await longTake();
  const { text, sound } = await t.dictation.finish('en', { sound: true });
  assert.equal(text, 'part 1 part 2');
  const pieces = await Promise.all(t.uploads.map(async ({ blob }) => parseWav(new Uint8Array(await blob.arrayBuffer())).samples.length));
  assert.equal(pieces.length, 2);
  const whole = parseWav(new Uint8Array(await sound!.blob.arrayBuffer()));
  assert.deepEqual([whole.sampleRate, whole.samples.length, sound!.blob.type, sound!.name], [16_000, pieces[0] + pieces[1], 'audio/wav', t.uploads[0].name]);

  await longTake();
  assert.equal((await t.dictation.finish('en')).sound, undefined, 'nobody asked for it');
  const missing = setup({ heard: (call) => (call === 1 ? new Error('busy') : { text: 'the rest' }) });
  await missing.dictation.start();
  missing.say(30_000); missing.say(800, 0); missing.say(5_000);
  const partly = await missing.dictation.finish('en', { sound: true });
  assert.deepEqual([partly.text, partly.kept?.length, partly.sound], ['the rest', 1, undefined], 'a piece without words comes back by itself');
  const long = setup({ most: SMALL_FILE });
  await long.dictation.start();
  for (let minute = 0; minute < 12; minute++) long.speak(60);
  const words = await long.dictation.finish('en', { sound: true });
  assert.deepEqual([words.sound, !!words.text], [undefined, true], 'above what a file may hold: the words only');
  assert.deepEqual(long.notices, [TOO_LONG_NOTE], 'and it says so');
  assert.deepEqual([t.notices, missing.notices], [[], []]);
});

/** A page that can encode: a packet of `size` bytes per second of sound; `fails`: every encoder breaks; `hangs`: none gets done before release(). */
function encodingPage({ size = 80, fails = false, hangs = false } = {}) {
  const globals = globalThis as unknown as Record<string, unknown>;
  type Chunk = { byteLength: number; copyTo(target: Uint8Array): void };
  const seen = { given: 0, open: 0 };
  let release = () => { /* set below */ };
  const released = new Promise<void>((resolve) => { release = resolve; });
  globals.AudioData = class { close() { /* nothing held */ } };
  globals.AudioEncoder = class {
    static async isConfigSupported() { return { supported: true }; }
    state = 'configured';
    private readonly output: (chunk: Chunk) => void;
    constructor(init: { output: (chunk: Chunk) => void }) { this.output = init.output; seen.open += 1; }
    configure() { /* nothing to set */ }
    encode() {
      if (fails) throw new Error('codec is closed');
      seen.given += 1;
      this.output({ byteLength: size, copyTo: (target) => { target.fill(1); } });
    }
    async flush() { if (hangs) await released; }
    close() { this.state = 'closed'; seen.open -= 1; }
  };
  return { seen, release, restore: () => { delete globals.AudioEncoder; delete globals.AudioData; } };
}
const minutes = async (t: ReturnType<typeof setup>, count: number) => { await t.dictation.start(); for (let minute = 0; minute < count; minute++) t.speak(60); };

test('a voice message over 20 MB goes out with all its sound, also when this page makes no compact file or its encoder breaks', async () => {
  for (const page of [undefined, encodingPage({ fails: true })]) {
    try {
      const take = setup();
      await minutes(take, 12);
      const { sound, text } = await take.dictation.finish('en', { sound: true });
      assert.deepEqual([sound?.blob.type, !!text, take.notices], ['audio/wav', true, []]);
      assert.ok(sound!.blob.size > SMALL_FILE);
      assert.match(sound!.name, /^Dictation .+\.wav$/);
      const whole = parseWav(new Uint8Array(await sound!.blob.arrayBuffer()));
      assert.deepEqual([whole.sampleRate, whole.samples.length], [16_000, 12 * 60 * 16_000], 'all of it');
    } finally { page?.restore(); }
  }
});

test('a lost transcription answer while the link still looks open holds the author’s recording instead of racing reconnect', async () => {
  const t = setup({ transcribeError: new Error('answer lost') });
  await t.dictation.start(undefined, { author: 'writer', owner: 'chat-1' });
  t.say(1_500);
  t.loseConnection();
  const error = await t.dictation.finish().catch((caught: unknown) => caught);
  assert.ok(error instanceof TakeNotTranscribed);
  assert.equal(t.uploads.length, 1, 'no second upload on the failing link');
  assert.deepEqual(error.kept.map((piece) => piece.held?.key), ['k1']);
  assert.deepEqual(t.held, [t.uploads[0].name + '|chat-1']);
});

test('with the link down the pieces are held in the page (for the draft); a discarded take drops them', async () => {
  const t = setup({ offline: true });
  await t.dictation.start(undefined, { owner: 'chat-1' });
  t.say(1_500);
  const error = await t.dictation.finish().catch((caught: unknown) => caught) as TakeNotTranscribed;
  assert.ok(error instanceof TakeNotTranscribed);
  assert.equal(t.uploads.length, 0);
  assert.deepEqual(error.kept.map((piece) => piece.held?.key), ['k1']);
  assert.match(t.held[0], /\|chat-1$/);

  const discarded = setup({ offline: true });
  await discarded.dictation.start();
  discarded.say(26_000);
  discarded.say(700, 0);
  await tick();
  discarded.dictation.cancel();
  await tick();
  assert.deepEqual(discarded.dropped, ['k1']);
  assert.ok(!discarded.log.some((entry) => entry.startsWith('transcribe')));
});

test('a piece without voice (room noise, silence) is asked once, then neither uploaded nor heard; keep() still stores it', async () => {
  const t = setup({ heard: () => ({ text: 'should never be asked' }) });
  await t.dictation.start();
  t.say(2_000, 0.0005); // −66 dBFS: below any voice
  assert.deepEqual(await t.dictation.finish('de'), { text: '' });
  assert.deepEqual(t.uploads, [], 'nothing uploaded');
  assert.ok(!t.log.some((line) => line.startsWith('transcribe')), 'no recognizer asked');
  assert.deepEqual(t.dictation.heardPieces.value.map((piece) => piece.text), [''], 'counted as heard with no words');
  const attached = setup();
  await attached.dictation.start();
  attached.say(2_000, 0.0005);
  assert.equal((await attached.dictation.keep()).kept.length, 1, 'an attachment keeps every piece');
  assert.equal(attached.uploads[0].blob.type, 'audio/wav');
  const voiced = setup();
  await voiced.dictation.start();
  voiced.say(2_000, 0.25);
  await voiced.dictation.finish();
  assert.equal(voiced.uploads.length, 1, 'a take with voice goes up');
});
