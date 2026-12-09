// The one calm ring tone of an AI's call (owner 09.12.2026: "some ringtone that isn't annoying and fits every situation").
// Made by this code, so the licence is ours: three soft marimba-like notes (C5 E5 G5, a major chord rising), each a sine with a
// little 2nd and 4th partial and a gentle exponential fade, then a pause – one period, repeated while a call rings.
// The Android app plays the WAV that `apps/android/tools/make-call-chime.mjs` writes from this file (res/raw/call_chime.wav);
// the page (ui/chat/call/call-notices.ts) renders the same samples in WebAudio. One definition, so both sound the same.
// Owns: the notes, the period, the rendering and the volume curve. Never: plays anything.

export const CHIME_RATE = 16_000;
/** One period: the chime, then the pause (seconds). A ring repeats it until it is answered or its time is over. */
export const CHIME_PERIOD_S = 3;
/** Start of each note (s) and its pitch (Hz). */
export const CHIME_NOTES: ReadonlyArray<{ at: number; hz: number }> = [{ at: 0, hz: 523.25 }, { at: 0.3, hz: 659.25 }, { at: 0.6, hz: 783.99 }];
/** Where the chime has faded out completely (s); the rest of the period is silence. */
const CHIME_END_S = 2.2;
const FADE_S = 0.4;
const PARTIALS: ReadonlyArray<{ x: number; level: number; tau: number }> = [{ x: 1, level: 1, tau: 0.42 }, { x: 2, level: 0.22, tau: 0.25 }, { x: 4, level: 0.1, tau: 0.08 }];
const ATTACK_S = 0.008;
/** Peak of the rendered samples (0–1): clear of clipping. */
export const CHIME_PEAK = 0.85;

/** One period of the chime as samples in -1…1 (mono). */
export function renderChime(rate = CHIME_RATE): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(CHIME_PERIOD_S * rate));
  for (const { at, hz } of CHIME_NOTES) {
    for (let i = Math.floor(at * rate); i < out.length; i++) {
      const t = i / rate - at;
      if (t < 0) continue;
      const left = CHIME_END_S - i / rate;
      if (left <= 0) break;
      const attack = Math.min(1, t / ATTACK_S);
      const fade = Math.min(1, left / FADE_S);
      let sample = 0;
      for (const part of PARTIALS) sample += part.level * Math.exp(-t / part.tau) * Math.sin(2 * Math.PI * hz * part.x * t);
      out[i]! += sample * attack * fade;
    }
  }
  let peak = 0;
  for (const value of out) peak = Math.max(peak, Math.abs(value));
  const scale = peak > 0 ? CHIME_PEAK / peak : 1;
  for (let i = 0; i < out.length; i++) out[i]! *= scale;
  return out;
}

/** The agent's volume (0–100, as chat.call takes it) as a gain on the device's own ring volume: squared, so 50 is clearly softer. Never above 1. */
export function ringGain(volume: number | undefined): number {
  if (volume === undefined || !Number.isFinite(volume)) return 1;
  const v = Math.min(100, Math.max(0, volume)) / 100;
  return v * v;
}

/** 16-bit mono WAV bytes of `samples`. */
export function wavBytes(samples: Float32Array, rate = CHIME_RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true));
  return bytes;
}
