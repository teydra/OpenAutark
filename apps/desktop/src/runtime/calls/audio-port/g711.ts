// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4; NOTES-P4.md §3): the arithmetic of the Audio Port's
// WebRTC leg in the runtime – G.711 μ-law (PCMU, the one codec werift can carry without a native encoder, accepted by
// GPT-Live, tested 07.12.2026) and the 24 kHz ⇄ 8 kHz steps between it and the port's PCM16 frames. Each converter keeps
// its few leftover samples, so chunk borders add no clicks.
// Owns: that arithmetic. Never: sockets, timing or buffers beyond two samples.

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

/** PCM16 LE 24 kHz → μ-law 8 kHz, chunk by chunk (each output sample: the mean of three input samples – a low-pass). */
export class Pcm24ToMuLaw8 {
  private carry: number[] = [];

  push(pcm: Uint8Array): Uint8Array {
    const samples = [...this.carry, ...samplesOf(pcm)];
    const whole = samples.length - (samples.length % 3);
    const out = new Uint8Array(whole / 3);
    for (let index = 0, write = 0; index < whole; index += 3, write += 1) out[write] = muLawByte(Math.round((samples[index] + samples[index + 1] + samples[index + 2]) / 3));
    this.carry = samples.slice(whole);
    return out;
  }
}

/** μ-law 8 kHz → PCM16 LE 24 kHz, packet by packet (linear steps between samples, the last one kept across packets). */
export class MuLaw8ToPcm24 {
  private prev = 0;

  push(ulaw: Uint8Array): Uint8Array {
    const out = new Uint8Array(ulaw.byteLength * 6);
    const view = new DataView(out.buffer);
    for (let index = 0; index < ulaw.byteLength; index += 1) {
      const next = muLawSample(ulaw[index]);
      const step = (next - this.prev) / 3;
      for (let k = 1; k <= 3; k += 1) view.setInt16((index * 3 + k - 1) * 2, Math.round(this.prev + step * k), true);
      this.prev = next;
    }
    return out;
  }
}
