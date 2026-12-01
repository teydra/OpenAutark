// 24.11.2026 (owner: "Colearning Salzburg" stood at the end of a dictated message he never said – the name of the
// ChatGPT login that heard it): a recognizer given a piece with no speech in it – the pause before Stop, the tap on the
// button, room noise – may write words of its own, and a model with the account behind it writes the account's name.
// The request carried only the file and the language (plan-transcribe.ts, the app's PlanHearing.java), so the cure is
// on our side of it: a dictation piece without voice goes to no recognizer and counts as heard with no words.
// The voice rule, in the page (ui/lib/dictation.ts), the runtime (voice/transcribe.ts) and the Android bubble
// (SpokenAudio.voicedMs, same numbers): the piece high-passed at 100 Hz (rumble rises and falls by itself and is no
// speech), in 32 ms frames; a frame is voice when its RMS is at least
// VOICE_MIN_LEVEL and VOICE_FLOOR_RATIO times the piece's own floor (the 20th percentile of its frames), or
// VOICE_LOUD outright; a piece with VOICE_MIN_MS of such frames holds voice. Steady noise, hum and digital silence
// have no frame that rises over their own floor, a tap is shorter than VOICE_MIN_MS; quiet speech over room noise
// (0.008 over 0.004, the take-pieces.ts case) rises by more than the ratio and stays voice.
// 01.12.2026 (a call test on a phone: twice a sentence stood in the chat as the person's words while nobody spoke):
// that rule asks only whether the sound rose, and a rustle, a bump or keys rise too. A line of a call is sent as it
// is – nobody reads it first – so it must also hold speech: a voiced frame with a pitch (the period of a voice's
// vowels, found by the YIN difference function between PITCH_MIN_HZ and PITCH_MAX_HZ), which broadband noise has not.
// CALL_LOUD_MS of loud audio goes through without one (a whisper close to the microphone). One frame is enough on
// purpose: a short word may be mostly consonants ("six", "stop"), and a word dropped is worse than a ringing knock
// heard (asking for three frames at a dip of 0.3 lost one short word in six of this PC's voices).
// The call's rule holds in the page (ui/chat/composer/conversation-audio.ts) and the runtime (voice/transcribe.ts).
// Dictation (01.12.2026) got such words for noise too. It is read before it is sent and a whole whispered sentence
// must not vanish, so a dictation piece passes with speech as a call line holds it, or with DICTATION_UNPITCHED_MS of
// voice – in the page and the runtime; the Android bubble keeps the voice rule alone.
// Owns: these rules. Never: decides what was said, or touches audio a person keeps (attachments keep every piece).

import { parseWav, wavLengthFits, type MonoAudio } from './wav.ts';

/** Below this the audio is rumble, not speech: it is filtered out before the frames are measured. */
export const VOICE_HIGH_PASS_HZ = 100;
/** One frame: 32 ms. */
export const VOICE_FRAME_MS = 32;
/** A frame quieter than this (RMS of full scale, about −48 dBFS) is never voice. */
export const VOICE_MIN_LEVEL = 0.004;
/** A voiced frame rises this far over the piece's floor. */
export const VOICE_FLOOR_RATIO = 1.8;
/** A frame this loud (about −26 dBFS) is voice whatever the floor. */
export const VOICE_LOUD = 0.05;
/** A piece holds voice from this much voiced audio on (a tap on the screen is shorter, the shortest word is longer). */
export const VOICE_MIN_MS = 160;

/** The pitch of a speaking voice lies between these (a deep voice, a child's). */
export const PITCH_MIN_HZ = 70;
export const PITCH_MAX_HZ = 400;
/** A frame has a pitch when YIN's normalized difference falls below this at one period (a vowel mostly under 0.3, broadband noise above 0.5). */
export const PITCH_MAX_DIP = 0.4;
/** A call line without a pitched frame holds speech only from this much loud audio on. */
export const CALL_LOUD_MS = 480;
/** A dictation piece also passes from this much voice on, pitched or not (a whispered sentence; a rustle is shorter). */
export const DICTATION_UNPITCHED_MS = 1500;
/** A frame of speech spoken at the microphone is at least this loud (RMS, about −38 dBFS); a far voice is not. */
export const CLEAR_LEVEL = 0.012;

interface Frames {
  /** Samples per frame. */
  size: number;
  /** The high-passed samples. */
  filtered: Float32Array;
  /** Each frame's start, whether it is voice, and its RMS as recorded. */
  list: Array<{ start: number; voiced: boolean; raw: number }>;
}

/** The piece in frames, each marked by the voice rule (see the header). */
function framesOf(samples: ArrayLike<number>, rate: number): Frames {
  const frame = Math.max(1, Math.round(rate * VOICE_FRAME_MS / 1000));
  const filtered = highPass(samples, rate);
  const levels: number[] = [];
  const raw: number[] = [];
  for (let start = 0; start + frame <= filtered.length; start += frame) {
    let sum = 0;
    let rawSum = 0;
    for (let index = start; index < start + frame; index++) { sum += filtered[index] * filtered[index]; rawSum += samples[index] * samples[index]; }
    levels.push(Math.sqrt(sum / frame));
    raw.push(Math.sqrt(rawSum / frame));
  }
  const floor = [...levels].sort((a, b) => a - b)[Math.floor((levels.length - 1) * 0.2)] ?? 0;
  const bar = Math.max(VOICE_MIN_LEVEL, floor * VOICE_FLOOR_RATIO);
  // loud audio is heard whatever it is (never lose a word to the filter); the ratio is measured above the rumble
  return { size: frame, filtered, list: levels.map((level, index) => ({ start: index * frame, voiced: raw[index] >= VOICE_LOUD || level >= bar, raw: raw[index] })) };
}

/** The voiced milliseconds of mono samples in [-1, 1] at `rate` (see the header). */
export function voicedMs(samples: ArrayLike<number>, rate: number): number {
  const { size, list } = framesOf(samples, rate);
  return list.filter((frame) => frame.voiced).length * size * 1000 / rate;
}

/** Whether a line of a call holds speech: voice, and in it a pitch – or enough that is loud (see the header). */
export function holdsCallSpeech(samples: ArrayLike<number>, rate: number): boolean {
  const { size, filtered, list } = framesOf(samples, rate);
  const frameMs = size * 1000 / rate;
  const voiced = list.filter((frame) => frame.voiced);
  if (voiced.length * frameMs < VOICE_MIN_MS) return false;
  if (voiced.filter((frame) => frame.raw >= VOICE_LOUD).length * frameMs >= CALL_LOUD_MS) return true;
  return voiced.some((frame) => hasPitch(filtered, frame.start, size, rate));
}

/** Whether a dictation piece holds speech: long voice, or what a line of a call needs (see the header). */
export function holdsDictationSpeech(samples: ArrayLike<number>, rate: number): boolean {
  return voicedMs(samples, rate) >= DICTATION_UNPITCHED_MS || holdsCallSpeech(samples, rate);
}

/** The milliseconds of speech spoken at the microphone: voiced frames with a pitch that reach CLEAR_LEVEL. */
export function clearSpeechMs(samples: ArrayLike<number>, rate: number): number {
  const { size, filtered, list } = framesOf(samples, rate);
  return list.filter((frame) => frame.voiced && frame.raw >= CLEAR_LEVEL && hasPitch(filtered, frame.start, size, rate)).length * size * 1000 / rate;
}

/**
 * Whether the frame repeats itself after one period of a voice (YIN: the squared difference to the frame shifted by a
 * lag, divided by its mean over all shorter lags, dips below PITCH_MAX_DIP). Noise has no such lag.
 */
function hasPitch(samples: Float32Array, start: number, size: number, rate: number): boolean {
  const shortest = Math.floor(rate / PITCH_MAX_HZ);
  const longest = Math.min(Math.ceil(rate / PITCH_MIN_HZ), size >> 1);
  const window = size - longest;
  let before = 0; // the differences of all lags so far
  for (let lag = 1; lag <= longest; lag++) {
    let difference = 0;
    for (let index = start; index < start + window; index++) { const d = samples[index] - samples[index + lag]; difference += d * d; }
    before += difference;
    if (lag >= shortest && difference * lag < PITCH_MAX_DIP * before) return true;
  }
  return false;
}

/** Rumble below speech (traffic, a desk, wind) rises and falls by itself: two one-pole high-passes at VOICE_HIGH_PASS_HZ take it out. */
function highPass(samples: ArrayLike<number>, rate: number): Float32Array {
  const rc = 1 / (2 * Math.PI * VOICE_HIGH_PASS_HZ);
  const a = rc / (rc + 1 / rate);
  const out = Float32Array.from(samples);
  for (let pass = 0; pass < 2; pass++) {
    let previousIn = out[0] ?? 0;
    let previousOut = 0;
    for (let index = 0; index < out.length; index++) {
      const input = out[index];
      previousOut = a * (previousOut + input - previousIn);
      previousIn = input;
      out[index] = previousOut;
    }
  }
  return out;
}

/** PCM16 LE bytes (one or several chunks, 16 kHz unless said) as mono floats. */
export function pcm16Samples(chunks: Uint8Array | readonly Uint8Array[]): Float32Array {
  const list = chunks instanceof Uint8Array ? [chunks] : chunks;
  const out = new Float32Array(list.reduce((total, chunk) => total + (chunk.byteLength >> 1), 0));
  let at = 0;
  for (const chunk of list) {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength & ~1);
    for (let index = 0; index < view.byteLength; index += 2) out[at++] = view.getInt16(index, true) / 32768;
  }
  return out;
}

/** Whether 16 kHz PCM16 LE audio, a dictation piece, holds speech. */
export function pcmHasVoice(chunks: Uint8Array | readonly Uint8Array[], rate = 16_000): boolean {
  return holdsDictationSpeech(pcm16Samples(chunks), rate);
}

/** A WAV file's audio to judge; throws when it cannot all be read (a wrong data length, a sample that is no number). */
function wholeWav(bytes: Uint8Array): MonoAudio {
  if (!wavLengthFits(bytes)) throw new Error('a WAV file that cannot all be read'); // first: it bounds parseWav's walk too
  const audio = parseWav(bytes);
  if (audio.samples.some(Number.isNaN)) throw new Error('a WAV file that cannot all be read');
  return audio;
}

/**
 * Whether a WAV file holds speech, as a dictation piece or (`call`) as a line of a call; undefined when it is no WAV
 * this can read (then nobody knows: hear it).
 */
export function wavHasVoice(bytes: Uint8Array, call = false): boolean | undefined {
  try {
    const audio = wholeWav(bytes);
    return (call ? holdsCallSpeech : holdsDictationSpeech)(audio.samples, audio.sampleRate);
  } catch {
    return undefined;
  }
}

/** The milliseconds of clear speech in a WAV file (clearSpeechMs); undefined when it is no WAV this can read. */
export function wavClearSpeechMs(bytes: Uint8Array): number | undefined {
  try {
    const audio = wholeWav(bytes);
    return clearSpeechMs(audio.samples, audio.sampleRate);
  } catch {
    return undefined;
  }
}

/** Whether 16 kHz PCM16 LE audio, a line of a call, holds speech. */
export function pcmHoldsCallSpeech(chunks: Uint8Array | readonly Uint8Array[], rate = 16_000): boolean {
  return holdsCallSpeech(pcm16Samples(chunks), rate);
}
