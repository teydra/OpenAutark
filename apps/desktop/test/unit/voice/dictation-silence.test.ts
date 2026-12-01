// 01.12.2026: in dictation, too, noise is never the person's words. A dictation piece or a sent voice recording that
// holds only short sound without a voice (a rustle, keys, a bump) reaches no recognizer – in the page and in the
// runtime –, and a recognizer that writes nothing but the name of a login's address for a take with no clear speech is
// not believed. Short words, quiet voices and a whispered sentence are heard as before.
// Owns: these assertions. Never: a real recognizer, microphone, account or recording (all signals are made up).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import type { SampleListener } from '../../../src/ui/lib/microphone.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { join, RATE, silence, speech, stirs, white } from '../../helpers/voice-signals.ts';

const FILE_ID = 'e'.repeat(64);

/** Noise that rises a few times and holds no voice: what a pause with something moving sounds like. */
const rustle = () => stirs(3900, { burst: 0.03 });
/** A whispered sentence: syllables of noise, two seconds of them, never loud. */
const whisper = () => join(...Array.from({ length: 10 }, (_, i) => join(white(220, 0.015, 40 + i), white(90, 0.001, 60 + i))));

/** One WAV heard by a plan recognizer that writes `answer` for whatever it gets – as a dictation piece or as a sent recording. */
function rig(samples: Float32Array, answer = 'Thank you.', bytes = encodeWav(samples, RATE)) {
  const asked: string[] = [];
  const services = {
    settings: { get: () => ({ voice: { vocabulary: [] }, routing: {} }) },
    catalog: { list: () => [] },
    accounts: { get: () => undefined, candidates: () => [], list: () => [{ label: 'Plan', email: 'erika.mustermann@example.org' }] },
    secrets: { redact: (text: string) => text },
    files: { get: (id: string) => (id === FILE_ID ? { id, createdAt: 1, mime: 'audio/wav', name: 'dictation-1.wav', size: bytes.byteLength } : undefined), read: async () => bytes },
    log: { info: () => undefined, debug: () => undefined },
  } as unknown as RuntimeServices;
  const fetch: FetchFn = async () => { throw new Error('no network in this test'); };
  const plan = async () => { asked.push('plan'); return { text: answer }; };
  const transcriber = new Transcriber({ services: () => services, fetch, plan, correct: false });
  return {
    piece: async () => ({ text: (await transcriber.transcribe({ fileId: FILE_ID })).text, asked: asked.length }),
    recording: async () => ({ text: await transcriber.transcript(FILE_ID, { chatId: 'ch_a' }), asked: asked.length }),
  };
}

test('a dictation piece or a sent recording with only noise reaches no recognizer and is no words', async () => {
  const cases: Record<string, Float32Array> = {
    'something rustles': rustle(),
    'muffled bumps': stirs(4200, { dull: true }),
    'one clatter before Stop': join(white(800, 0.002), white(300, 0.1, 9), white(800, 0.002)),
  };
  for (const [name, samples] of Object.entries(cases)) {
    assert.deepEqual(await rig(samples).piece(), { text: '', asked: 0 }, `piece: ${name}`);
    assert.deepEqual(await rig(samples).recording(), { text: '', asked: 0 }, `recording: ${name}`);
  }
});

test('dictated speech is heard as before: a short word, a quiet voice, a whispered sentence', async () => {
  const cases: Record<string, Float32Array> = {
    'a single short word': join(white(300, 0.002), speech(300, 0.05), white(500, 0.002)),
    'a quiet voice': speech(2500, 0.008),
    'a whispered sentence': whisper(),
  };
  for (const [name, samples] of Object.entries(cases)) {
    assert.deepEqual(await rig(samples).piece(), { text: 'Thank you.', asked: 1 }, `piece: ${name}`);
    assert.deepEqual(await rig(samples).recording(), { text: 'Thank you.', asked: 1 }, `recording: ${name}`);
  }
});

test('a WAV whose header gives too short a data length is heard, not taken for silence', async () => {
  const words = speech(2500, 0.1);
  for (const length of [0, 2048]) {
    const bytes = encodeWav(words, RATE);
    new DataView(bytes.buffer).setUint32(40, length, true);
    assert.deepEqual(await rig(words, 'Thank you.', bytes).piece(), { text: 'Thank you.', asked: 1 }, `piece: ${length}`);
    assert.deepEqual(await rig(words, 'Thank you.', bytes).recording(), { text: 'Thank you.', asked: 1 }, `recording: ${length}`);
  }
});

test("a dictation with no clear speech whose text is only the name of a login's address is no words", async () => {
  const faint = speech(1500, 0.006);
  assert.deepEqual(await rig(faint, 'Erika Mustermann.').piece(), { text: '', asked: 1 });
  assert.deepEqual(await rig(faint, 'Erika Mustermann.').recording(), { text: '', asked: 1 });
  assert.deepEqual(await rig(faint, 'Write to Erika Mustermann.').piece(), { text: 'Write to Erika Mustermann.', asked: 1 }, 'a sentence that holds the name');
  assert.deepEqual(await rig(speech(2000, 0.1), 'Erika Mustermann.').piece(), { text: 'Erika Mustermann.', asked: 1 }, 'said clearly, it is the person\'s word');
});

test('the dictating page hands no piece of noise to any recognizer, direct or through the PC', async () => {
  for (const [samples, heard] of [[rustle(), 0], [speech(2000, 0.1), 1]] as const) {
    const direct: string[] = [];
    const pc: string[] = [];
    let listener: SampleListener | undefined;
    const deps: DictationDeps = {
      problem: () => undefined,
      openMicrophone: async (onSamples) => { listener = onSamples; return { stream: {} as MediaStream, close: () => undefined }; },
      upload: async () => ({ id: FILE_ID, name: 'dictation-1.wav', mime: 'audio/wav', size: 1, createdAt: 1 }),
      transcribe: async () => { pc.push('pc'); return { text: 'Thank you.' }; },
      now: () => 0,
      direct: { ready: () => true, hear: async () => { direct.push('direct'); return 'Thank you.'; } },
    };
    const dictation = new Dictation(deps);
    await dictation.start();
    listener!(join(samples, silence(200)), RATE);
    const result = await dictation.finish();
    assert.deepEqual([result.text, direct.length, pc.length], [heard ? 'Thank you.' : '', heard, 0]);
  }
});
