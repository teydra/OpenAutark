// How loud the person's own sound is, and whether somebody spoke a moment ago. GPT-Live sends the sound it hears back over the
// control line, in pieces of 200 ms and 0.3 to 0.8 s after it was said; the first word of it is written 0.7 to 3 s after they begin.
// The device that has the microphone says so itself, at once (MIC_LOUD; ui/chat/call/mic-voice.ts); an older one does not.
// Owns: the loudness of a piece and that one question. Never: the sound itself (nothing keeps or plays it), what follows from it (hang-up.ts).

/** Just now: a pause inside a sentence, and the way of their sound to here. */
const LOUD_MS = 1_500;
/** A voice, no breath and no quiet room (highest sample of a piece): so much, and so many times the quietest piece of the last LEVELS_MS, for a fan or a street is there all the time. */
const LOUD = 500;
const OVER_NOISE = 3;
const LEVELS_MS = 3_000;

/** How loud a piece was (its highest sample, 0–32768), and when it came. */
export interface Level { at: number; peak: number }

/** The highest sample of a piece of PCM16 LE sound in base64, 0 for none. */
export function peakOf(sound: unknown): number {
  const pcm = Buffer.from(typeof sound === 'string' ? sound : '', 'base64');
  let peak = 0;
  for (let at = 0; at + 1 < pcm.length; at += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(at)));
  return peak;
}

/** The pieces of the last seconds, with this one. */
export function withLevel(levels: readonly Level[] | undefined, peak: number, now: number): Level[] {
  return [...(levels ?? []).filter((one) => now - one.at < LEVELS_MS), { at: now, peak }];
}

/** Somebody was loud a moment ago: they may have begun to speak, and no word of it is written yet. `loudAt`: when the device last said so. */
export function justLoud(levels: readonly Level[] | undefined, loudAt: number | undefined, now: number): boolean {
  if (loudAt !== undefined && now - loudAt <= LOUD_MS) return true;
  const last = (levels ?? []).filter((one) => now - one.at <= LEVELS_MS);
  const from = Math.max(LOUD, OVER_NOISE * Math.min(...last.map((one) => one.peak)));
  return last.some((one) => now - one.at <= LOUD_MS && one.peak >= from);
}
