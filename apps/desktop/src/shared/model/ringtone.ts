// The calm ring tones of an AI's call, each a short phrase (at most 1.7 s of sound) repeated every 2.8 s. The bell is the
// default: a quiet E4 under a rising E5 G#5 B5 E6, each note with two faint overtones and a smooth ring-out (3.1.188,
// 10.12.2026: "not beeping"); a person may take another one (notifications.ringtone, wish 18.12.2026: a small choice).
// Made by this code, so the licence is ours. One definition for every device: the page (ui/chat/call/ring-tone.ts) loops
// these samples in WebAudio, and the Android app plays the bell as res/raw/call_chime.wav, which
// `apps/android/tools/make-call-chime.mjs` writes from this file (normalised to CHIME_PEAK; the phone's ring volume and
// CallRingPlan.gain scale it there).
// Owns: the tones with their names, the period, the rendering and the volume curve. Never: plays anything.

export const CHIME_RATE = 16_000;
/** One period: the phrase, then the rest (seconds). A ring repeats it until it is answered or its time is over. */
export const CHIME_PERIOD_S = 2.8;
interface Tone {
  label: string;
  /** Each note: [seconds into the phrase, Hz, level, ring-out in seconds]. */
  notes: ReadonlyArray<readonly [number, number, number, number]>;
  /** The partials of each note: [multiple of its pitch, level, share of its ring-out]. */
  partials: ReadonlyArray<readonly [number, number, number]>;
  /** How long a note takes to come in (seconds). */
  attack: number;
  /** Level of one note's fundamental as the page plays it (a PC speaker near the ear); a whole phrase peaks under 0.25. */
  level: number;
}
/** The tones a person can choose, the default first; all about equally loud. */
export const RINGTONES = {
  bell: {
    label: 'Bell', attack: 0.008, level: 0.12,
    notes: [[0, 329.63, 0.55, 1.4], [0, 659.25, 1, 0.8], [0.16, 830.61, 1, 0.8], [0.32, 987.77, 1, 0.8], [0.56, 1318.51, 1, 1.1]],
    partials: [[1, 1, 1], [2, 0.18, 0.55], [4, 0.05, 0.2]],
  },
  marimba: { // dry, warm wood: G4 C5 E5, then D5 G4 answer
    label: 'Marimba', attack: 0.004, level: 0.145,
    notes: [[0, 196, 0.5, 0.9], [0, 392, 1, 0.6], [0.18, 523.25, 1, 0.6], [0.36, 659.25, 1, 0.7], [0.72, 587.33, 0.8, 0.6], [0.9, 392, 0.8, 0.8]],
    partials: [[1, 1, 1], [4, 0.14, 0.18]],
  },
  breeze: { // no strike at all: two soft chords swell and fade, A major then D over A
    label: 'Breeze', attack: 0.22, level: 0.085,
    notes: [[0, 220, 0.8, 1.2], [0, 440, 1, 1], [0.06, 554.37, 0.9, 1], [0.6, 587.33, 1, 1.1], [0.66, 739.99, 0.9, 1]],
    partials: [[1, 1, 1], [2, 0.1, 0.7]],
  },
} as const satisfies Record<string, Tone>;
export type RingtoneName = keyof typeof RINGTONES;
export const RINGTONE_NAMES = Object.keys(RINGTONES) as RingtoneName[];
export const DEFAULT_RINGTONE: RingtoneName = 'bell';
const FLOOR = 0.0001;
/** Peak of the WAV the Android app plays (0–1): clear of clipping. */
export const CHIME_PEAK = 0.85;

/** One period of a tone as samples (mono), at the page's level: each note comes in linearly, then rings out exponentially to silence. */
export function renderChime(rate = CHIME_RATE, name: RingtoneName = DEFAULT_RINGTONE): Float32Array<ArrayBuffer> {
  const tone: Tone = RINGTONES[name];
  const out = new Float32Array(Math.round(CHIME_PERIOD_S * rate));
  for (const [at, hz, level, ringOut] of tone.notes) {
    for (const [multiple, share, length] of tone.partials) {
      const peak = tone.level * level * share;
      const decay = ringOut * length;
      const first = Math.ceil(at * rate);
      const last = Math.min(out.length, Math.floor((at + decay) * rate));
      for (let i = first; i < last; i++) {
        const t = i / rate - at;
        const envelope = t < tone.attack ? peak * (t / tone.attack) : peak * (FLOOR / peak) ** ((t - tone.attack) / (decay - tone.attack));
        out[i]! += envelope * Math.sin(2 * Math.PI * hz * multiple * t);
      }
    }
  }
  return out;
}

/** `samples` scaled so their peak is `to` (the Android WAV). */
export function normalise(samples: Float32Array<ArrayBuffer>, to = CHIME_PEAK): Float32Array<ArrayBuffer> {
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  const scale = peak > 0 ? to / peak : 1;
  return samples.map((value) => value * scale);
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
