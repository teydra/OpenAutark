// A long voice message as a compact file (owner 25.12.2026: "ob das irgendwie besser kompaktet werden kann, aber auf jeden
// Fall kann das trotzdem eine Sprachnachricht da sein"): 16 kHz mono PCM16, encoded by the page's own WebCodecs
// AudioEncoder as Opus, in a minimal Ogg stream (RFC 7845: an OpusHead page, an OpusTags page, then audio pages of about a
// second with their CRC and granule positions in 48 kHz samples; the last page trims the encoder's padding).
// Only the finished message is compact, never the pieces a dictation is heard from: every way of hearing reads those as
// WAVs (lib/dictation.ts). A page without AudioEncoder or Opus in it, an encoder error or an encoder that stands still
// gives undefined and never throws – the words are already there, and the caller goes on with the WAV.
// Measured 25.12.2026 in Chrome 159 on made-up German speech, the PC at full load: ten minutes are 2.5 MB instead of
// 19.2 MB, encoded in 7 s; an hour is 14.9 MB instead of 115 MB, in 51 s. Both play and seek to the exact length.
// Owns: from which size a voice message goes compact, the encoder call and the Ogg writer. Never: uploads or keeps audio.

/** A voice message larger than this as a WAV (about 4 min 20 s) goes compact. A shorter one stays the WAV it is: a model that
 *  hears gets it as it is, and so does a runtime without a window, which has no decoder for Ogg. A longer WAV was neither
 *  played in the chat (files.ts PREVIEW_MAX) nor, over 20 MB, a voice message at all. */
export const COMPACT_FROM = 8 * 1024 * 1024;
/** Opus bit rate for wideband speech: a minute is about a quarter of a megabyte instead of the WAV's 1.92 MB. */
export const OPUS_BITRATE = 32_000;
/** libopus' effort, 0 to 10. The words wait for the encoder, and Chrome's own 9 takes almost four times as long (five minutes of
 *  sound: 11 s against 3 s on a PC at full load) without coming closer to the original's spectrum, in clean or in noisy speech. */
export const OPUS_COMPLEXITY = 5;
/** An encoder that gave nothing twice in a row after this long stands still; a slow one goes on. (Twice: a page the phone had frozen finds one such turn over when it wakes.) */
export const STALL_MS = 10_000;
/** libopus' lookahead (6.5 ms) in 48 kHz samples: the pre-skip. Chromium's own header names it in input samples (104
 *  at 16 kHz, measured 16.11.2026), which would leave 4.3 ms of delay, so the file carries its own header. */
const PRE_SKIP = 312;
/** Seconds of sound handed to the encoder before it has worked some off (its queue holds copies of them). */
const QUEUE = 30;
/** Audio packets per Ogg page (20 ms each: one page a second). */
const PAGE_PACKETS = 50;
const SERIAL = 0x4155_544b; // one stream per file; any fixed number serves
const BOS = 0x02;
const EOS = 0x04;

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

/** The identification header (19 bytes): mono, the pre-skip, the input rate, no gain, mapping family 0. */
export function opusHead(preSkip: number, inputRate: number): Uint8Array {
  const out = new Uint8Array(19);
  const view = new DataView(out.buffer);
  out.set([...'OpusHead'].map((char) => char.charCodeAt(0)));
  out[8] = 1;
  out[9] = 1;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, inputRate, true);
  return out;
}

function opusTags(): Uint8Array {
  const vendor = [...'Autark'].map((char) => char.charCodeAt(0));
  const out = new Uint8Array(8 + 4 + vendor.length + 4);
  out.set([...'OpusTags'].map((char) => char.charCodeAt(0)));
  new DataView(out.buffer).setUint32(8, vendor.length, true);
  out.set(vendor, 12);
  return out; // no user comments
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

/** The Ogg Opus file of encoded packets, page by page; `frames` input samples at `inputRate` mark where the sound ends. */
export function oggPages(packets: readonly Uint8Array[], head: Uint8Array, frames: number, inputRate: number): Uint8Array[] {
  const pages = [oggPage([head], 0, BOS, 0), oggPage([opusTags()], 0, 0, 1)];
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

/** The sound second by second, one part in memory at a time: whole PCM16 samples across the parts' borders; half a sample at the very end is dropped. */
async function* seconds(pcm: readonly Blob[], rate: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const size = rate * 2;
  let second = new Uint8Array(size);
  let filled = 0;
  for (const blob of pcm) {
    const chunk = new Uint8Array(await blob.arrayBuffer());
    for (let at = 0; at < chunk.length;) {
      const part = chunk.subarray(at, at + size - filled);
      second.set(part, filled);
      filled += part.length;
      at += part.length;
      if (filled === size) { yield second; second = new Uint8Array(size); filled = 0; }
    }
  }
  if (filled >= 2) yield second.subarray(0, filled & ~1);
}

/** A voice message's sound (PCM16 mono, in parts) as a compact file, or undefined: it is short enough as a WAV, or this page cannot encode it. */
export async function compactSound(pcm: readonly Blob[], rate: number): Promise<Blob | undefined> {
  return pcm.reduce((bytes, part) => bytes + part.size, 0) > COMPACT_FROM ? oggOpus(pcm, rate) : undefined;
}

/** PCM16 mono as an Ogg Opus blob, or undefined when this page cannot encode it (see the header). `stallMs`: tests. */
export async function oggOpus(pcm: readonly Blob[], rate: number, stallMs = STALL_MS): Promise<Blob | undefined> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return undefined;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate: OPUS_BITRATE, opus: { complexity: OPUS_COMPLEXITY } };
  let encoder: AudioEncoder | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const packets: Uint8Array[] = [];
  const stalled = new Promise<never>((_, reject) => {
    let seen = 0;
    let idle = 0;
    timer = setInterval(() => {
      idle = packets.length === seen ? idle + 1 : 0;
      seen = packets.length;
      if (idle === 2) reject(new Error('the encoder stands still'));
    }, stallMs);
  });
  stalled.catch(() => undefined); // also when nothing waits for it any more
  try {
    if (!(await Promise.race([AudioEncoder.isConfigSupported(config), stalled])).supported) return undefined;
    const running = encoder = new AudioEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        packets.push(bytes);
      },
      error: () => undefined, // flush() rejects with it, and encode() throws once it is closed
    });
    running.configure(config);
    let frames = 0;
    for await (const second of seconds(pcm, rate)) {
      const numberOfFrames = second.length / 2;
      const data = new AudioData({ format: 's16', sampleRate: rate, numberOfChannels: 1, numberOfFrames, timestamp: Math.round((frames * 1e6) / rate), data: second });
      running.encode(data);
      data.close();
      frames += numberOfFrames;
      while (running.encodeQueueSize > QUEUE) await Promise.race([new Promise((resolve) => { setTimeout(resolve, 5); }), stalled]);
    }
    await Promise.race([running.flush(), stalled]);
    if (!packets.length) return undefined;
    return new Blob(oggPages(packets, opusHead(PRE_SKIP, rate), frames, rate) as BlobPart[], { type: 'audio/ogg' });
  } catch {
    return undefined;
  } finally {
    clearInterval(timer);
    try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch { /* closed by its error */ }
  }
}
