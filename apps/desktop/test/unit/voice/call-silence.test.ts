// 01.12.2026 (call test on a phone: twice a short sentence stood in the chat as the person's words while nobody spoke,
// and the call's voice answered it): in a call, silence and near-silence are never a sentence of the person. A call take
// (voice.transcribe `live`) without speech reaches no recognizer – the page does not even upload it – and a recognizer
// that writes nothing but the name of a login's address for a take with no clear speech is not believed.
// Owns: these assertions. Never: a real recognizer, microphone, account or recording (all signals are made up).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { ConversationCapture } from '../../../src/ui/chat/composer/conversation-audio.ts';
import { join, mix, RATE, rumble, silence, speech, stirs, tap, white } from '../../helpers/voice-signals.ts';

const FILE_ID = 'd'.repeat(64);

/** One take heard by a plan recognizer that writes `answer` for whatever it gets; `asked` counts the requests. */
async function hear(samples: Float32Array, options: { answer?: string; live?: boolean; email?: string } = {}) {
  const asked: string[] = [];
  const bytes = encodeWav(samples, RATE);
  const services = {
    settings: { get: () => ({ voice: { vocabulary: [] }, routing: {} }) },
    catalog: { list: () => [] },
    accounts: { get: () => undefined, candidates: () => [], list: () => [{ label: 'Plan', email: options.email ?? 'erika.mustermann@example.org' }] },
    files: { get: (id: string) => (id === FILE_ID ? { id, createdAt: 1, mime: 'audio/wav', name: 'Utterance.wav', size: bytes.byteLength } : undefined), read: async () => bytes },
    log: { info: () => undefined, debug: () => undefined },
  } as unknown as RuntimeServices;
  const fetch: FetchFn = async () => { throw new Error('no network in this test'); };
  const plan = async () => { asked.push('plan'); return { text: options.answer ?? 'Thank you.' }; };
  const heard = await new Transcriber({ services: () => services, fetch, plan }).transcribe({ fileId: FILE_ID, ...(options.live === false ? {} : { live: true as const }) });
  return { text: heard.text, asked: asked.length };
}

/** A take as a call cuts it: a moment before the line, the line, the silence that ended it. */
const take = (line: Float32Array) => join(white(300, 0.002), line, white(1100, 0.002));

test('a call take without speech reaches no recognizer and is no words: silence, noise, rumble, a tap, things moving in the room', async () => {
  const cases: Record<string, Float32Array> = {
    'digital silence': silence(4000),
    'steady room noise': white(5000, 0.006),
    'rumble and a tap': join(rumble(3000, 0.0056), tap()),
    'a quiet room in which something rustles': stirs(5000),
    'muffled bumps': stirs(4200, { dull: true }),
    'louder rustling, still no voice': stirs(5500, { room: 0.004, burst: 0.04 }),
    'several clatters': take(join(white(80, 0.15, 21), silence(300), white(80, 0.15, 22), silence(300), white(80, 0.15, 23), silence(300), white(80, 0.15, 24))),
  };
  for (const [name, samples] of Object.entries(cases)) assert.deepEqual(await hear(samples), { text: '', asked: 0 }, name);
});

test('spoken lines of a call are heard as before: a sentence, a single short word, quiet speech over room noise, high and low voices', async () => {
  const cases: Record<string, Float32Array> = {
    'a sentence': take(speech(2500, 0.1)),
    'a single short word': take(speech(300, 0.05)),
    'a clipped word, consonants around one short vowel': take(join(white(110, 0.03, 31), speech(60, 0.1), white(110, 0.03, 32))),
    'quiet speech over room noise': take(mix(speech(2500, 0.012), white(2500, 0.004))),
    'a low voice': take(speech(1500, 0.05, 90)),
    'a high voice': take(speech(1500, 0.05, 280)),
    'speech while things move in the room': mix(take(speech(2500, 0.05)), stirs(3900)),
    'a loud whisper (no pitch, close to the microphone)': take(white(900, 0.08)),
  };
  for (const [name, samples] of Object.entries(cases)) assert.deepEqual(await hear(samples), { text: 'Thank you.', asked: 1 }, name);
});

test("a call take with no clear speech whose text is only the name of a login's address is no words; every other text and a clearly spoken name stay", async () => {
  const faint = take(speech(1500, 0.006)); // a voice far away: it goes to the recognizer, which writes the account's name
  for (const answer of ['Erika Mustermann.', 'Mustermann Erika', ' eri-ka, Mustermann!']) {
    assert.deepEqual(await hear(faint, { answer }), { text: '', asked: 1 }, answer);
  }
  assert.deepEqual(await hear(faint, { answer: 'Please ask Erika Mustermann today.' }), { text: 'Please ask Erika Mustermann today.', asked: 1 }, 'a sentence that holds the name');
  assert.deepEqual(await hear(faint, { answer: 'Mustermann.' }), { text: 'Mustermann.', asked: 1 }, 'a part of the name');
  assert.deepEqual(await hear(faint, { answer: 'Yes.' }), { text: 'Yes.', asked: 1 });
  assert.deepEqual(await hear(take(speech(2000, 0.1)), { answer: 'Erika Mustermann.' }), { text: 'Erika Mustermann.', asked: 1 }, 'said clearly, it is the person\'s word');
  assert.deepEqual(await hear(faint, { answer: 'Erika Mustermann.', live: false }), { text: 'Erika Mustermann.', asked: 1 }, 'a dictation keeps its rule: the person reads it before it is sent');
});

test('the call page uploads no take without speech, even when its voice detector took it for a line', async () => {
  let now = 0;
  let feed: ((samples: Float32Array, rate: number) => void) | undefined;
  const uploads: Blob[] = [];
  const spoken: string[] = [];
  const capture = new ConversationCapture({ utterance: async (_mic, fileId) => { spoken.push(fileId); } }, (error) => { throw error; }, {
    openMicrophone: async (listener) => { feed = listener; return { stream: { getAudioTracks: () => [] } as unknown as MediaStream, close: () => undefined }; },
    upload: async (blob) => { uploads.push(blob); return { id: `file_${uploads.length}` }; },
    now: () => now,
    // a voice detector that takes any sound for a voice, and a turn model that says "finished" at once
    turnModels: async () => ({ speech: async (frame) => (Math.sqrt(frame.reduce((sum, v) => sum + v * v, 0) / frame.length) > 0.008 ? 0.9 : 0), finished: async () => 1 }),
  });
  await capture.open();
  capture.follow({ id: 'mic_1', conversationId: 'ch_a', status: 'listening' });
  const play = async (samples: Float32Array) => {
    for (let at = 0; at < samples.length; at += 1360) { // 85 ms blocks, as the browser capture sends them
      now += 85;
      feed!(samples.subarray(at, at + 1360), RATE);
      await new Promise<void>((resolve) => setImmediate(resolve)); // the models answer between two blocks
    }
  };
  await play(join(silence(600), white(700, 0.02), silence(900)));
  await play(join(silence(600), stirs(3000, { burst: 0.03 }), silence(900)));
  assert.equal(uploads.length, 0, 'noise: nothing leaves the page');
  await play(join(silence(600), speech(900, 0.1), silence(900)));
  assert.ok(uploads.length >= 1, 'a spoken line goes out');
  assert.equal(spoken.length, uploads.length);
  capture.close();
});
