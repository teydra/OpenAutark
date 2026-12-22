// A long recording in pieces (2.1.114): one request takes only so much sound, so a long take goes up as several WAV files,
// each cut at the quietest moment of its last seconds – no word is cut in half where a pause is near – and the texts are
// joined again. The one cutter for the plain service (runtime/voice/transcribe-endpoint.ts), the hearing model on the PC
// (runtime/voice/hear-pieces.ts) and the phone that asks it itself (ui/lib/best-direct.ts).
// Owns: where a piece ends, and what a later piece is told of the one before. Never: decodes a file, sends or hears one.

import { encodeWav, parseWav } from './wav.ts';

/** A piece ends at the quietest 50 ms of its last this-many ms (no word cut in half where a pause is near). */
const QUIET_MS = 10_000;

/** Where the pieces of `samples` end: at most `max` samples each, each cut at the quietest 50 ms of its last QUIET_MS. */
export function pieceEnds(samples: Float32Array, rate: number, max: number): number[] {
  const ends: number[] = [];
  const frame = Math.max(1, Math.round(rate * 0.05));
  const search = Math.min(Math.round((QUIET_MS / 1000) * rate), Math.floor(max / 4)); // ≤ a quarter: every piece moves on
  for (let from = 0; samples.length - from > max;) {
    let best = from + max;
    let quietest = Infinity;
    for (let at = from + max - search; at + frame <= from + max; at += frame) {
      let energy = 0;
      for (let i = at; i < at + frame; i++) energy += samples[i] * samples[i];
      if (energy < quietest) { quietest = energy; best = at + Math.floor(frame / 2); }
    }
    ends.push(best);
    from = best;
  }
  ends.push(samples.length);
  return ends;
}

/** A WAV recording as WAV files of at most `maxMs` each, or undefined when it is none this app reads. */
export function wavPieces(bytes: Uint8Array, maxMs: number): Uint8Array[] | undefined {
  let sound: ReturnType<typeof parseWav>;
  try { sound = parseWav(bytes); } catch { return undefined; }
  const ends = pieceEnds(sound.samples, sound.sampleRate, Math.max(1, Math.round((maxMs / 1000) * sound.sampleRate)));
  return ends.map((end, index) => encodeWav(sound.samples.subarray(index ? ends[index - 1] : 0, end), sound.sampleRate));
}

/** So much of the text before a piece goes along with it: the names and the speakers' labels go on where it stopped. */
const BEFORE_CHARS = 600;

/** The ask for one piece of a recording: the ask for the whole, which piece it is and the end of what was heard before it. */
export function piecePrompt(prompt: string, index: number, before: string): string {
  if (!index) return `${prompt} It is the first piece of a longer recording.`;
  const said = before.trim().slice(-BEFORE_CHARS);
  return `${prompt} It is a later piece of a longer recording: the same people go on, with the same names and labels.${said ? ` My text of the piece before it ends with (I do not repeat it):\n"""${said}"""` : ''}`;
}

/** The pieces' texts as one: a piece without words adds nothing. */
export const joinPieces = (texts: readonly string[]): string => texts.map((text) => text.trim()).filter(Boolean).join(' ');
