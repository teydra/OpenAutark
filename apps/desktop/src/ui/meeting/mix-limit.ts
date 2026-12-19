// A mix of several voices stays under full scale (follow-up of the seat in an outside meeting, bridge-page.ts): two people
// who talk at once add up past 0 dBFS, and the 16-bit sound a MediaStreamDestination sends on clips them – crackle, and
// tones nobody said (2a - b). A limiter in front of each mix takes such a sum down within milliseconds; one voice alone,
// under its threshold, passes as before: Web Audio's automatic makeup gain is taken back, only its look-ahead of a few
// milliseconds stays.
// Owns: that limiter. Never: which streams go into a mix, or where the mix goes.

/** Where the limiter starts to hold, dBFS: one voice under it is untouched; two at full scale come out under it plus a fraction of a dB. */
export const LIMIT_DB = -2;
/** The steepest a compressor goes: a limiter. */
const RATIO = 20;

/** The node a mix's sources connect to, in front of `into`. */
export function limited(ctx: BaseAudioContext, into: AudioNode): AudioNode {
  const limiter = new DynamicsCompressorNode(ctx, { threshold: LIMIT_DB, knee: 0, ratio: RATIO, attack: 0.002, release: 0.1 });
  // Web Audio raises the whole output by (1 / the gain at 0 dBFS) ^ 0.6 (its "makeup gain"); this takes it back
  const atFullScale = 10 ** ((LIMIT_DB - LIMIT_DB / RATIO) / 20);
  limiter.connect(new GainNode(ctx, { gain: atFullScale ** 0.6 })).connect(into);
  return limiter;
}

/** A mix that is sent on as a stream: its sources connect to `input`. */
export function limitedMix(ctx: AudioContext): { input: AudioNode; stream: MediaStream } {
  const out = ctx.createMediaStreamDestination();
  return { input: limited(ctx, out), stream: out.stream };
}
