// STIMME 21.11.2026: the phone hears a dictation piece itself (ui/lib/dictation-direct.ts over the Android app's port) and
// only a piece that gave nothing goes the PC's way (ui/lib/dictation.ts): the request's shape ({t:'hear', id, data,
// mime, language}), the answer by id, refusals and silence give undefined, nothing without the app's 'hear'; a take
// heard directly is never uploaded, a failed direct piece is uploaded and heard by voice.transcribe as before, and the
// direct answer is the piece's text (Einfach-Runde 29.11.2026: every piece is a WAV; the app takes WAV only). Also nativeCan reads the app's status.
// Owns: these assertions. Never: a real WebView, app or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, type Cutter, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import type { SampleListener } from '../../../src/ui/lib/microphone.ts';
/** A Dictation with a fake microphone, upload and voice.transcribe, and `direct` as given. */
function rig(direct: DictationDeps['direct'], cutter?: () => Cutter) {
  const uploads: string[] = [];
  const transcribed: string[] = [];
  const listeners: SampleListener[] = [];
  const deps: DictationDeps = {
    problem: () => undefined,
    openMicrophone: async (onSamples) => { listeners.push(onSamples); return { stream: {} as MediaStream, close: () => undefined }; },
    upload: async (blob, name) => { uploads.push(blob.type); return { id: 'f'.repeat(64), name, mime: blob.type, size: blob.size } as never; },
    transcribe: async (params) => { transcribed.push(params.language ?? '-'); return { text: 'vom PC', by: 'plan' }; },
    now: () => 1000,
    direct,
    ...(cutter ? { cutter } : {}),
  };
  return { dictation: new Dictation(deps), uploads, transcribed, speak: (seconds: number) => listeners.at(-1)!(new Float32Array(16_000 * seconds).fill(0.25), 16_000) };
}

test('heard by the phone: nothing is uploaded, the text is the take\'s', async () => {
  const languages: Array<string | undefined> = [];
  const t = rig({ ready: () => true, hear: async (_blob, language) => { languages.push(language); return 'vom Handy'; } });
  await t.dictation.start(undefined, { language: 'de-DE' });
  t.speak(2);
  assert.deepEqual(await t.dictation.finish('de-DE'), { text: 'vom Handy' });
  assert.deepEqual(t.uploads, [], 'the take never went over the PC');
  assert.deepEqual(t.transcribed, []);
  assert.deepEqual(languages, ['de-DE'], 'the hint as the PC gets it; the app asks the PC which one it would send');
});

test('the phone could not hear it: the piece is uploaded and heard by voice.transcribe as before', async () => {
  const t = rig({ ready: () => true, hear: async () => undefined });
  await t.dictation.start();
  t.speak(2);
  assert.deepEqual(await t.dictation.finish('de'), { text: 'vom PC' });
  assert.deepEqual(t.uploads, ['audio/wav']);
  assert.deepEqual(t.transcribed, ['de']);
  const thrown = rig({ ready: () => true, hear: async () => { throw new Error('port gone'); } });
  await thrown.dictation.start();
  thrown.speak(2);
  assert.deepEqual(await thrown.dictation.finish('de'), { text: 'vom PC' });
});
