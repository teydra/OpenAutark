// A voice message's waveform (wish 20.12.2026: "the player has a waveform and seeking", VoicePlayer.tsx): a long voice
// message of our own carries its bar heights (lib/ogg-opus.ts); any other recording is decoded once at a low rate
// (OfflineAudioContext, 3 kHz mono is plenty for bar heights) and folded into PEAK_BARS levels. Both are kept per file for
// the page's life. A file that cannot be read or decoded here (or is too big to decode in the page) gets no levels: the
// player then draws even bars and still seeks. The seek and time helpers are plain, for the tests.
// Owns: the levels, their cache and the seek arithmetic. Never: plays, renders, reads the DOM or fetches.

import { LEVELS_WITHIN, writtenLevels } from '../lib/ogg-opus.ts';

/** Bars across a voice message's player. */
export const PEAK_BARS = 48;
/** Larger recordings are not decoded for their bars (a 20-minute WAV at 16 kHz is about 38 MB). */
export const PEAKS_MAX_BYTES = 48 * 1024 * 1024;
/** The same for a compressed one, which the page unpacks to 48 kHz first: five minutes of speech take about 200 MB of memory (measured 25.12.2026). */
export const PACKED_MAX_BYTES = 2.5 * 1024 * 1024;
const DECODE_RATE = 3000;

/** `bars` levels 0..1 (the loudest bar 1), each the peak of its stretch; a quiet stretch keeps a small floor. */
export function peaksOf(samples: ArrayLike<number>, bars: number = PEAK_BARS): number[] {
  const out = new Array<number>(bars).fill(0);
  if (!samples.length) return out;
  const step = samples.length / bars;
  for (let bar = 0; bar < bars; bar += 1) {
    const from = Math.floor(bar * step);
    const to = Math.max(from + 1, Math.floor((bar + 1) * step));
    let peak = 0;
    for (let i = from; i < to && i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
    out[bar] = peak;
  }
  const loudest = Math.max(...out);
  return out.map((peak) => (loudest > 0 ? Math.max(0.08, Math.sqrt(peak / loudest)) : 0.08));
}

/** The share 0..1 of the recording at `x` across a bar box from `left`, `width` wide. */
export function seekShare(x: number, left: number, width: number): number {
  if (!(width > 0)) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}

/** Where a key moves the playhead (seconds), or undefined for a key the player leaves alone. */
export function keySeek(key: string, at: number, duration: number): number | undefined {
  if (!(duration > 0)) return undefined;
  const step = Math.min(5, duration / 10);
  const to = key === 'ArrowRight' || key === 'ArrowUp' ? at + step
    : key === 'ArrowLeft' || key === 'ArrowDown' ? at - step
      : key === 'Home' ? 0 : key === 'End' ? duration : undefined;
  return to === undefined ? undefined : Math.min(duration, Math.max(0, to));
}

/** m:ss (h:mm:ss from an hour), for the time beside the bars. */
export function clock(seconds: number): string {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60];
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

const known = new Map<string, Promise<number[] | null>>();

/**
 * The levels of a file (once per file id); null when this page cannot decode it. `bytes`: the loaded file itself
 * (lib/files.ts fileBlob) – never a fetch of its blob: URL, which the desktop page's CSP refuses (connect-src).
 * Without bytes yet: null, not kept, so the next draw with them decodes. Fewer bytes than `size` are the file's start
 * (shown-url.ts, a large one): the levels it carries, else even bars – a decoded start would pass for the whole.
 */
export function loadPeaks(fileId: string, bytes: Blob | undefined, size: number): Promise<number[] | null> {
  let levels = known.get(fileId);
  if (levels) return levels;
  if (!bytes && size <= PEAKS_MAX_BYTES) return Promise.resolve(null);
  levels = bytes ? readPeaks(bytes, size) : Promise.resolve(null);
  known.set(fileId, levels);
  return levels;
}

async function readPeaks(file: Blob, size: number): Promise<number[] | null> {
  try {
    const start = new Uint8Array(await file.slice(0, LEVELS_WITHIN).arrayBuffer());
    const written = writtenLevels(start);
    if (written) return peaksOf(written);
    if (size > PEAKS_MAX_BYTES || file.size < size) return null;
    const wav = String.fromCharCode(...start.subarray(0, 4)) === 'RIFF';
    if (typeof OfflineAudioContext === 'undefined' || (!wav && file.size > PACKED_MAX_BYTES)) return null;
    const bytes = await file.arrayBuffer();
    const decoded = await new OfflineAudioContext(1, 1, DECODE_RATE).decodeAudioData(bytes);
    return peaksOf(decoded.getChannelData(0));
  } catch {
    return null;
  }
}
