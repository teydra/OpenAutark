// Round 61 C and J: a microphone that is starting. C: Send while a start of this chat is pending does not release the old draft
// (other chats send normally). J: Cancel dictation frees a pending start at once; each start is its own, so the first one's late
// success or failure cannot clear the second one's spinner or target, and a superseded microphone is closed when it opens.
// Same stand-ins as dictation-cancel.test.ts: the real dictation.ts and voice.ts over the page's own signals.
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

const select = { start: 0, end: 4, focused: true };
const settle = () => new Promise((resolve) => setImmediate(resolve));
const gate = <T>() => Promise.withResolvers<T>();

/** A page whose microphone opens through `open(call)` (call = 1, 2, …); `closed` counts closed microphones. */
function page(id: string, open: (call: number) => Promise<{ close(): void }>) {
  const key = `local:${id}`;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never; // first: a draft belongs to whoever is here
  updateDraft(key, { text: 'keep' });
  toasts.value = [];
  let opens = 0;
  let closed = 0;
  const deps: DictationDeps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async () => { const mic = await open(++opens); return { close() { closed += 1; mic.close(); } }; },
    upload: async () => ({ id: 'a', name: 'a.wav', mime: 'audio/wav', size: 1 }) as never,
    transcribe: async () => ({ text: 'delete' }),
  };
  (dictation as unknown as { deps: DictationDeps }).deps = deps;
  return { key, opens: () => opens, closed: () => closed, text: () => draftFor(key).peek().text };
}
const mic = { close() { return undefined; } };

test('C: Send while this chat\'s microphone is opening does not release the old draft', async () => {
  const opening = gate<typeof mic>();
  const p = page('C', () => opening.promise);
  const start = voice.startDictation(p.key, select);
  let send: boolean | 'waiting' = 'waiting';
  void voice.settleTake(p.key).then((ok) => { send = ok; });
  await settle();
  assert.equal(voice.dictationStarting.peek(), p.key);
  assert.notEqual(send, true);
  assert.equal(p.text(), 'keep');
  assert.equal(await voice.settleTake('local:other'), true); // another chat sends normally
  opening.resolve(mic);
  await start;
  await voice.cancelDictation();
});

test('J: Cancel dictation frees the starting state at once and a second start opens its own microphone', async () => {
  const first = gate<typeof mic>();
  const p = page('J', (call) => (call === 1 ? first.promise : Promise.resolve(mic)));
  const one = voice.startDictation(p.key, select);
  voice.takeCancel(p.key)?.run();
  assert.equal(voice.dictationStarting.peek(), null);
  const two = voice.startDictation(p.key, select);
  await settle();
  assert.equal(p.opens(), 2);
  assert.equal(voice.dictating.peek(), p.key);
  assert.equal(voice.dictationStarting.peek(), null);
  first.resolve(mic); // the first one opens late: superseded, so it is closed and changes nothing
  await Promise.all([one, two]);
  assert.equal(p.closed(), 1);
  assert.equal(voice.dictating.peek(), p.key);
  await voice.cancelDictation();
});

test('J: the first start\'s late failure leaves the second start\'s spinner and target alone', async () => {
  const first = gate<typeof mic>();
  const second = gate<typeof mic>();
  const p = page('Jfail', (call) => (call === 1 ? first.promise : second.promise));
  const one = voice.startDictation(p.key, select);
  voice.takeCancel(p.key)?.run();
  const two = voice.startDictation(p.key, select);
  await settle();
  assert.equal(voice.dictationStarting.peek(), p.key); // the second is opening
  first.reject(new Error('Permission denied'));
  await one;
  assert.equal(voice.dictationStarting.peek(), p.key); // its late failure does not clear the second's spinner
  assert.deepEqual(toasts.peek().map((toast) => toast.title), []);
  second.resolve(mic);
  await two;
  assert.equal(voice.dictating.peek(), p.key);
  updateDraft(p.key, { text: 'keep' });
  assert.equal(await voice.settleTake(p.key), true); // the take still has its target and settles
  assert.equal(voice.dictating.peek(), null);
});

void Dictation;
