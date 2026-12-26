// Round 61 A and D: audio that could be neither uploaded nor held is reported, never mistaken for silence, and the Send
// gate (settleTake) stays shut for it. Dictation runs with stand-in microphone, cutter and storage; the real voice.ts
// and take-outcome.ts run on top of it over the page's own draft and toast signals (no DOM, no network).
// Owns: these assertions. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dictation, TakeNotTranscribed, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { dictation } from '../../../src/ui/lib/dictation.ts';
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
const full = async (): Promise<never> => { throw new Error('Storage full'); };
const voiced = () => ({ pcm: [new Uint8Array(38400).fill(60)], ms: 1200 });
const silent = () => ({ pcm: [new Uint8Array(38400)], ms: 1200 });

/** A Dictation whose k-th feed() is a 1.2 s piece (`pieces[k]`), with the given storage. */
function rig(pieces: Array<() => { pcm: Uint8Array[]; ms: number }>, overrides: Partial<DictationDeps> = {}) {
  let feed = (): void => undefined;
  let next = 0;
  const deps: DictationDeps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (cb) => { feed = () => cb(new Float32Array(512).fill(0.25), 16_000); return mic; },
    cutter: () => ({ push: (b) => (b.length ? pieces[next++]() : null), flush: () => null }),
    upload: async () => ref as never, hold: full, transcribe: async () => ({ text: 'send it' }),
    ...overrides,
  };
  return { dictation: new Dictation(deps), feed: () => feed() };
}

test('a voiced piece that can be neither uploaded nor held is counted as lost; the words of the other piece stay', async () => {
  let uploads = 0;
  const t = rig([voiced, voiced], { upload: async () => (++uploads === 1 ? ref as never : full()) });
  await t.dictation.start();
  t.feed(); t.feed();
  const result = await t.dictation.finish();
  assert.equal(result.text, 'send it');
  assert.equal(result.lost, 1);
  assert.equal(result.kept, undefined);
});

test('a piece without voice is no failure, even when it cannot be stored', async () => {
  const t = rig([silent, voiced], { upload: async () => full() });
  await t.dictation.start();
  t.feed(); t.feed();
  const finished = await t.dictation.finish().catch((error: unknown) => error) as TakeNotTranscribed;
  assert.ok(finished instanceof TakeNotTranscribed);
  assert.equal(finished.lost, 1, 'only the voiced piece');
  const quiet = rig([silent], { upload: async () => full() });
  await quiet.dictation.start();
  quiet.feed();
  assert.deepEqual(await quiet.dictation.keep(), { kept: [], lost: 0 });
});

test('keep() keeps what saved and counts what did not', async () => {
  let uploads = 0;
  const t = rig([voiced, voiced], { upload: async () => (++uploads === 1 ? ref as never : full()) });
  await t.dictation.start();
  t.feed(); t.feed();
  const { kept, lost } = await t.dictation.keep();
  assert.equal(kept.length, 1);
  assert.equal(lost, 1);
});

// ------------------------------------------------------------------ the Send gate (voice.ts)

function page(id: string, deps: Partial<DictationDeps>, recordOnly: boolean) {
  const key = `local:${id}`;
  session.value = recordOnly ? null : { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never; // first: a draft belongs to whoever is here
  updateDraft(key, { text: 'keep' });
  toasts.value = [];
  const made = rig([voiced, voiced], deps);
  (dictation as unknown as { deps: unknown }).deps = (made.dictation as unknown as { deps: unknown }).deps;
  return { key, feed: made.feed, draft: () => draftFor(key).peek(), titles: () => toasts.peek().map((toast) => toast.title) };
}

test('A: the second half is lost – the words are kept, the loss is shown, Send is held', async () => {
  let uploads = 0;
  const p = page('A', { upload: async () => (++uploads === 1 ? ref as never : full()) }, false);
  await voice.startDictation(p.key, { start: 0, end: 4, focused: true });
  p.feed(); p.feed();
  const send = await voice.settleTake(p.key);
  assert.equal(p.draft().text, 'Send it', 'the recovered words replace the selection');
  assert.equal(send, false, 'this Send waits for the person to look');
  assert.ok(p.titles().includes('Part of the recording was lost'), p.titles().join(' | '));
});

test('D: a recording that cannot be saved is no silence – it is reported and Send is held', async () => {
  const p = page('D', { upload: async () => full() }, true);
  await voice.startDictation(p.key);
  p.feed();
  const send = await voice.settleTake(p.key);
  assert.equal(send, false);
  assert.deepEqual(p.titles(), ['Part of the recording was lost'], 'not "Nothing heard"');
  assert.equal(p.draft().text, 'keep');
});

test('D: a real silence still says "Nothing heard" and lets the draft go', async () => {
  const quiet = page('Dsilent', { upload: async () => full() }, true);
  const made = rig([silent], { upload: async () => full() });
  (dictation as unknown as { deps: unknown }).deps = (made.dictation as unknown as { deps: unknown }).deps;
  await voice.startDictation(quiet.key);
  made.feed();
  assert.equal(await voice.settleTake(quiet.key), true);
  assert.deepEqual(quiet.titles(), ['Nothing heard']);
});
