// Dictation, the one path of the desktop and the phone (ui/lib/dictation.ts): the take is the microphone's
// 16 kHz PCM as a WAV, uploaded and heard by voice.transcribe; a newer start ends the older take, a start a
// cancel overtook gives up and closes its microphone, a failed transcription hands a take from 1 s on back for
// attaching (stored again when the answer was lost with the connection), keep() only uploads, and while this
// PC's first speech model downloads with nothing else to hear, the mic says "Speech model downloading NN %".
// B-082: a long take is cut into pieces while recording, each heard at once with the earlier text as `before`; the
// texts are joined (marks moved), a failed piece is kept while the others' text comes back, and with the link down
// a piece is held in the page (and dropped when the take is discarded). F27: a take another way heard after the plan
// gave no text brings one notice. Einfach-Runde 29.11.2026: every piece is a 16 kHz WAV (no Ogg switch), a piece without voice is asked once (voiced.ts) and never uploaded.
// Owns: these assertions only. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, DictationCancelled, SMALL_MODEL_NOTE, TOO_LONG_NOTE, TakeNotTranscribed, dictation as pageDictation, dictationNote, fallbackNote } from '../../../src/ui/lib/dictation.ts';
import type { DictationDeps } from '../../../src/ui/lib/dictation.ts';
import type { SampleListener } from '../../../src/ui/lib/microphone.ts';
import { LOST_TEXT, RpcError, UNLINKED_PHONE } from '../../../src/ui/lib/rpc-error.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { models, settings } from '../../../src/ui/lib/store.ts';
import { PieceCutter } from '../../../src/ui/lib/take-pieces.ts';
import { speechPulls } from '../../../src/ui/settings/speech-models.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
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

test('a take without audio adds nothing and uploads nothing; a bad language hint is left out', async () => {
  const t = setup();
  await t.dictation.start();
  assert.deepEqual(await t.dictation.finish('not a language'), { text: '' });
  assert.equal(t.uploads.length, 0);
  await t.dictation.start();
  t.speak(0.5);
  await t.dictation.finish('not a language');
  assert.ok(t.log.includes('transcribe true -'));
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

test('keep() uploads the take without transcribing it', async () => {
  const t = setup();
  await t.dictation.start();
  t.speak(1);
  const { kept } = await t.dictation.keep();
  assert.equal(kept.length, 1);
  assert.equal(kept[0].ref?.id, ID);
  assert.ok(!t.log.some((entry) => entry.startsWith('transcribe')));
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a long take is heard piece by piece while recording, with the earlier text as context; the texts are joined with their marks', async () => {
  const t = setup({ heard: (call) => (call === 1 ? { text: 'Hello world', marks: [{ start: 6, end: 11, pct: 40, alts: [] }] } : { text: ' again', marks: [{ start: 1, end: 6, pct: 50, alts: [] }] }) });
  await t.dictation.start(undefined, { language: 'de', chatId: 'chat-1' });
  t.say(26_000);
  t.say(700, 0);
  await tick();
  assert.equal(t.uploads.length, 1, 'the first piece is uploaded while recording');
  assert.deepEqual(t.log, ['open', 'transcribe true de'], 'and heard at once');
  t.say(2_000);
  const result = await t.dictation.finish();
  assert.equal(result.text, 'Hello world again');
  assert.deepEqual(result.marks?.uncertain?.map((mark) => result.text.slice(mark.start, mark.end)), ['world', 'again']);
  assert.deepEqual(t.befores, [undefined, 'Hello world']);
  assert.match(t.uploads[1].name, / \(2\)\.wav$/);
  assert.equal(result.kept, undefined);
});

test('C30: a finished take carries its pauses and what the hearing model stamped, beside a text that shows neither', async () => {
  const text = 'Ich nehme den ersten Entwurf. Nein, doch lieber den zweiten.';
  const t = setup({ heard: () => ({ text, stamps: [{ at: 0, say: 'sighs' }] }) });
  await t.dictation.start();
  t.say(4_000);
  t.say(5_000, 0);
  t.say(4_000);
  const result = await t.dictation.finish('de');
  assert.equal(result.text, text);
  assert.deepEqual(result.marks?.stamps, [{ at: 0, say: 'sighs' }, { at: text.indexOf('Nein'), say: 'pause 5 s' }]);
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

test('the most a file may hold counts the WAV\'s own head: a take that fits to the byte goes out, one byte over it says so', async () => {
  const take = async (most?: number) => {
    const t = setup({ most });
    await t.dictation.start();
    t.speak(20);
    const { sound } = await t.dictation.finish('en', { sound: true });
    return { size: sound?.blob.size, notices: t.notices };
  };
  const size = (await take()).size!;
  assert.ok(size > 600_000);
  assert.deepEqual(await take(size), { size, notices: [] });
  assert.deepEqual(await take(size - 1), { size: undefined, notices: [TOO_LONG_NOTE] });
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

test('a long voice message comes along as a compact file, twelve minutes as well; its pieces are still heard as WAVs', async () => {
  const page = encodingPage();
  try {
    const long = setup();
    await minutes(long, 12);
    for (let turn = 0; turn < 50 && !page.seen.given; turn++) await tick();
    assert.ok(page.seen.given > 0, 'encoded while the person still speaks');
    const { sound, text } = await long.dictation.finish('en', { sound: true });
    assert.deepEqual([sound?.blob.type, !!text, long.notices], ['audio/ogg', true, []]);
    assert.match(sound!.name, /^Dictation .+\.ogg$/);
    assert.deepEqual([page.seen.given, page.seen.open], [720, 0], 'every second once, the encoder closed');
    assert.deepEqual([...new Set(long.uploads.map(({ blob }) => blob.type))], ['audio/wav']);
    const short = setup();
    await short.dictation.start();
    short.speak(20);
    assert.equal((await short.dictation.finish('en', { sound: true })).sound?.blob.type, 'audio/wav', 'a short one stays the WAV it is');
    const gone = setup();
    await minutes(gone, 5);
    for (let turn = 0; turn < 50 && !page.seen.open; turn++) await tick();
    assert.equal(page.seen.open, 1);
    gone.dictation.cancel();
    assert.equal(page.seen.open, 0, 'a discarded take closes its encoder');
  } finally { page.restore(); }
});

test('a voice message whose compact file does not come stays the WAV it is, and only one too large for a file goes without its sound', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [why, options] of [['an encoder that breaks', { fails: true }], ['one that never gets done', { hangs: true }], ['a compact file over 20 MB', { size: 30_000 }]] as const) {
    const page = encodingPage(options);
    try {
      for (const length of [5, 12]) {
        const take = setup({ most: SMALL_FILE });
        await minutes(take, length);
        let done = false;
        const finished = take.dictation.finish('en', { sound: true }).finally(() => { done = true; });
        for (let turn = 0; turn < 20_000 && !done; turn++) { await new Promise((resolve) => { setImmediate(resolve); }); if ('hangs' in options) t.mock.timers.tick(1_000); }
        const { sound, text } = await finished;
        const small = length === 5 ? ('size' in options ? 'audio/ogg' : 'audio/wav') : undefined;
        assert.deepEqual([sound?.blob.type, !!text, take.notices], [small, true, small ? [] : [TOO_LONG_NOTE]], `${why}, ${length} minutes`);
        if (small === 'audio/wav') assert.equal(parseWav(new Uint8Array(await sound!.blob.arrayBuffer())).samples.length, 5 * 60 * 16_000, 'all of it');
      }
      assert.equal(page.seen.open, 0, `${why}: closed`);
    } finally { page.restore(); }
  }
});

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

test('sent from a page out of view: a message too large as a WAV waits for its compact file, a smaller one goes as the WAV', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { hidden: true } });
  const page = encodingPage({ hangs: true });
  try {
    for (const [length, type] of [[5, 'audio/wav'], [12, undefined]] as const) {
      const take = setup();
      await minutes(take, length);
      let sent: string | undefined;
      const finished = take.dictation.finish('en', { sound: true }).then(({ sound }) => { sent = sound?.blob.type ?? 'none'; });
      for (let second = 0; second < 60; second++) { for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => { setImmediate(resolve); }); t.mock.timers.tick(1_000); }
      assert.equal(sent, type, `${length} minutes, a minute after Send`);
      if (type) continue;
      page.release();
      await finished;
      assert.deepEqual([sent, take.notices], ['audio/ogg', []]);
    }
  } finally { page.restore(); Reflect.deleteProperty(globalThis, 'document'); }
});

test('a take given up or left while its compact file is awaited says nothing about its length and closes its encoder', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const giveUps = { 'Cancel transcription': (take) => take.discard('chat-1'), 'the author leaves': (take) => { void take.leave(); } } satisfies Record<string, (take: Dictation) => void>;
  for (const [why, giveUp] of Object.entries(giveUps)) {
    const page = encodingPage({ hangs: true });
    try {
      const long = setup();
      await minutes(long, 12); // as a WAV too large for a file
      let done = false;
      const finished = long.dictation.finish('en', { chatId: 'chat-1', sound: true }).finally(() => { done = true; });
      const turns = async (count: number) => { for (let turn = 0; turn < count && !done; turn++) await new Promise((resolve) => { setImmediate(resolve); }); };
      for (let turn = 0; turn < 100 && page.seen.given < 720; turn++) await turns(20);
      assert.deepEqual([page.seen.given, page.seen.open, done], [720, 1, false], `${why}: heard, only its compact file is missing`);
      giveUp(long.dictation);
      if (why === 'Cancel transcription') assert.equal(page.seen.open, 0, 'its encoder closes at once');
      for (let second = 0; second < 30 && !done; second++) { await turns(20); t.mock.timers.tick(1_000); }
      assert.deepEqual([await finished, long.notices, page.seen.open], [{ text: '' }, [], 0], why);
    } finally { page.restore(); }
  }
});

test('a stopped take that is heard again by the phone itself stays a WAV while that fits; elsewhere it is compact', async () => {
  const page = encodingPage();
  try {
    for (const [direct, length, type] of [[true, 5, 'audio/wav'], [true, 12, 'audio/ogg'], [false, 5, 'audio/ogg']] as const) {
      const take = setup({ direct });
      await minutes(take, length);
      assert.equal((await take.dictation.finish('en', { sound: 'quiet' })).sound?.blob.type, type, `${direct ? 'the phone hears' : 'the PC hears'}, ${length} minutes`);
    }
  } finally { page.restore(); }
});

test('the compact file holds the voiced pieces only; a take whose file nobody asks for closes its encoder, and the live words get none', async () => {
  const page = encodingPage();
  const turns = async (there: () => boolean) => { for (let turn = 0; turn < 200 && !there(); turn++) await tick(); };
  try {
    const quiet = setup();
    await minutes(quiet, 5);
    quiet.say(240_000, 0.03); // a steady hum over the cutter's pause level: a piece of its own, with no voice in it
    quiet.speak(60);
    assert.equal((await quiet.dictation.finish('en', { sound: true })).sound?.blob.type, 'audio/ogg');
    const silent = quiet.dictation.heardPieces.value.filter((piece) => !piece.text).length;
    assert.ok(silent > 0, 'a piece without voice was cut');
    const voiced = quiet.uploads.reduce((sum, { blob }) => sum + blob.size - 44, 0) / 32_000;
    assert.ok(voiced >= 360 && voiced < 600 - 60, `the hum's own piece goes to no recognizer: ${voiced} s of 600, ${silent} without voice`);
    assert.equal(page.seen.given, Math.ceil(voiced), 'and not in the file');
    for (const end of ['keep', 'finish'] as const) {
      const unasked = setup();
      await minutes(unasked, 5);
      await turns(() => page.seen.open === 1);
      assert.equal(page.seen.open, 1);
      await unasked.dictation[end]();
      await turns(() => !page.seen.open);
      assert.equal(page.seen.open, 0, `${end}(): closed`);
    }
    const before = page.seen.given;
    const live = setup({ cutter: () => new PieceCutter() });
    await minutes(live, 5);
    await turns(() => false);
    assert.deepEqual([page.seen.open, page.seen.given], [0, before], 'words shown while a recording runs: no encoder');
    live.dictation.cancel();
  } finally { page.restore(); }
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

test('F27: one notice per take when the plan was asked first and another way heard it; none for the plan or without a plan login', async () => {
  const pieces = setup({ heard: (call) => ({ text: `part ${call}`, by: 'local', planMissed: true }) });
  await pieces.dictation.start();
  for (let piece = 0; piece < 2; piece++) { pieces.say(26_000); pieces.say(700, 0); await tick(); }
  pieces.say(2_000);
  const result = await pieces.dictation.finish();
  assert.equal(result.text, 'part 1 part 2 part 3');
  assert.deepEqual(result, { text: 'part 1 part 2 part 3' }, 'the take\'s result is unchanged');
  assert.deepEqual(pieces.notices, [{ title: 'ChatGPT dictation was not reachable', body: 'This PC\'s speech model wrote it; unsure words are highlighted.' }], 'three pieces, one notice');

  for (const heard of [{ text: 'hi', by: 'plan' }, { text: 'hi', by: 'local' }, { text: 'hi' }, { text: '', by: 'local', planMissed: true }]) {
    const t = setup({ heard: () => heard });
    await t.dictation.start();
    t.speak(1);
    await t.dictation.finish();
    assert.deepEqual(t.notices, [], `${JSON.stringify(heard)}: the plan heard it, no plan login here, an older PC, or no words`);
  }
  const small = setup({ heard: (call) => ({ text: `part ${call}`, by: 'local', fallback: true }) });
  await small.dictation.start();
  small.say(26_000); small.say(700, 0); await tick();
  small.say(2_000);
  await small.dictation.finish();
  assert.deepEqual(small.notices, [SMALL_MODEL_NOTE], 'no plan here and nothing better: said once per take');

  assert.deepEqual(fallbackNote('service'), { title: 'ChatGPT dictation was not reachable', body: 'The transcription service wrote it.' }, 'a service marks nothing');
  assert.equal(fallbackNote('linked').body, 'Another PC of yours wrote it.');
  assert.match(fallbackNote('listener').body, /^A listening model wrote it; unsure words are highlighted\.$/);
});

test('every piece goes up as a 16 kHz WAV, whoever heard the pieces before (no Ogg switch, nothing remembered)', async () => {
  const ways = ['plan', 'plan', 'local'];
  const t = setup({ heard: (call) => ({ text: `part ${call}`, by: ways[call - 1] }) });
  await t.dictation.start();
  for (let piece = 0; piece < 2; piece++) { t.say(26_000); t.say(700, 0); await tick(); }
  t.say(2_000);
  const result = await t.dictation.finish();
  assert.equal(result.text, 'part 1 part 2 part 3');
  assert.deepEqual(t.uploads.map((upload) => upload.blob.type), ['audio/wav', 'audio/wav', 'audio/wav']);
  assert.match(t.uploads[0].name, /\d\.wav$/);
  assert.match(t.uploads[1].name, / \(2\)\.wav$/);
  for (const upload of t.uploads) {
    const bytes = new Uint8Array(await upload.blob.arrayBuffer());
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF');
    assert.equal(new DataView(bytes.buffer).getUint32(24, true), 16_000, '16 kHz');
    assert.equal(new DataView(bytes.buffer).getUint16(22, true), 1, 'mono');
  }
  await t.dictation.start();
  t.speak(1);
  await t.dictation.finish();
  assert.equal(t.uploads.at(-1)!.blob.type, 'audio/wav', 'the next take, too');
});

test('a piece held with the link down or stored again after a lost answer is a WAV too', async () => {
  const offline = setup({ offline: true });
  await offline.dictation.start(undefined, { owner: 'chat-1' });
  offline.say(1_500);
  await offline.dictation.finish().catch(() => undefined);
  assert.match(offline.held[0], /\.wav\|chat-1$/);
  const lost = setup({ transcribeError: new Error('gone') });
  await lost.dictation.start();
  lost.speak(1);
  lost.advance(3000);
  lost.loseConnection();
  await lost.dictation.finish().catch(() => undefined);
  assert.deepEqual(lost.uploads.map((upload) => upload.blob.type), ['audio/wav', 'audio/wav'], 'the same file again');
});

test('the page counts an answer as lost when the link took it, also while it still says open; never when the PC answered', (t) => {
  const { lost } = (pageDictation as unknown as { deps: DictationDeps }).deps;
  const before = rpc.status.peek();
  t.after(() => { rpc.status.value = before; });
  const error = (message: string) => new RpcError({ code: 'unavailable', message });
  rpc.status.value = 'open';
  assert.deepEqual([LOST_TEXT, UNLINKED_PHONE, 'The model is busy.'].map((message) => lost!(error(message))), [true, true, false]);
  rpc.status.value = 'closed';
  assert.equal(lost!(error('Waiting for the connection.')), true);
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

// Until 0.3.28 pieces went up as Ogg or WAV by what a plan had taken before. That stays gone; since 25.12.2026 (owner) only the finished long voice message is compact.
test('the pieces have one recording path: no Ogg switch, no remembered plan flag, no refusal clock; only the whole take goes compact', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const dictation = readFileSync(new URL('../../../src/ui/lib/dictation.ts', import.meta.url), 'utf8').replace(/^\/\/[^\r\n]*/gm, '');
  for (const word of ['oggOpus', 'compactRefused', 'planHeard', 'wf.dictationPlanHeard', 'audio/ogg', 'localStorage']) assert.ok(!dictation.includes(word), `${word} is gone from dictation.ts`);
  assert.equal(dictation.split('new CompactTake(').length - 1, 1, 'one per take, for the whole message');
  assert.equal(existsSync(new URL('../../../src/ui/lib/dictation-memory.ts', import.meta.url)), false);
});
test('a stopped take keeps the window awake until its words are there (source level)', async () => {
  const { readFileSync } = await import('node:fs');
  const boot = readFileSync(new URL('../../../src/ui/boot/desktop.ts', import.meta.url), 'utf8');
  assert.match(boot, /follow\(computed\(\(\) => voice\.live\.value \|\| transcribing\.value\.size > 0\), \(on\) => desktop\.voiceLive\?\.\(on\)\);/);
});
test('hear() transcribes a stored file again (Transcribe again)', async () => {
  const t = setup({ heard: () => ({ text: 'once more', marks: [{ start: 5, end: 9, pct: 60, alts: [] }] }) });
  const heard = await t.dictation.hear(ID, { language: 'en-US' });
  assert.equal(heard.text, 'once more');
  assert.equal(heard.marks?.uncertain?.[0].start, 5);
  assert.deepEqual(t.log, ['transcribe true en-US']);
});

test('the mic says the speech model downloads while nothing else can hear; a chosen model or a service hears meanwhile', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => undefined } }, configurable: true });
  (globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
  session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;
  settings.value = { voice: { vocabulary: [], realtime: 'off' }, routing: { functions: {} } } as unknown as Settings;
  models.value = [];
  speechPulls.value = { 'fastconformer-de-int8': { id: 'fastconformer-de-int8', state: 'downloading', done: 42, total: 100, auto: true } };
  assert.equal(dictationNote(), 'Speech model downloading 42 %');
  speechPulls.value = { 'fastconformer-de-int8': { id: 'fastconformer-de-int8', state: 'done', done: 100, total: 100 } };
  assert.equal(dictationNote(), undefined);
  speechPulls.value = { 'fastconformer-de-int8': { id: 'fastconformer-de-int8', state: 'downloading', done: 42, total: 100 } };
  settings.value = { voice: { vocabulary: [], realtime: 'off', localStt: 'fastconformer-de-int8' }, routing: { functions: {} } } as unknown as Settings;
  assert.equal(dictationNote(), undefined, 'a chosen model hears');
});
