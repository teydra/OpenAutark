// 24.11.2026 ("Colearning Salzburg" at the end of a dictation): the voice rule (shared/voice/voiced.ts) – what a
// dictation piece without voice is (silence, steady noise, rumble, hum, a tap, the pause before Stop) and that every
// kind of speech, quiet speech over room noise and a single short word too, holds voice; the WAV form and its limits.
// Owns: these assertions. Never: a recognizer, a microphone or files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearSpeechMs, holdsCallSpeech, pcmHasVoice, pcmHoldsCallSpeech, VOICE_MIN_MS, voicedMs, wavClearSpeechMs, wavHasVoice } from '../../../src/shared/voice/voiced.ts';
import { accountNameLetters } from '../../../src/shared/voice/hint.ts';
import { encodeWav, WAV_MAX_CHUNKS, wavLengthFits } from '../../../src/shared/voice/wav.ts';
import { hum, join, mix, pcm16, RATE, rumble, silence, speech, stirs, tap, white } from '../../helpers/voice-signals.ts';

const voiced = (samples: Float32Array) => voicedMs(samples, RATE) >= VOICE_MIN_MS;

test('a piece without voice: digital silence, steady noise, rumble, hum, a tap, a very short piece', () => {
  const cases: Record<string, Float32Array> = {
    'digital silence 8 s': silence(8000),
    'white noise −60 dB': white(3000, 0.001),
    'white noise −45 dB': white(6000, 0.0056),
    'white noise −35 dB': white(10_000, 0.018),
    'rumble −50 dB': rumble(1500, 0.0032),
    'rumble −45 dB': rumble(4000, 0.0056),
    'hum −40 dB': hum(4000, 0.01),
    'room noise and the tap on Stop': join(rumble(4000, 0.0056), tap()),
    'a tap alone': join(white(200, 0.0032), tap()),
    'shorter than a frame': speech(20, 0.1),
  };
  for (const [name, samples] of Object.entries(cases)) assert.equal(voiced(samples), false, `${name}: ${voicedMs(samples, RATE)} ms`);
});

test('speech holds voice: loud, quiet, over room noise, with a long pause after it, one short word', () => {
  const cases: Record<string, Float32Array> = {
    'speech 3 s': speech(3000, 0.1),
    'quiet speech (−40 dB)': speech(3000, 0.01),
    'quiet speech over room noise (0.008 over 0.004)': mix(speech(4000, 0.008), white(4000, 0.004)),
    'speech, then 8 s of silence': join(speech(2000, 0.1), silence(8000)),
    'speech, then 8 s of noise': join(speech(2000, 0.1), white(8000, 0.0056)),
    'one word ("Ja", 300 ms) in a quiet piece': join(white(1000, 0.003), mix(speech(300, 0.05), white(300, 0.003)), white(1000, 0.003)),
    'speech over hum': mix(speech(3000, 0.05), hum(3000, 0.01)),
  };
  for (const [name, samples] of Object.entries(cases)) assert.equal(voiced(samples), true, `${name}: ${voicedMs(samples, RATE)} ms`);
});

test('loud audio is always heard, whatever its shape (a word is never lost to the filter)', () => {
  assert.equal(voiced(new Float32Array(RATE).fill(0.25)), true, 'a steady loud level');
});

test('PCM16 chunks and WAV files read the same; a file the rule cannot read is undefined (heard as before)', () => {
  const words = join(speech(1500, 0.1), silence(500));
  const quiet = join(rumble(2000, 0.0056), tap());
  const bytes = pcm16(words);
  assert.equal(pcmHasVoice([bytes.subarray(0, 1001), bytes.subarray(1001)]), true, 'chunks of any size');
  assert.equal(pcmHasVoice(pcm16(quiet)), false);
  assert.equal(wavHasVoice(encodeWav(words, RATE)), true);
  assert.equal(wavHasVoice(encodeWav(quiet, RATE)), false);
  assert.equal(wavHasVoice(encodeWav(join(speech(1500, 0.1)), 48_000)), true, 'another rate');
  assert.equal(wavHasVoice(new Uint8Array([1, 2, 3, 4, 5])), undefined);
  assert.equal(wavHasVoice(new TextEncoder().encode('OggS not a wav')), undefined);
  const still = encodeWav(quiet, RATE);
  const list = new Uint8Array(still.byteLength + 12);
  list.set(still);
  list.set(new TextEncoder().encode('LIST'), still.byteLength);
  list[still.byteLength + 4] = 4;
  assert.equal(wavHasVoice(list), false, 'a whole chunk after the audio is fine');
  const streamed = encodeWav(quiet, RATE);
  new DataView(streamed.buffer).setUint32(40, 0xffffffff, true);
  assert.equal(wavHasVoice(streamed), false, 'a streamed WAV claims more than it has');
  const short = encodeWav(words, RATE);
  new DataView(short.buffer).setUint32(40, 0, true);
  assert.equal(wavHasVoice(short), undefined, 'a length never filled in: nobody knows');
  assert.equal(wavHasVoice(short, true), undefined);
  assert.equal(wavClearSpeechMs(short), undefined);
});

/** A WAV of these samples with this many chunks in all (fmt, data, then empty ones). */
function wavOfChunks(samples: Float32Array, chunks: number): Uint8Array {
  const wav = encodeWav(samples, RATE);
  const out = new Uint8Array(wav.byteLength + (chunks - 2) * 8);
  out.set(wav);
  for (let at = wav.byteLength; at < out.byteLength; at += 8) out.set([0x4a, 0x55, 0x4e, 0x4b], at); // "JUNK", length 0
  return out;
}

test('01.12.2026: a WAV of too many chunks is not read to its end, and is heard', () => {
  const quiet = join(rumble(2000, 0.0056), tap());
  const most = wavOfChunks(quiet, WAV_MAX_CHUNKS);
  assert.equal(wavLengthFits(most), true);
  assert.equal(wavHasVoice(most), false, 'the most chunks: still judged');
  for (const samples of [quiet, speech(1500, 0.1)]) {
    const more = wavOfChunks(samples, WAV_MAX_CHUNKS + 1);
    assert.equal(wavLengthFits(more), false);
    assert.equal(wavHasVoice(more), undefined, 'one more: nobody knows');
    assert.equal(wavHasVoice(more, true), undefined);
    assert.equal(wavClearSpeechMs(more), undefined);
  }
  let reads = 0;
  class Counted extends Uint8Array {
    override subarray(begin?: number, end?: number): Uint8Array<ArrayBuffer> {
      reads++;
      return new Uint8Array(this.buffer as ArrayBuffer, this.byteOffset + (begin ?? 0), (end ?? this.length) - (begin ?? 0));
    }
  }
  assert.equal(wavLengthFits(new Counted(wavOfChunks(quiet, 100_000))), false);
  assert.ok(reads <= WAV_MAX_CHUNKS, `${reads} chunks read`);
});
test('01.12.2026: a call line needs speech, not only a sound that rose – pitched voice or long loud audio', () => {
  const quiet = join(white(500, 0.002), silence(100));
  for (const pitch of [80, 110, 180, 250, 350]) assert.equal(holdsCallSpeech(join(quiet, speech(600, 0.03, pitch), quiet), RATE), true, `a voice at ${pitch} Hz`);
  assert.equal(voiced(stirs(5000)), true, 'things moving pass the dictation rule');
  for (const seed of [1, 7, 42, 1000]) {
    assert.equal(holdsCallSpeech(stirs(8000, {}, seed), RATE), false, `bursts, seed ${seed}`);
    assert.equal(holdsCallSpeech(stirs(8000, { dull: true }, seed), RATE), false, `muffled bursts, seed ${seed}`);
    assert.equal(holdsCallSpeech(white(8000, 0.03, seed), RATE), false, `steady noise, seed ${seed}`);
  }
  const words = join(quiet, speech(900, 0.1), quiet);
  assert.equal(pcmHoldsCallSpeech(pcm16(words)), true);
  assert.equal(pcmHoldsCallSpeech(pcm16(stirs(3000))), false);
  assert.equal(wavHasVoice(encodeWav(words, 48_000), true), true, 'another rate');
  assert.equal(wavHasVoice(encodeWav(stirs(3000), RATE), true), false);
  assert.equal(wavHasVoice(new Uint8Array([1, 2, 3]), true), undefined);
});

test('01.12.2026: clear speech is a voice at the microphone, not a far one and not noise', () => {
  assert.ok(clearSpeechMs(join(white(500, 0.002), speech(2000, 0.1), white(500, 0.002)), RATE) >= 600);
  assert.equal(clearSpeechMs(join(white(500, 0.001), speech(2000, 0.005), white(500, 0.001)), RATE), 0, 'a far voice');
  assert.equal(clearSpeechMs(stirs(5000, { burst: 0.04 }), RATE), 0, 'noise');
  assert.equal(wavClearSpeechMs(new Uint8Array([1, 2, 3])), undefined);
});

test('01.12.2026: a text is an account name only when its words are exactly the name part of an address', () => {
  const accounts = [{ email: 'erika.mustermann7@example.org' }, { email: 'jane@example.org' }, {}];
  for (const text of ['Erika Mustermann.', 'Mustermann, Erika', 'Eri-ka Mustermann?', 'ErikaMustermann']) {
    assert.equal(accountNameLetters(text, accounts), 15, text);
  }
  for (const text of ['', 'Yes.', 'Mustermann', 'Mustermann Mustermann', 'Erika von Mustermann', 'Erika Musterfrau', 'Jane', 'example.org']) {
    assert.equal(accountNameLetters(text, accounts), 0, text);
  }
});