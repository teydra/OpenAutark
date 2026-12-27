// Round 61 E and F: a cancel really stops the take. E: a piece whose upload was still pending when dictation was cancelled
// asks for no transcription once the upload completes (a normal Stop still does). F: a stopped recording-only take whose
// "Cancel" was clicked while its upload was pending attaches nothing and says nothing when the upload completes.
// Same stand-ins as dictation-lost.test.ts: the real dictation.ts, voice.ts and take-outcome.ts over the page's own signals.
// Owns: these assertions. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import * as voice from '../../../src/ui/chat/composer/voice.ts';
import { draftFor, updateDraft } from '../../../src/ui/chat/composer/draft.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';

const timer = globalThis.setTimeout;
(globalThis as { setTimeout: unknown }).setTimeout = (...args: Parameters<typeof timer>) => (timer(...args) as unknown as { unref(): unknown }).unref();
(globalThis as { AudioContext: unknown }).AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };

const ref = { id: 'a', name: 'Dictation a.wav', mime: 'audio/wav', size: 38444 };
const mic = { close() { return undefined; } };
const voiced = () => ({ pcm: [new Uint8Array(38400).fill(60)], ms: 1200 });
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A Dictation whose first feed() is a 1.2 s voiced piece; its upload waits for `release()`; `calls` counts transcriptions. */
function rig() {
  let feed = (): void => undefined;
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: unknown[] = [];
  let next = 0;
  const deps: DictationDeps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (cb) => { feed = () => cb(new Float32Array(512).fill(0.25), 16_000); return mic; },
    cutter: () => ({ push: (b) => (b.length && next++ === 0 ? voiced() : null), flush: () => null }),
    upload: async () => { await gate; return ref as never; },
    hold: async () => { throw new Error('Storage full'); },
    transcribe: async (params) => { calls.push(params); return { text: 'send it' }; },
  };
  return { deps, dictation: new Dictation(deps), feed: () => feed(), release: () => release(), calls };
}

test('E: a take cancelled while a piece uploads asks for no transcription once the upload completes', async () => {
  const t = rig();
  await t.dictation.start();
  t.feed(); // cut while the microphone still runs: its upload starts and its hearing waits for it
  await settle(); // the hearing is now waiting for the upload (before that, the early cancel check already holds)
  t.dictation.cancel();
  t.release();
  await settle();
  assert.equal(t.calls.length, 0);
});

test('E: a normal Stop still hears the piece whose upload finishes afterwards', async () => {
  const t = rig();
  await t.dictation.start();
  t.feed();
  const finished = t.dictation.finish();
  t.release();
  assert.equal((await finished).text, 'send it');
  assert.equal(t.calls.length, 1);
});

// ------------------------------------------------------------------ F (voice.ts: recording-only take)

function page(id: string) {
  const key = `local:${id}`;
  session.value = null; // nothing can transcribe: the stopped take becomes a recording (first: a draft belongs to whoever is here)
  updateDraft(key, { text: 'keep' });
  toasts.value = [];
  const made = rig();
  (dictation as unknown as { deps: unknown }).deps = made.deps;
  return { key, feed: made.feed, release: made.release, chips: () => draftFor(key).peek().attachments.length, titles: () => toasts.peek().map((toast) => toast.title) };
}

test('F: Cancel while the recording uploads – no chip, no "attached" notice, and the waiting Send does not go', async () => {
  const p = page('F');
  await voice.startDictation(p.key);
  p.feed();
  const send = voice.settleTake(p.key);
  await settle();
  voice.cancelTranscribing(p.key);
  p.release();
  assert.equal(await send, false);
  assert.equal(p.chips(), 0);
  assert.deepEqual(p.titles(), []);
});

test('F: an ordinary recording is still attached, with its notice; Send then waits for the person to look', async () => {
  const p = page('Fcontrol');
  await voice.startDictation(p.key);
  p.feed();
  const send = voice.settleTake(p.key);
  p.release();
  assert.equal(await send, false);
  assert.equal(p.chips(), 1);
  assert.deepEqual(p.titles(), ['Dictation attached as a recording']);
});
