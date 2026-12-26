// Round 61 G and I: a cancelled transcription stays in its lane. G: the old take's cleanup never deletes the target of the take that
// started after it (either order of completion, an old failure too), and the new selection still moves along edits. I: Cancel resolves a
// Send that waited for the take as false at once (no wait for the recognizer); a new deliberate Send uses the current draft.
// Same stand-ins as retry-chip.test.ts: the real dictation.ts and voice.ts over the page's own signals.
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
const tick = () => new Promise((resolve) => setImmediate(resolve));
const gate = <T>() => Promise.withResolvers<T>();
const ref = { id: 'a', name: 'Dictation a.wav', mime: 'audio/wav', size: 38444 };
const mic = { close() { return undefined; } };

/** A page whose first transcription answers through `old`, every later one with 'replace'. */
function page(id: string, old: Promise<{ text: string }>) {
  const key = `local:${id}`;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never; // first: a draft belongs to whoever is here
  updateDraft(key, { text: 'keep', attachments: [] });
  toasts.value = [];
  let feed = () => undefined as unknown;
  let calls = 0;
  (dictation as unknown as { deps: DictationDeps }).deps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (cb: (block: Float32Array, rate: number) => void) => { feed = () => cb(new Float32Array(512).fill(0.25), 16000); return mic; },
    cutter: () => ({ push: (block: Float32Array) => (block.length ? { pcm: [new Uint8Array(38400).fill(60)], ms: 1200 } : null), flush: () => null }),
    upload: async () => ref as never,
    transcribe: async () => (++calls === 1 ? old : { text: 'replace' }),
  } as never;
  return { key, feed: () => feed(), draft: () => draftFor(key).peek() };
}

/** Records, stops and cancels a take whose answer is still outstanding; the chat's next take starts on the selection. */
async function cancelledThenNext(p: ReturnType<typeof page>) {
  await voice.startDictation(p.key); p.feed(); await tick();
  const first = voice.dictateIntoDraft();
  voice.cancelTranscribing(p.key);
  await voice.startDictation(p.key, select);
  return { first }; // boxed: an async function would otherwise wait for the answer that is still outstanding
}

test('G: the old answer arriving before the new Stop leaves the new selection alone', async () => {
  const old = gate<{ text: string }>();
  const p = page('Gearly', old.promise);
  const { first } = await cancelledThenNext(p);
  old.resolve({ text: 'discard' }); await first;
  p.feed(); await voice.dictateIntoDraft();
  assert.equal(p.draft().text, 'Replace'); // the selection "keep" was replaced, not appended to
});

test('G: the old answer arriving after the new Stop leaves it alone, too', async () => {
  const old = gate<{ text: string }>();
  const p = page('Glate', old.promise);
  const { first } = await cancelledThenNext(p);
  p.feed();
  const second = voice.dictateIntoDraft();
  old.resolve({ text: 'discard' }); await first;
  await second;
  assert.equal(p.draft().text, 'Replace');
});

test('G: an old failure does not delete the new target and the selection moves along edits', async () => {
  const old = gate<{ text: string }>();
  const p = page('Gfail', old.promise);
  const { first } = await cancelledThenNext(p);
  old.reject(new Error('gone')); await first;
  updateDraft(p.key, { text: 'say keep' }); // typed before the selection while recording
  p.feed(); await voice.dictateIntoDraft();
  assert.equal(p.draft().text, 'say replace'); // the selection moved to "keep" and only that was replaced
});

test('I: Cancel resolves a Send that waited for the take at once; the next Send uses the current draft', async () => {
  const old = gate<{ text: string }>();
  const p = page('I', old.promise);
  await voice.startDictation(p.key); p.feed(); await tick();
  let first: boolean | 'waiting' = 'waiting';
  let next: boolean | 'waiting' = 'waiting';
  const one = voice.settleTake(p.key).then((ok) => { first = ok; });
  voice.takeCancel(p.key)?.run();
  const two = voice.settleTake(p.key).then((ok) => { next = ok; });
  await tick();
  assert.equal(voice.transcribing.peek().has(p.key), false);
  assert.equal(first, false); // the interrupted Send sends nothing, without the recognizer's answer
  assert.equal(next, true); // a new deliberate Send goes with the draft as it is
  old.resolve({ text: 'late' }); await Promise.all([one, two]);
  assert.equal(p.draft().text, 'keep'); // the late words go nowhere
});
