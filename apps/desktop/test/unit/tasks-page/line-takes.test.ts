// 2.1.114: a take spoken into the Tasks page's line (src/ui/tasks/line-takes.ts, use-dictation.ts): its words stand at once, the
// hearing model's better ones replace exactly them – never a word the person typed or changed, never while the line is being
// given – and its recording goes with the task made of them. The feedback form asks for neither.
// Owns: these assertions. Never: a real microphone, plan or runtime (the take and the calls are faked).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { dictation } from '../../../src/ui/lib/dictation.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession } from '../../../src/ui/lib/session.ts';
import { fieldTake } from '../../../src/ui/chat/composer/field-words.ts';
import { startDictation } from '../../../src/ui/chat/composer/voice.ts';
import { dropLineTakes, keepLineTake, lineSounds } from '../../../src/ui/tasks/line-takes.ts';
import { startLineSync } from '../../../src/ui/tasks/line-sync.ts';
import { clearLine, lineOf } from '../../../src/ui/tasks/page-state.ts';
import { stopFieldTake } from '../../../src/ui/tasks/use-dictation.ts';
import { joinSaid } from '../../../src/ui/tasks/when-text.ts';

Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => undefined }, language: 'de-DE' }, configurable: true });
(globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
// No tasks.saveDraft: this page's line only. The upload still needs a negotiated author.
const member = (id: string) => loadSession(async () => ({
  kind: 'person', person: { id, name: id, title: '', scopes: { spaces: [], startChats: true, assignAgents: true } }, secure: true,
  allowedMethods: ['files.upload', 'files.uploadChunk', 'voice.transcribe', 'voice.best'],
}));
await member('per_line');

const fake = dictation as unknown as Record<string, unknown>;
let asked: unknown;
let said = '';
fake.start = async () => undefined;
fake.finish = async (_language: string, options: { sound?: unknown }) => {
  asked = options.sound;
  return { text: said, ...(options.sound ? { sound: { name: 'take.wav', blob: new Blob([new Uint8Array(9)], { type: 'audio/wav' }) } } : {}) };
};

let better: PromiseWithResolvers<unknown>;
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  if (method === 'voice.best') return better.promise;
  return { fileId: 'file_take', ref: { id: 'file_take', name: 'take.wav', mime: 'audio/wav', size: 9 }, id: 'file_take', name: 'take.wav', mime: 'audio/wav', size: 9, uploadId: 'u', done: true };
};

startLineSync();
const line = lineOf('main');
const KEY = 'tasks:main';
const append = (words: string) => { line.text.value = joinSaid(line.text.peek(), words); };
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 1)); };
/** Speaks `words` into the line, as the mic button's Stop does. */
async function speak(words: string, key = KEY): Promise<void> {
  said = words;
  await startDictation(key, undefined, { attach: false });
  await fieldTake(key, stopFieldTake(key, append), append);
  await settle();
}
beforeEach(() => { dropLineTakes(line.text.peek()); clearLine(line); line.giving.value = false; calls.length = 0; better = Promise.withResolvers(); rpc.status.value = 'open'; });

test('the better words replace the spoken ones, what was typed before and after stays, and the PC hears what was typed', async () => {
  line.text.value = 'Montag:';
  await speak('ruf den thomas an');
  assert.equal(line.text.peek(), 'Montag: ruf den thomas an', 'the first words at once');
  line.text.value += ', wegen Freilassing';
  const best = calls.find((call) => call.method === 'voice.best')!;
  assert.equal(best.params.text, 'ruf den thomas an');
  assert.equal(best.params.typed, 'Montag:');
  assert.equal((best.params.from as { way?: string }).way, 'task');
  better.resolve({ text: 'Ruf den Tomasz\nan.' });
  await settle();
  assert.equal(line.text.peek(), 'Montag: Ruf den Tomasz an, wegen Freilassing', 'one line stays one task');
});

test('words the person changed stay theirs, and so does a line that is being given', async () => {
  await speak('ruf den thomas an');
  line.text.value = 'ruf den Tommy an';
  better.resolve({ text: 'Ruf den Tomasz an.' });
  await settle();
  assert.equal(line.text.peek(), 'ruf den Tommy an');
  assert.deepEqual(await lineSounds(line.text.peek()), { files: [] }, 'its sound no longer says what stands there');

  better = Promise.withResolvers();
  clearLine(line);
  await speak('kauf milch');
  line.giving.value = true;
  better.resolve({ text: 'Kauf Hafermilch.' });
  await settle();
  assert.equal(line.text.peek(), 'kauf milch');
});

test('the recording goes with the task, also under its better words, uploaded once; a given line is done with it', async () => {
  await speak('kauf milch');
  better.resolve({ text: 'Kauf Hafermilch' });
  await settle();
  const text = line.text.peek();
  assert.equal(text, 'Kauf Hafermilch');
  const { files: [sound], marks } = await lineSounds(text);
  assert.equal(sound?.mime, 'audio/wav');
  assert.deepEqual(marks, { dictated: [{ start: 0, end: text.length, file: sound.fileId }] });
  assert.equal(new Set(calls.filter((call) => call.method.startsWith('files.upload')).map((call) => JSON.stringify(call.params))).size, calls.filter((call) => call.method.startsWith('files.upload')).length, 'no piece twice');
  dropLineTakes(text);
  assert.deepEqual(await lineSounds(text), { files: [] });
});

test('a line given before its better words came says which words are spoken, so the PC writes them anew', async () => {
  line.text.value = 'Montag:';
  await speak('ruf den thomas an');
  const text = line.text.peek();
  const { files, marks } = await lineSounds(text);
  assert.equal(files.length, 1);
  const [{ start, end, file, best }] = marks!.dictated!;
  assert.deepEqual([text.slice(start, end), file, best], ['ruf den thomas an', files[0].fileId, undefined]);
});

test('a change of author before the deferred hearing blocks the upload and sound of the old line', async () => {
  const text = 'same words';
  line.text.value = text;
  keepLineTake(line, { name: 'first.wav', blob: new Blob(['one'], { type: 'audio/wav' }) }, text);
  try {
    await member('per_next');
    await settle();
    assert.deepEqual(calls, []);
    assert.deepEqual(await lineSounds(text), { files: [] });
  } finally { await member('per_line'); }
});

test('the feedback form: its take\'s sound is not asked for, no hearing model hears it', async () => {
  await speak('das ist ein test', 'feedback');
  assert.equal(asked, false);
  assert.equal(calls.some((call) => call.method === 'voice.best'), false);
});
