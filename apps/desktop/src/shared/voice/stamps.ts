// What counts as quiet in a running take: where a long one is cut into pieces and which pauses are shortened before a model
// hears them (ui/lib/take-pieces.ts, android-pieces.ts).
// Owns: the level of a block of samples and that rule. Never: captures audio, or says how somebody sounded – the model that
// hears the recording notes that itself (retake-prompt.ts).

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
