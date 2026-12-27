// Round 61 B and H: "Transcribe again" on a recording chip. B: a chip removed while its retry is heard retires the retry – the late
// words go nowhere (the text, the selection and the other chips stay) and a Send waiting for it does not send them. H: a retry does not
// take over a chat whose microphone is still opening (the chip stays for later); another chat retries independently.
// Same stand-ins as dictation-start.test.ts: the real dictation.ts and voice.ts over the page's own signals.
// Owns: these assertions. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import * as voice from '../../../src/ui/chat/composer/voice.ts';
import { draftFor, updateDraft } from '../../../src/ui/chat/composer/draft.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';

const timer = globalThis.setTimeout;
(globalThis as { setTimeout: unknown }).setTimeout = (...args: Parameters<typeof timer>) => (timer(...args) as unknown as { unref(): unknown }).unref();
(globalThis as { AudioContext: unknown }).AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };

const select = { start: 0, end: 4, focused: true };
const settle = () => new Promise((resolve) => setImmediate(resolve));
const gate = <T>() => Promise.withResolvers<T>();
const ref = { id: 'a', name: 'Dictation a.wav', mime: 'audio/wav', size: 38444 };
const chip = (id: string) => ({ ...ref, id, fileId: id });
const mic = { close() { return undefined; } };

/** A page whose retry of file `id` answers through `heard[id]` (other files: 'replace'), the microphone through `opening`. */
function page(id: string, heard: Record<string, Promise<{ text: string }>> = {}, opening?: Promise<typeof mic>) {
  const key = `local:${id}`;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never; // first: a draft belongs to whoever is here
  updateDraft(key, { text: 'keep', attachments: [] });
  toasts.value = [];
  let feed = () => undefined as unknown;
  const deps: DictationDeps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (cb: (block: Float32Array, rate: number) => void) => { feed = () => cb(new Float32Array(512).fill(0.25), 16000); return opening ? await opening : mic; },
    cutter: () => ({ push: (block: Float32Array) => (block.length ? { pcm: [new Uint8Array(38400).fill(60)], ms: 1200 } : null), flush: () => null }),
    upload: async () => ({ ...ref, id: 'new' }) as never,
    transcribe: async ({ fileId }: { fileId: string }) => heard[fileId] ?? { text: 'replace' },
  } as never;
  (dictation as unknown as { deps: DictationDeps }).deps = deps;
  return { key, feed: () => feed(), draft: () => draftFor(key).peek() };
}

test('B: a chip removed while its retry is heard keeps the late words out of the draft', async () => {
  const heard = gate<{ text: string }>();
  const p = page('B', { a: heard.promise });
  updateDraft(p.key, { attachments: [chip('a'), chip('b')] });
  const retry = voice.retryTake(p.key, p.draft().attachments[0]!, select);
  updateDraft(p.key, { attachments: [chip('b')] }); // the chip is removed meanwhile
  heard.resolve({ text: 'delete' });
  await retry;
  assert.equal(p.draft().text, 'keep');
  assert.deepEqual(p.draft().attachments.map((entry) => entry.fileId), ['b']);
  assert.equal(voice.transcribing.peek().has(p.key), false);
});

test('B: removing the chip retires its retry at once and a waiting Send does not send the late words', async () => {
  const heard = gate<{ text: string }>();
  const p = page('Bsend', { a: heard.promise });
  updateDraft(p.key, { attachments: [chip('a'), chip('b')] });
  const retry = voice.retryTake(p.key, p.draft().attachments[0]!, select);
  let send: boolean | 'waiting' = 'waiting';
  void voice.settleTake(p.key).then((ok) => { send = ok; });
  updateDraft(p.key, { attachments: [chip('b')] });
  voice.dropRetry(p.key, 'a'); // the chip's ×
  await settle();
  assert.equal(voice.transcribing.peek().has(p.key), false); // the spinner is gone before any answer
  heard.resolve({ text: 'delete' });
  await retry;
  await settle();
  assert.equal(send, false); // the Send that waited does not send
  assert.equal(p.draft().text, 'keep');
  assert.deepEqual(p.draft().attachments.map((entry) => entry.fileId), ['b']);
  voice.dropRetry(p.key, 'b'); // no retry of that chip: nothing happens
});

test('B: removing another chip leaves a running retry alone', async () => {
  const heard = gate<{ text: string }>();
  const p = page('Bother', { a: heard.promise });
  updateDraft(p.key, { attachments: [chip('a'), chip('b')] });
  const retry = voice.retryTake(p.key, p.draft().attachments[0]!, select);
  voice.dropRetry(p.key, 'b');
  assert.equal(voice.transcribing.peek().has(p.key), true);
  heard.resolve({ text: 'delete' });
  await retry;
  assert.equal(p.draft().text, 'Delete');
  assert.deepEqual(p.draft().attachments.map((entry) => entry.fileId), ['b']);
});

test('H: a retry does not take over a starting microphone; the chip stays and another chat retries independently', async () => {
  const opening = gate<typeof mic>();
  const p = page('H', { a: Promise.resolve({ text: 'late' }) }, opening.promise);
  updateDraft(p.key, { attachments: [chip('a')] });
  const start = voice.startDictation(p.key, select);
  await voice.retryTake(p.key, p.draft().attachments[0]!);
  assert.equal(voice.transcribing.peek().has(p.key), false);
  const other = page('Hother', { a: Promise.resolve({ text: 'there' }) });
  updateDraft(other.key, { attachments: [chip('a')] });
  await voice.retryTake(other.key, other.draft().attachments[0]!);
  assert.match(other.draft().text, /there/i);
  assert.equal(other.draft().attachments.length, 0);
  opening.resolve(mic);
  await start;
  p.feed();
  assert.equal(await voice.settleTake(p.key), true);
  assert.equal(p.draft().text, 'Replace'); // the mic words replaced the selection, nothing else was appended
  assert.deepEqual(p.draft().attachments.map((entry) => entry.fileId), ['a']); // still there to try later
  await voice.retryTake(p.key, p.draft().attachments[0]!);
  assert.equal(p.draft().attachments.length, 0);
});
