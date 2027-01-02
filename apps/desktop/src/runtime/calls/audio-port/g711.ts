// G.711 μ-law (PCMU, the codec werift carries without a native encoder) and the 24 kHz ⇄ 8 kHz steps to the port's PCM16 frames.
// Each converter keeps its last few samples, so chunk borders add no clicks. Both steps go through one low-pass: without it, sound
// above 4 kHz folds back into the speech on the way down, and the speech is mirrored above 4 kHz, which rings like metal, on the way up.
// Owns: that arithmetic. Never: sockets, timing or buffers beyond 2 ms.

const BIAS = 0x84;
const CLIP = 32635;

/** One PCM16 sample → one μ-law byte (ITU-T G.711). */
export function muLawByte(sample: number): number {
  const sign = sample < 0 ? 0x80 : 0;
  let value = Math.min(CLIP, Math.abs(sample)) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (value & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1;
  const mantissa = (value >> (exponent + 3)) & 0x0f;
  value = ~(sign | (exponent << 4) | mantissa) & 0xff;
  return value;
}

/** One μ-law byte → one PCM16 sample. */
export function muLawSample(byte: number): number {
  const value = ~byte & 0xff;
  const sign = value & 0x80;
  const exponent = (value >> 4) & 0x07;
  const mantissa = value & 0x0f;
  const sample = (((mantissa << 3) + BIAS) << exponent) - BIAS;
  return sign ? -sample : sample;
}

const samplesOf = (pcm: Uint8Array): number[] => {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const out: number[] = [];
  for (let at = 0; at + 1 < pcm.byteLength; at += 2) out.push(view.getInt16(at, true));
  return out;
};

/** The low-pass at 24 kHz: speech up to 3.4 kHz passes, from 4.6 kHz on hardly anything does (a windowed sinc, sum 1). */
const TAPS = 48;
const LOW_PASS = (() => {
  const taps = Array.from({ length: TAPS }, (_, index) => {
    const x = index - (TAPS - 1) / 2;
    return Math.sin(Math.PI * x / 3) / x * (0.54 - 0.46 * Math.cos(2 * Math.PI * index / (TAPS - 1)));
  });
  const sum = taps.reduce((all, tap) => all + tap, 0);
  return taps.map((tap) => tap / sum);
})();

/** PCM16 LE 24 kHz → μ-law 8 kHz, chunk by chunk. */
export class Pcm24ToMuLaw8 {
  private past: number[] = new Array<number>(TAPS - 1).fill(0);

  push(pcm: Uint8Array): Uint8Array {
    const samples = this.past.concat(samplesOf(pcm));
    const out = new Uint8Array(Math.floor((samples.length - TAPS + 1) / 3));
    for (let index = 0; index < out.length; index += 1) {
      let sum = 0;
      for (let k = 0; k < TAPS; k += 1) sum += samples[index * 3 + k] * LOW_PASS[k];
      out[index] = muLawByte(Math.round(sum));
    }
    this.past = samples.slice(out.length * 3);
    return out;
  }
}

/** μ-law 8 kHz → PCM16 LE 24 kHz, packet by packet. */
export class MuLaw8ToPcm24 {
  private past: number[] = new Array<number>(TAPS / 3 - 1).fill(0);

  push(ulaw: Uint8Array): Uint8Array {
    const samples = this.past.concat(Array.from(ulaw, muLawSample));
    const newest = TAPS / 3 - 1;
    const view = new DataView(new ArrayBuffer(ulaw.byteLength * 6));
    for (let index = 0; index < ulaw.byteLength; index += 1) {
      for (let phase = 0; phase < 3; phase += 1) {
        let sum = 0;
        for (let k = 0; k <= newest; k += 1) sum += samples[index + newest - k] * LOW_PASS[k * 3 + phase];
        view.setInt16((index * 3 + phase) * 2, Math.max(-32768, Math.min(32767, Math.round(sum * 3))), true);
      }
    }
    this.past = samples.slice(ulaw.byteLength);
    return new Uint8Array(view.buffer);
  }
}
