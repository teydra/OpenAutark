// C30 (owner: "irgendeine Art Stempelsystem … die sieht man im Text halt nicht … auch wenn man es rauskopiert, ist es weg …
// Hier hat's mehr Zeit gedauert, also Sprechpause. Hier war es schnell"): what the sound of a dictation says beside its
// words, as hidden stamps at places of the plain text (marks.ts TextMarks.stamps). Two sources, never a guess:
//   measured here from the samples – a pause and its real length, a stretch clearly louder or quieter than the rest of
//     the same take, a piece spoken clearly faster or slower than its other pieces. Everything is relative to the take
//     itself: a microphone's gain says nothing about a person, a change within one take does;
//   heard by a model that really hears the recording (runtime/voice/listen-transcribe.ts STAMP_RULES) – HEARD_STAMPS.
// Where the words' times are known (this PC's own model) a stamp stands exactly; else at the word or sentence start
// nearest to the share of speech before it – a few words off at most, MARKS_LEGEND says so.
// Owns: what counts as quiet, the measures and their limits, where a stamp goes. Never: the format (marks.ts), audio
// capture, or a word about a feeling – no measure here supports one.

import { findWord, type Stamp } from './marks.ts';

/** A pause from this length on is stamped: shorter ones are ordinary breath and sentence ends. */
export const PAUSE_STAMP_MS = 2_000;
/** Quiet this long ends a phrase (shorter: a stop inside or between words). */
const PHRASE_GAP_MS = 350;
/** A phrase shorter than this is no measure of loudness ("yes"). */
const PHRASE_MIN_MS = 1_200;
/** Loudness needs something to compare with: this many phrases and this much speech in the take. */
const LOUD_PHRASES = 3;
const LOUD_SPEECH_MS = 8_000;
/** Twice the take's usual level (+6 dB) is louder, under 0.45 of it (−7 dB) quieter: sentences alone vary by 3–4 dB. */
const LOUDER = 2;
const QUIETER = 0.45;
/** Speed compares pieces with at least this much speech, by letters per second. */
const PACE_SPEECH_MS = 8_000;
const FASTER = 1.3;
const SLOWER = 0.75;

const FLOOR_RISE_MS = 10_000;
const QUIET_MIN = 0.003;
const QUIET_MAX = 0.012;
/** A take whose loudest recent block reaches this is heard speaking: its pauses lie below half of that. */
const VOICE_MIN = 0.006;
const VOICE_FALL_MS = 20_000;

/** Tells a running take's quiet blocks from its speech (the rule and its measurements: ui/lib/take-pieces.ts header). */
export class QuietGauge {
  private floor = Infinity;
  /** The loudest recent block (falls over VOICE_FALL_MS). */
  private voice = 0;

  isQuiet(level: number, ms: number): boolean {
    if (level < this.floor) this.floor = level;
    else this.floor += (level - this.floor) * Math.min(1, ms / FLOOR_RISE_MS);
    this.voice = Math.max(level, this.voice * (1 - Math.min(1, ms / VOICE_FALL_MS)));
    // never below 1.5 × the floor: steady noise alone (its own "voice") still counts as pause and is trimmed
    const ceiling = this.voice >= VOICE_MIN ? Math.min(QUIET_MAX, Math.max(this.voice / 2, this.floor * 1.5)) : QUIET_MAX;
    return level <= Math.min(ceiling, Math.max(QUIET_MIN, this.floor * 3));
  }
}

/** RMS (0..1) of PCM16 LE bytes. */
export function pcmLevel(bytes: Uint8Array): number {
  const count = bytes.byteLength >> 1;
  if (!count) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2);
  let sum = 0;
  for (let index = 0; index < count; index++) { const value = view.getInt16(index * 2, true) / 32768; sum += value * value; }
  return Math.sqrt(sum / count);
}

export interface SoundBlock { ms: number; level: number; quiet: boolean }
/** What one recording's samples say: pauses (`at`: where in the audio as it is heard, `ms`: their real length) and phrases. */
export interface TakeSound { pauses: Array<{ at: number; ms: number }>; phrases: Array<{ at: number; ms: number; level: number }> }

/**
 * The sound of one recording, block by block. `kept`: how much of a quiet run stays in the audio that is heard (a long
 * pause is shortened before it goes up); `before`: quiet time that came just before the first block and is not in it.
 */
export function soundOf(blocks: readonly SoundBlock[], kept: (runMs: number) => number = (ms) => ms, before = 0): TakeSound {
  const sound: TakeSound = { pauses: [], phrases: [] };
  let at = 0;
  let open: { at: number; ms: number; energy: number; loudMs: number } | null = null;
  const close = () => {
    if (open?.loudMs) sound.phrases.push({ at: open.at, ms: open.ms, level: Math.sqrt(open.energy / open.loudMs) });
    open = null;
  };
  for (let index = 0; index < blocks.length;) {
    const block = blocks[index];
    if (!block.quiet) {
      open ??= { at, ms: 0, energy: 0, loudMs: 0 };
      open.ms += block.ms;
      open.loudMs += block.ms;
      open.energy += block.level * block.level * block.ms;
      at += block.ms;
      index++;
      continue;
    }
    const first = index === 0;
    let run = 0;
    while (index < blocks.length && blocks[index].quiet) run += blocks[index++].ms;
    const stays = kept(run);
    const real = run + (first ? before : 0);
    if (run >= PHRASE_GAP_MS || !open) close(); else open.ms += stays;
    at += stays;
    // quiet at the very end belongs to what follows (the next piece's `before`); after the last word it says nothing
    if (real >= PAUSE_STAMP_MS && index < blocks.length) sound.pauses.push({ at, ms: real });
  }
  close();
  return sound;
}

const BLOCK_MS = 64;

/** The sound of finished samples (a voice message heard on arrival). */
export function soundOfSamples(samples: Float32Array, rate: number): TakeSound {
  const size = Math.max(1, Math.round((rate * BLOCK_MS) / 1000));
  const gauge = new QuietGauge();
  const blocks: SoundBlock[] = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let sum = 0;
    for (let index = start; index < end; index++) sum += samples[index] * samples[index];
    const level = Math.sqrt(sum / (end - start));
    const ms = ((end - start) * 1000) / rate;
    blocks.push({ ms, level, quiet: gauge.isQuiet(level, ms) });
  }
  return soundOf(blocks);
}

/** A recording with its words: what was measured, and the words' times (seconds) where the way that heard it knows them. */
export interface SpokenPiece { text: string; sound?: TakeSound; words?: ReadonlyArray<{ text: string; start: number }> }

/** Where words begin: after a space, or after a sentence sign in a script without spaces. */
const STARTS = /(?<=^|\s|[。、，！？])[^\s]/gu;

/** The place in the text for a moment of its audio; undefined where the text gives none. */
function placer(piece: SpokenPiece): (at: number) => number | undefined {
  const { text, words } = piece;
  if (words?.length) {
    const known: Array<{ ms: number; at: number }> = [];
    let from = 0;
    for (const word of words) {
      const token = word.text.trim();
      const found = token ? findWord(text, token, from) : -1;
      if (found < 0) continue;
      known.push({ ms: word.start * 1000, at: found });
      from = found + token.length;
    }
    // a word's start is heard a moment early or late: the first word that begins no more than 150 ms before the moment
    if (known.length) return (at) => known.find((word) => word.ms >= at - 150)?.at;
  }
  const phrases = piece.sound?.phrases ?? [];
  const spoken = phrases.reduce((total, phrase) => total + phrase.ms, 0);
  const starts = [...text.matchAll(STARTS)].map((match) => match.index);
  return (at) => {
    if (!spoken || !starts.length) return undefined;
    const before = phrases.reduce((total, phrase) => total + Math.max(0, Math.min(phrase.ms, at - phrase.at)), 0);
    if (before <= 0) return starts[0];
    const target = (before / spoken) * text.length;
    let best: { at: number; cost: number } | undefined;
    for (const start of starts.slice(1)) {
      const end = text.slice(0, start).trimEnd().at(-1) ?? '';
      const cost = Math.abs(start - target) - (/[.!?…。！？]/.test(end) ? 20 : /[,;:–—、，]/.test(end) ? 10 : 0);
      if (!best || cost < best.cost) best = { at: start, cost };
    }
    return best?.at;
  };
}

const letters = (text: string) => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** The middle of a measure by speech time: one loud or hurried stretch does not move what is usual for the take. */
function usualOf(parts: ReadonlyArray<{ ms: number; value: number }>): number {
  const sorted = [...parts].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((total, part) => total + part.ms, 0) / 2;
  let ms = 0;
  for (const part of sorted) if ((ms += part.ms) >= half) return part.value;
  return 0;
}

/** The measured stamps of a take's pieces, each in its own piece's text. A change is stamped once, and once its end. */
export function measuredStamps(pieces: readonly SpokenPiece[]): Stamp[][] {
  const out: Stamp[][] = pieces.map(() => []);
  const spoken = pieces.map((piece) => (piece.sound?.phrases ?? []).reduce((total, phrase) => total + phrase.ms, 0));
  const measurable = pieces.flatMap((piece) => (piece.text.trim() ? piece.sound?.phrases ?? [] : [])).filter((phrase) => phrase.ms >= PHRASE_MIN_MS);
  const comparable = measurable.length >= LOUD_PHRASES && measurable.reduce((total, phrase) => total + phrase.ms, 0) >= LOUD_SPEECH_MS;
  const usual = comparable ? usualOf(measurable.map((phrase) => ({ ms: phrase.ms, value: phrase.level }))) : 0;
  const paces = pieces.flatMap((piece, index) => (piece.text.trim() && spoken[index] >= PACE_SPEECH_MS ? [{ ms: spoken[index], value: letters(piece.text) / spoken[index] }] : []));
  const usualPace = paces.length > 1 ? usualOf(paces) : 0;
  let loudness = 'normal';
  let pace = 'normal';
  pieces.forEach((piece, index) => {
    if (!piece.sound || !piece.text.trim()) return;
    const place = placer(piece);
    const add = (ms: number, say: string) => { const at = place(ms); if (at !== undefined) out[index].push({ at, say }); };
    for (const pause of piece.sound.pauses) add(pause.at, `pause ${Math.round(pause.ms / 1000)} s`);
    if (usualPace && spoken[index] >= PACE_SPEECH_MS) {
      const ratio = letters(piece.text) / spoken[index] / usualPace;
      const now = ratio >= FASTER ? 'faster' : ratio <= SLOWER ? 'slower' : 'normal';
      if (now !== pace) add(0, now === 'normal' ? 'normal speed' : now);
      pace = now;
    }
    for (const phrase of piece.sound.phrases) {
      if (!usual || phrase.ms < PHRASE_MIN_MS) continue;
      const now = phrase.level >= usual * LOUDER ? 'louder' : phrase.level <= usual * QUIETER ? 'quieter' : 'normal';
      if (now !== loudness) add(phrase.at, now === 'normal' ? 'normal volume' : now);
      loudness = now;
    }
  });
  return out;
}
