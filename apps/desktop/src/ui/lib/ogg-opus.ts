// A long voice message as a compact file (owner 25.12.2026: "ob das irgendwie besser kompaktet werden kann, aber auf jeden
// Fall kann das trotzdem eine Sprachnachricht da sein"): 16 kHz mono PCM16, encoded by the page's own WebCodecs
// AudioEncoder as Opus, in a minimal Ogg stream (RFC 7845: an OpusHead page, an OpusTags page, then audio pages of about a
// second with their CRC and granule positions in 48 kHz samples; the last page trims the encoder's padding).
// CompactTake encodes while the person still speaks: each piece of the take goes to the encoder as it is cut, so a Send
// waits only for the last one, not for the whole take (measured times: PR #1112). Out of view is another matter: Chrome
// gives a hidden tab the lowest priority, and on a PC at full load the last piece was not done after 45 s, but 1 s after
// the page was shown again (Chrome 159, 25.12.2026, at 32 kbit/s; see file()).
// The file carries its own bar heights as a comment (AUTARK_LEVELS), so the player draws them without decoding an hour of
// sound (chat/voice-peaks.ts).
// Only the finished message is compact, never the pieces a dictation is heard from: every way of hearing reads those as
// WAVs (lib/dictation.ts). A page without AudioEncoder or Opus in it, an encoder error or an encoder that is not done in
// time gives undefined and never throws – the words are already there, and the caller goes on with the WAV.
// Owns: from which size a voice message goes compact, the encoder call, the Ogg writer and the written bar heights.
// Never: uploads or keeps audio.

/** A voice message larger than this as a WAV (about 4 min 20 s) goes compact. A shorter one stays the WAV it is: a model that
 *  hears gets it as it is, and so does a runtime without a window, which has no decoder for Ogg. A longer WAV was neither
 *  played in the chat (files.ts PREVIEW_MAX) nor, over 20 MB, a voice message at all. */
export const COMPACT_FROM = 8 * 1024 * 1024;
/** What the encoder aims at. Spoken German came out at 34 to 36 kbit/s: a minute is about 0.27 MB instead of the WAV's 1.92 MB. */
export const OPUS_BITRATE = 40_000;
/** libopus' effort, 0 to 10. Chrome's own 9 takes longer, and this is the one the recognizers were asked about (below). */
export const OPUS_COMPLEXITY = 5;
/** The last two say that it is speech; without them libopus coded a voice in its mode for music. Rate and mode were chosen
 *  together, by how well two recognizers hear the file (PR #1112): in 300 sentences like this at most 0.06 words in a hundred
 *  more came out wrong than from the WAV. In 207 others with noise 32 kbit/s cost up to 1.5, and 2.1 when told it is speech.
 *  TypeScript's own types do not know the two; a browser from before they existed passes over them. */
export const OPUS_SPEECH = { complexity: OPUS_COMPLEXITY, application: 'voip', signal: 'voice' };
/** How long a finished take waits for its compact file in a page that is in view. */
export const COMPACT_WITHIN_MS = 20_000;
/** How long out of view when the message has no other sound: shown again, the page is done in a moment. */
export const HIDDEN_WITHIN_MS = 5 * 60_000;
const STEP_MS = 1_000;
/** What one step of that counts at most: a page out of view gets its timers only once a minute, and a PC asleep or a frozen page gave the encoder no time. */
const STEP_COUNTS_MS = 60_000;
/** Bar heights written into the file: as many as the player draws. */
export const LEVELS = 48;
/** The written bar heights stand within the first bytes of the file. */
export const LEVELS_WITHIN = 512;
/** An encoder that broke (the page may take an idle one back during a long silence) starts again from the first piece. */
const TRIES = 3;
/** libopus' lookahead (6.5 ms) in 48 kHz samples: the pre-skip. Chromium's own header names it in input samples (104
 *  at 16 kHz, measured 16.11.2026), which would leave 4.3 ms of delay, so the file carries its own header. */
const PRE_SKIP = 312;
/** Audio packets per Ogg page (20 ms each: one page a second). */
const PAGE_PACKETS = 50;
const SERIAL = 0x4155_544b; // one stream per file; any fixed number serves
const BOS = 0x02;
const EOS = 0x04;
const LEVELS_TAG = 'AUTARK_LEVELS=';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index << 24;
    for (let bit = 0; bit < 8; bit++) value = value & 0x8000_0000 ? (value << 1) ^ 0x04c1_1db7 : value << 1;
    table[index] = value >>> 0;
  }
  return table;
})();

/** Ogg's CRC32 (polynomial 0x04c11db7, no reflection, start 0) of a page whose CRC field is zero. */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  return crc;
}

/** A packet's length in 48 kHz samples, read from its TOC byte (RFC 6716 3.1). */
export function opusSamples(packet: Uint8Array): number {
  if (!packet.length) return 0;
  const config = packet[0] >> 3;
  const tenths = config < 12 ? [100, 200, 400, 600][config % 4] : config < 16 ? [100, 200][config % 2] : [25, 50, 100, 200][config % 4];
  const code = packet[0] & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : (packet[1] ?? 0) & 0x3f;
  return (frames * tenths * 48) / 10;
}

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

/** The identification header (19 bytes): mono, the pre-skip, the input rate, no gain, mapping family 0. */
export function opusHead(preSkip: number, inputRate: number): Uint8Array {
  const out = new Uint8Array(19);
  const view = new DataView(out.buffer);
  out.set(ascii('OpusHead'));
  out[8] = 1;
  out[9] = 1;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, inputRate, true);
  return out;
}

/** The comment header: the vendor, and the bar heights as its one comment (`peaks`: the loudest sample of each second; none: no comment). */
function opusTags(peaks: readonly number[]): Uint8Array {
  const vendor = ascii('Autark');
  const comment = peaks.length ? ascii(LEVELS_TAG + folded(peaks)) : [];
  const out = new Uint8Array(8 + 4 + vendor.length + 4 + (comment.length ? 4 + comment.length : 0));
  const view = new DataView(out.buffer);
  out.set(ascii('OpusTags'));
  view.setUint32(8, vendor.length, true);
  out.set(vendor, 12);
  if (comment.length) {
    view.setUint32(12 + vendor.length, 1, true);
    view.setUint32(16 + vendor.length, comment.length, true);
    out.set(comment, 20 + vendor.length);
  }
  return out;
}

/** LEVELS bar heights, each the loudest of its stretch against the loudest of all, as two hex digits. */
function folded(peaks: readonly number[]): string {
  const most = (values: readonly number[]) => values.reduce((high, value) => Math.max(high, value), 0);
  const loudest = most(peaks) || 1;
  return Array.from({ length: LEVELS }, (_, bar) => {
    const from = Math.floor((bar * peaks.length) / LEVELS);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / LEVELS));
    return Math.round((most(peaks.slice(from, to)) / loudest) * 255).toString(16).padStart(2, '0');
  }).join('');
}

/** The bar heights (0 to 255) a compact voice message carries, read from its first LEVELS_WITHIN bytes; undefined for any other file. */
export function writtenLevels(start: Uint8Array): number[] | undefined {
  const text = String.fromCharCode(...start.subarray(0, LEVELS_WITHIN));
  const hex = text.startsWith('OggS') ? new RegExp(`${LEVELS_TAG}((?:[0-9a-f]{2}){${LEVELS}})`).exec(text)?.[1] : undefined;
  return hex?.match(/../g)?.map((level) => parseInt(level, 16));
}

function oggPage(packets: readonly Uint8Array[], granule: number, flags: number, sequence: number): Uint8Array {
  const lacing: number[] = [];
  for (const packet of packets) {
    for (let left = packet.length; left >= 255; left -= 255) lacing.push(255);
    lacing.push(packet.length % 255);
  }
  const out = new Uint8Array(27 + lacing.length + packets.reduce((total, packet) => total + packet.length, 0));
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53]); // OggS, version 0
  out[5] = flags;
  view.setUint32(6, granule % 2 ** 32, true);
  view.setUint32(10, Math.floor(granule / 2 ** 32), true);
  view.setUint32(14, SERIAL, true);
  view.setUint32(18, sequence, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let offset = 27 + lacing.length;
  for (const packet of packets) { out.set(packet, offset); offset += packet.length; }
  view.setUint32(22, oggCrc(out), true);
  return out;
}

/** The Ogg Opus file of encoded packets, page by page; `frames` input samples at `inputRate` mark where the sound ends, `peaks` (the loudest sample of each second) become its bar heights. */
export function oggPages(packets: readonly Uint8Array[], head: Uint8Array, frames: number, inputRate: number, peaks: readonly number[] = []): Uint8Array[] {
  const pages = [oggPage([head], 0, BOS, 0), oggPage([opusTags(peaks)], 0, 0, 1)];
  const end = (head[10] | (head[11] << 8)) + Math.round((frames * 48_000) / inputRate);
  let total = 0;
  let previous = 0;
  for (let at = 0; at < packets.length;) {
    const page: Uint8Array[] = [];
    let segments = 0;
    while (at < packets.length && page.length < PAGE_PACKETS && (!page.length || segments + Math.floor(packets[at].length / 255) + 1 <= 255)) {
      segments += Math.floor(packets[at].length / 255) + 1;
      total += opusSamples(packets[at]);
      page.push(packets[at++]);
    }
    const last = at === packets.length;
    const granule = last ? Math.max(previous, Math.min(total, end)) : total; // the last page trims the padding
    pages.push(oggPage(page, granule, last ? EOS : 0, pages.length));
    previous = granule;
  }
  return pages;
}

/** PCM16 mono in parts, all there or still coming. */
type Sound = Iterable<Blob> | AsyncIterable<Blob>;

/** The sound second by second, one part in memory at a time: whole PCM16 samples across the parts' borders; half a sample at the very end is dropped. */
async function* seconds(pcm: Sound, rate: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const size = rate * 2;
  let second = new Uint8Array(size);
  let filled = 0;
  for await (const blob of pcm) {
    const chunk = new Uint8Array(await blob.arrayBuffer());
    for (let at = 0; at < chunk.length;) {
      const part = chunk.subarray(at, at + size - filled);
      second.set(part, filled);
      filled += part.length;
      at += part.length;
      if (filled === size) { yield second; second = new Uint8Array(size); filled = 0; }
    }
  }
  if (filled >= 2) yield second.slice(0, filled & ~1);
}

/** PCM16 mono as an Ogg Opus blob, or undefined when this page cannot encode it (see the header) or `signal` ended it. */
export async function oggOpus(pcm: Sound, rate: number, signal?: AbortSignal): Promise<Blob | undefined> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return undefined;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate: OPUS_BITRATE, opus: OPUS_SPEECH };
  let encoder: AudioEncoder | undefined;
  const close = () => { try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch { /* closed by its error */ } };
  const packets: Uint8Array[] = [];
  const peaks: number[] = [];
  try {
    if (!(await AudioEncoder.isConfigSupported(config)).supported || signal?.aborted) return undefined;
    signal?.addEventListener('abort', close, { once: true }); // a flush still running rejects with it
    encoder = new AudioEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        packets.push(bytes);
      },
      error: () => undefined, // flush() rejects with it, and encode() throws once it is closed
    });
    encoder.configure(config);
    let frames = 0;
    for await (const second of seconds(pcm, rate)) {
      const numberOfFrames = second.length / 2;
      const data = new AudioData({ format: 's16', sampleRate: rate, numberOfChannels: 1, numberOfFrames, timestamp: Math.round((frames * 1e6) / rate), data: second });
      try { encoder.encode(data); } finally { data.close(); }
      frames += numberOfFrames;
      peaks.push(new Int16Array(second.buffer).reduce((high, sample) => Math.max(high, Math.abs(sample)), 0));
    }
    await encoder.flush();
    if (!packets.length) return undefined;
    return new Blob(oggPages(packets, opusHead(PRE_SKIP, rate), frames, rate, peaks) as BlobPart[], { type: 'audio/ogg' });
  } catch {
    return undefined;
  } finally {
    signal?.removeEventListener('abort', close);
    close();
  }
}

/** A take's compact file, encoded while it is still being spoken (from half of COMPACT_FROM on: most takes are short and need no encoder). */
export class CompactTake {
  private readonly rate: number;
  private readonly stop = new AbortController();
  private parts: Blob[] = [];
  private bytes = 0;
  private ended = false;
  private wake: () => void = () => undefined;
  private running: Promise<Blob | undefined> | undefined;

  constructor(rate: number) {
    this.rate = rate;
  }

  /** The take's next piece (PCM16 mono). */
  add(pcm: Blob): void {
    if (this.ended) return;
    this.parts.push(pcm);
    this.bytes += pcm.size;
    if (this.bytes > COMPACT_FROM / 2) this.running ??= this.encode();
    this.wake();
  }

  /** No more pieces: the encoder finishes and closes by itself, whether or not anyone asks for the file. */
  end(): void {
    this.ended = true;
    this.wake();
  }

  /** Nobody wants the file any more. */
  cancel(): void {
    this.stop.abort();
    this.parts = [];
    this.end();
  }

  /** Ends the take and gives its file; undefined when it is short enough as a WAV, this page cannot encode it, or its time
   *  is over. `only`: as a WAV it is too large for a file, so without this one the message would lose its sound. */
  async file(only = false): Promise<Blob | undefined> {
    this.end();
    try {
      return this.bytes > COMPACT_FROM ? await Promise.race([this.running, this.timeOver(only ? HIDDEN_WITHIN_MS : COMPACT_WITHIN_MS)]) : undefined;
    } finally {
      this.cancel();
    }
  }

  /** COMPACT_WITHIN_MS in view, or `hidden` since the Stop when it is out of view by then. Both are counted in steps, so a pause of the whole page costs one. */
  private async timeOver(hidden: number): Promise<undefined> {
    let last = Date.now();
    for (let seen = 0, waited = 0; seen < COMPACT_WITHIN_MS && !this.stop.signal.aborted;) {
      await new Promise((resolve) => { setTimeout(resolve, STEP_MS); });
      const now = Date.now();
      waited += Math.min(Math.max(now - last, 0), STEP_COUNTS_MS);
      last = now;
      if (typeof document === 'undefined' || !document.hidden) seen += STEP_MS;
      else if (waited >= hidden) return;
    }
  }

  private async encode(): Promise<Blob | undefined> {
    for (let tries = 0; tries < TRIES && !this.stop.signal.aborted; tries += 1) {
      const file = await oggOpus(this.spoken(), this.rate, this.stop.signal);
      if (file) return file;
    }
    return undefined;
  }

  /** Every piece from the first on, waiting for the next one until the take ends. */
  private async *spoken(): AsyncGenerator<Blob> {
    for (let at = 0; ; at += 1) {
      while (at >= this.parts.length) {
        if (this.ended) return;
        await new Promise<void>((resolve) => { this.wake = resolve; });
      }
      yield this.parts[at];
    }
  }
}
