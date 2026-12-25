// A long voice message as Ogg Opus (src/ui/lib/ogg-opus.ts): packet lengths from the TOC byte, the identification header,
// Ogg pages read back with an independent CRC (BOS/EOS, one serial, sequence numbers, lacing, granule positions with
// the padding trimmed), the bar heights in the comment header, the encoder call against a fake WebCodecs AudioEncoder (a
// second per AudioData across the parts' borders, the config, every AudioData closed), and a take encoded while it is
// spoken: started again after an encoder that broke, and undefined (a WAV then) without an encoder, without Opus, after an
// error, with an encoder that is not done in time (in view, out of view, frozen), once cancelled, or for a take that is short enough as a WAV.
// Owns: these assertions only. Never: a real encoder (measured in Chrome).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPACT_FROM, COMPACT_WITHIN_MS, CompactTake, HIDDEN_WITHIN_MS, LEVELS, oggOpus, oggPages, opusHead, opusSamples, writtenLevels } from '../../../src/ui/lib/ogg-opus.ts';

/** Ogg's CRC bit by bit (polynomial 0x04c11db7, no reflection, start 0): independent of the table in the code. */
function crcBits(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000_0000 ? (crc << 1) ^ 0x04c1_1db7 : crc << 1;
    crc >>>= 0;
  }
  return crc >>> 0;
}

interface Page { flags: number; granule: number; serial: number; sequence: number; packets: Uint8Array[] }

/** Reads every page back, checking the magic, the version and the CRC; packets are joined across lacing values. */
function pages(file: Uint8Array): Page[] {
  const out: Page[] = [];
  for (let at = 0; at < file.length;) {
    assert.equal(String.fromCharCode(...file.subarray(at, at + 4)), 'OggS');
    assert.equal(file[at + 4], 0, 'version 0');
    const view = new DataView(file.buffer, file.byteOffset + at);
    const count = file[at + 26];
    const lacing = [...file.subarray(at + 27, at + 27 + count)];
    const size = 27 + count + lacing.reduce((sum, value) => sum + value, 0);
    const copy = file.slice(at, at + size);
    copy.fill(0, 22, 26);
    assert.equal(view.getUint32(22, true), crcBits(copy), `page ${out.length}: CRC`);
    const packets: Uint8Array[] = [];
    let offset = at + 27 + count;
    let length = 0;
    for (const value of lacing) {
      length += value;
      if (value < 255) { packets.push(file.slice(offset, offset + length)); offset += length; length = 0; }
    }
    assert.equal(length, 0, 'every packet ends on its page');
    out.push({ flags: file[at + 5], granule: view.getUint32(6, true) + view.getUint32(10, true) * 2 ** 32, serial: view.getUint32(14, true), sequence: view.getUint32(18, true), packets });
    at += size;
  }
  return out;
}

const toc = (config: number, code = 0) => (config << 3) | code;

test('a packet\'s length comes from its TOC byte: SILK, hybrid and CELT frame sizes, one, two or counted frames', () => {
  assert.equal(opusSamples(new Uint8Array([toc(9)])), 960, 'SILK wideband 20 ms');
  assert.equal(opusSamples(new Uint8Array([toc(3)])), 2880, 'SILK 60 ms');
  assert.equal(opusSamples(new Uint8Array([toc(12)])), 480, 'hybrid 10 ms');
  assert.equal(opusSamples(new Uint8Array([toc(16)])), 120, 'CELT 2.5 ms');
  assert.equal(opusSamples(new Uint8Array([toc(31, 1)])), 1920, 'two CELT 20 ms frames');
  assert.equal(opusSamples(new Uint8Array([toc(31, 3), 3])), 2880, 'three counted frames');
  assert.equal(opusSamples(new Uint8Array()), 0);
});

test('the identification header: OpusHead, version 1, mono, the pre-skip in 48 kHz samples, the input rate, no gain', () => {
  const head = opusHead(312, 16_000);
  const view = new DataView(head.buffer);
  assert.equal(head.length, 19);
  assert.equal(String.fromCharCode(...head.subarray(0, 8)), 'OpusHead');
  assert.deepEqual([head[8], head[9]], [1, 1]);
  assert.equal(view.getUint16(10, true), 312);
  assert.equal(view.getUint32(12, true), 16_000);
  assert.deepEqual([...head.subarray(16)], [0, 0, 0], 'gain 0, mapping family 0');
});

test('the Ogg file: header pages, then audio pages of a second each with their granule positions; the last trims the padding', () => {
  const sizes = Array.from({ length: 120 }, (_, index) => (index === 7 ? 300 : index === 8 ? 510 : 40 + (index % 9)));
  const packets = sizes.map((size, index) => new Uint8Array(size).fill(index % 251).map((value, at) => (at === 0 ? toc(9) : value)));
  const frames = 120 * 320 - 200; // with the pre-skip, the sound ends 288 samples (48 kHz) before the last packet's end
  const read = oggPages(packets, opusHead(312, 16_000), frames, 16_000).flatMap((page) => pages(page));
  assert.equal(read.length, 2 + 3, 'OpusHead, OpusTags, three audio pages (50 + 50 + 20 packets)');
  assert.deepEqual(read.map((page) => page.sequence), [0, 1, 2, 3, 4]);
  assert.equal(new Set(read.map((page) => page.serial)).size, 1, 'one stream');
  assert.deepEqual(read.map((page) => page.flags), [0x02, 0, 0, 0, 0x04], 'BOS first, EOS last');
  assert.equal(String.fromCharCode(...read[0].packets[0].subarray(0, 8)), 'OpusHead');
  assert.equal(String.fromCharCode(...read[1].packets[0].subarray(0, 8)), 'OpusTags');
  assert.deepEqual(read.map((page) => page.granule), [0, 0, 50 * 960, 100 * 960, 312 + frames * 3]);
  assert.ok(312 + frames * 3 < 120 * 960, 'the last granule is below the packets\' end: padding trimmed');
  assert.deepEqual(read.slice(2).flatMap((page) => page.packets), packets, 'every packet back in order, the long ones across lacing values');
  const large = Array.from({ length: 60 }, () => new Uint8Array(1_500).fill(toc(9))); // six lacing values each: 42 of them fill a page's 255
  const wide = oggPages(large, opusHead(312, 16_000), 60 * 320, 16_000).flatMap((page) => pages(page)).slice(2);
  assert.deepEqual([wide.map((page) => page.packets.length), wide.map((page) => page.granule)], [[42, 18], [42 * 960, 60 * 960]], 'large packets: fewer on a page');
});

test('the comment header carries the bar heights, and only such a file gives them back', () => {
  const peaks = Array.from({ length: 2 * LEVELS }, (_, second) => second + 1);
  const file = (levels?: number[]) => new Uint8Array(oggPages([new Uint8Array(40).fill(toc(9))], opusHead(312, 16_000), 320, 16_000, levels).flatMap((page) => [...page]));
  const tags = pages(file(peaks))[1].packets[0];
  const view = new DataView(tags.buffer, tags.byteOffset);
  assert.deepEqual([view.getUint32(8, true), String.fromCharCode(...tags.subarray(12, 18)), view.getUint32(18, true)], [6, 'Autark', 1], 'the vendor, then one comment');
  assert.equal(view.getUint32(22, true), tags.length - 26, 'the comment fills the rest of the packet');
  assert.deepEqual(writtenLevels(file(peaks)), Array.from({ length: LEVELS }, (_, bar) => Math.round(((2 * bar + 2) / (2 * LEVELS)) * 255)), 'the loudest second of each stretch, against the loudest of all');
  assert.deepEqual(writtenLevels(file([0, 0])), new Array(LEVELS).fill(0), 'silence, and fewer seconds than bars');
  assert.equal(writtenLevels(file()), undefined, 'an Ogg file without them');
  assert.equal(writtenLevels(new TextEncoder().encode(`RIFF AUTARK_LEVELS=${'ff'.repeat(LEVELS)}`)), undefined, 'no Ogg file');
  assert.equal(writtenLevels(new Uint8Array()), undefined);
});

/** A fake WebCodecs pair: what the encoders were configured with and given, and one 20 ms packet per 320 input frames.
 *  `breakAt`: the first encoder breaks at this piece of data; `hang`: a flush waits for release(), and close() rejects it as the real one does. */
function fakeCodecs(options: { supported?: boolean; failFlush?: boolean; failEncode?: boolean; breakAt?: number; hang?: boolean } = {}) {
  const seen = { config: undefined as unknown, data: [] as Array<{ format: string; frames: number; rate: number; timestamp: number; bytes: number }>, open: 0, encoders: 0, closed: 0, flushing: false };
  let release: () => void = () => undefined;
  class FakeAudioData {
    readonly init: AudioDataInit;
    constructor(init: AudioDataInit) { this.init = init; seen.open += 1; seen.data.push({ format: init.format, frames: init.numberOfFrames, rate: init.sampleRate, timestamp: init.timestamp, bytes: (init.data as Uint8Array).byteLength }); }
    close() { seen.open -= 1; }
  }
  type Output = (chunk: { byteLength: number; copyTo(target: Uint8Array): void }) => void;
  class FakeAudioEncoder {
    static async isConfigSupported(config: AudioEncoderConfig) { return { supported: options.supported !== false, config }; }
    state = 'unconfigured';
    private readonly output: Output;
    private pending = 0;
    private given = 0;
    private abort: (error: Error) => void = () => undefined;
    private readonly first = seen.encoders === 0;
    constructor(init: { output: Output; error: (error: Error) => void }) { this.output = init.output; seen.encoders += 1; }
    configure(config: AudioEncoderConfig) { seen.config = config; this.state = 'configured'; }
    encode(data: FakeAudioData) {
      this.given += 1;
      if (options.failEncode || this.state === 'closed' || (this.first && this.given === options.breakAt)) throw new Error('codec is closed');
      this.pending += data.init.numberOfFrames;
      for (; this.pending >= 320; this.pending -= 320) this.output({ byteLength: 60, copyTo: (target) => { target.fill(1); target[0] = toc(9); } });
    }
    async flush() {
      if (options.failFlush) throw new Error('encoder broke');
      if (this.state === 'closed') throw new Error('InvalidStateError'); // as the specification has it
      if (options.hang) await new Promise<void>((resolve, reject) => { seen.flushing = true; release = resolve; this.abort = reject; });
      if (this.pending) { this.output({ byteLength: 60, copyTo: (target) => { target.fill(1); target[0] = toc(9); } }); this.pending = 0; }
    }
    close() { this.state = 'closed'; seen.closed += 1; this.abort(new Error('closed')); }
  }
  const globals = globalThis as unknown as Record<string, unknown>;
  globals.AudioEncoder = FakeAudioEncoder;
  globals.AudioData = FakeAudioData;
  return { seen, release: () => release(), restore: () => { delete globals.AudioEncoder; delete globals.AudioData; } };
}

/** Lets what is under way go on until `there` (without timers: a test may hold those). */
async function until(there: () => boolean): Promise<void> {
  for (let turn = 0; turn < 20_000 && !there(); turn += 1) await new Promise((resolve) => { setImmediate(resolve); });
  assert.ok(there(), 'it came to that');
}

const MINUTE = new Blob([new Uint8Array(32_000 * 60)]);
/** `minutes` of a take, piece by piece. */
function spoken(minutes: number): CompactTake {
  const compact = new CompactTake(16_000);
  for (let minute = 0; minute < minutes; minute += 1) compact.add(MINUTE);
  return compact;
}
const lastGranule = async (file: Blob) => pages(new Uint8Array(await file.arrayBuffer())).at(-1)!.granule;

/** `frames` of PCM16 in 32 ms blocks, then an odd 3-byte block (its half sample is dropped). */
function take(frames: number): Blob[] {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 0; at < frames * 2; at += 1024) chunks.push(new Uint8Array(Math.min(1024, frames * 2 - at)));
  return [...chunks, new Uint8Array(3)].map((chunk) => new Blob([chunk]));
}

test('oggOpus encodes the sound a second per AudioData with the page\'s own encoder and returns an Ogg Opus blob', async () => {
  const codecs = fakeCodecs();
  try {
    const blob = await oggOpus(take(40_000), 16_000);
    assert.ok(blob);
    assert.equal(blob.type, 'audio/ogg');
    assert.deepEqual(codecs.seen.config, { codec: 'opus', sampleRate: 16_000, numberOfChannels: 1, bitrate: 40_000, opus: { complexity: 5, application: 'voip', signal: 'voice' } }, 'the setting speech recognition was measured with (PR #1112): another one needs that measurement again');
    assert.deepEqual(codecs.seen.data.map((data) => [data.frames, data.timestamp]), [[16_000, 0], [16_000, 1_000_000], [8001, 2_000_000]], '2.5 s plus one whole sample of the odd block');
    assert.ok(codecs.seen.data.every((data) => data.format === 's16' && data.rate === 16_000 && data.bytes === data.frames * 2));
    const read = pages(new Uint8Array(await blob.arrayBuffer()));
    assert.equal(new DataView(read[0].packets[0].buffer).getUint16(10, true), 312, 'its own pre-skip in 48 kHz samples');
    assert.equal(read.at(-1)!.granule, 312 + 40_001 * 3, 'ends where the sound ends');
    assert.deepEqual([codecs.seen.closed, codecs.seen.open], [1, 0], 'the encoder is closed, and so is every AudioData');
  } finally { codecs.restore(); }
});

test('the bar heights come from the sound: the loudest sample of each second', async () => {
  const codecs = fakeCodecs();
  try {
    const sound = new Int16Array(16_000 * LEVELS);
    sound[16_000 * 3 + 5] = -32_768;
    sound[16_000 * 7 + 9] = 16_384;
    const file = await oggOpus([new Blob([sound])], 16_000);
    const levels = writtenLevels(new Uint8Array(await file!.arrayBuffer()));
    assert.deepEqual(levels?.map((level, bar) => [bar, level]).filter(([, level]) => level), [[3, 255], [7, 128]]);
  } finally { codecs.restore(); }
});

test('without an encoder, without Opus, after an encoder error or once ended there is no compact file (the message stays a WAV)', async () => {
  assert.equal(await oggOpus(take(16_000), 16_000), undefined, 'no AudioEncoder here');
  for (const [options, closed] of [[{ supported: false }, 0], [{ failFlush: true }, 1], [{ failEncode: true }, 1]] as const) {
    const codecs = fakeCodecs(options);
    try {
      assert.equal(await oggOpus(take(16_000), 16_000), undefined, JSON.stringify(options));
      assert.deepEqual([codecs.seen.closed, codecs.seen.open], [closed, 0], `closed: ${JSON.stringify(options)}`);
    } finally { codecs.restore(); }
  }
  const codecs = fakeCodecs();
  try {
    assert.equal(await oggOpus(take(16_000), 16_000, AbortSignal.abort()), undefined);
    assert.equal(codecs.seen.encoders, 0, 'ended before it began: no encoder');
  } finally { codecs.restore(); }
});

test('a take is encoded while it is spoken: only the last piece is left for the end', async () => {
  const codecs = fakeCodecs();
  try {
    const compact = spoken(2);
    await until(() => true);
    assert.equal(codecs.seen.encoders, 0, 'two minutes: most takes end here and need no encoder');
    compact.add(MINUTE);
    await until(() => codecs.seen.data.length === 180);
    compact.add(MINUTE);
    compact.add(MINUTE);
    await until(() => codecs.seen.data.length === 300);
    assert.equal(codecs.seen.closed, 0, 'it waits for the next piece');
    const file = await compact.file();
    assert.equal(file?.type, 'audio/ogg');
    assert.equal(await lastGranule(file!), 300 * 48_000, 'five minutes, every piece once (this encoder has no look-ahead)');
    assert.deepEqual([codecs.seen.data.length, codecs.seen.encoders, codecs.seen.closed, codecs.seen.open], [300, 1, 1, 0]);
  } finally { codecs.restore(); }
});

test('only a take that is large as a WAV goes compact', async () => {
  const codecs = fakeCodecs();
  try {
    const short = new CompactTake(16_000);
    short.add(new Blob([new Uint8Array(COMPACT_FROM)]));
    assert.equal(await short.file(), undefined, 'short: the WAV it is');
    const long = new CompactTake(16_000);
    long.add(new Blob([new Uint8Array(COMPACT_FROM)]));
    long.add(new Blob([new Uint8Array(2)]));
    assert.equal((await long.file())?.type, 'audio/ogg');
    await until(() => codecs.seen.closed === codecs.seen.encoders);
  } finally { codecs.restore(); }
});

test('an encoder that breaks while the person speaks starts again from the first piece; one that always breaks is given up', async () => {
  const once = fakeCodecs({ breakAt: 200 });
  try {
    const file = await spoken(5).file();
    assert.equal(await lastGranule(file!), 300 * 48_000, 'nothing is missing');
    assert.deepEqual([once.seen.encoders, once.seen.closed, once.seen.open], [2, 2, 0]);
  } finally { once.restore(); }
  const always = fakeCodecs({ failFlush: true });
  try {
    assert.equal(await spoken(5).file(), undefined);
    assert.deepEqual([always.seen.encoders, always.seen.closed], [3, 3]);
  } finally { always.restore(); }
});

test('a file that is not done has its time: 20 s in view, 5 min out of view when it is the only sound, and a page that slept loses none', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const page = { hidden: false };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  const turns = async () => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  const pass = async (ms: number) => { for (let at = 0; at < ms; at += 1_000) { t.mock.timers.tick(1_000); await turns(); } };
  const hide = async (ms: number) => { page.hidden = true; await pass(ms); page.hidden = false; };
  /** Whether a take still waits after `meanwhile`; if so, it gets its file as soon as the encoder is done. */
  const waits = async (only: boolean, meanwhile: () => Promise<void>) => {
    const codecs = fakeCodecs({ hang: true });
    try {
      let given = false;
      const file = spoken(5).file(only).finally(() => { given = true; });
      await until(() => codecs.seen.flushing);
      await meanwhile();
      const still = !given;
      codecs.release();
      assert.equal((await file)?.type, still ? 'audio/ogg' : undefined);
      await until(() => codecs.seen.closed === 1);
      assert.deepEqual([codecs.seen.encoders, codecs.seen.open], [1, 0], 'given up: it does not start again');
      return still;
    } finally { codecs.restore(); }
  };
  try {
    for (const only of [false, true]) {
      assert.equal(await waits(only, () => pass(COMPACT_WITHIN_MS - 1_000)), true, 'in view');
      assert.equal(await waits(only, () => pass(COMPACT_WITHIN_MS)), false, 'in view, its time is over');
      assert.equal(await waits(only, async () => { t.mock.timers.tick(3_600_000); await turns(); }), true, 'frozen for an hour: that is one step');
    }
    assert.equal(await waits(false, () => hide(COMPACT_WITHIN_MS)), false, 'out of view, with a WAV to fall back on: the words go out');
    assert.equal(await waits(true, () => hide(HIDDEN_WITHIN_MS - 1_000)), true, 'out of view, the only sound: it waits on');
    assert.equal(await waits(true, async () => { await hide(HIDDEN_WITHIN_MS - 1_000); await pass(COMPACT_WITHIN_MS - 1_000); }), true, 'shown again: its time in view is still whole');
    assert.equal(await waits(true, () => hide(HIDDEN_WITHIN_MS)), false, 'at some time the words go without it');
    const jump = async (ms: number) => { page.hidden = true; t.mock.timers.tick(ms); await turns(); page.hidden = false; };
    for (const minutes of [6, 60]) assert.equal(await waits(true, () => jump(minutes * 60_000)), true, `out of view, the PC asleep for ${minutes} minutes: the encoder had no time either`);
    assert.equal(await waits(true, async () => { for (let minute = 0; minute < 4; minute += 1) await jump(60_000); }), true, 'timers that come once a minute');
    assert.equal(await waits(true, async () => { for (let minute = 0; minute < 5; minute += 1) await jump(60_000); }), false, 'they count in full: five of them are five minutes');
  } finally { Reflect.deleteProperty(globalThis, 'document'); }
});

test('a cancelled take closes its encoder at once and takes no more pieces; one that only ends closes by itself', async () => {
  const codecs = fakeCodecs();
  try {
    const cancelled = spoken(5);
    await until(() => codecs.seen.data.length === 300);
    cancelled.cancel();
    assert.equal(codecs.seen.closed, 1);
    cancelled.add(MINUTE);
    assert.equal(await cancelled.file(), undefined);
    assert.deepEqual([codecs.seen.encoders, codecs.seen.data.length], [1, 300]);
    const kept = spoken(5);
    kept.end();
    await until(() => codecs.seen.closed === 2);
  } finally { codecs.restore(); }
});
