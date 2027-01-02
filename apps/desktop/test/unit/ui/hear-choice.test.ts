// A tap on the mic where nothing turns speech into text: it asks what to use and opens no microphone; everywhere else it starts as ever.
// The real voice.ts, dictation.ts and hear-choice.ts over stand-ins for the microphone and the link (as in dictation-start.test.ts).
// Owns: these assertions. Never: a real microphone, runtime or download.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import * as voice from '../../../src/ui/chat/composer/voice.ts';
import { draftFor, updateDraft } from '../../../src/ui/chat/composer/draft.ts';
import { conversations } from '../../../src/ui/lib/chat-map.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { closeHearAsk, dictateNow, hearAsk, hearPull, pullToHear } from '../../../src/ui/settings/hear-choice.ts';
import { localModels } from '../../../src/ui/settings/speech-models.ts';
import type { LocalSpeechModels } from '../../../src/shared/model/local-speech-models.ts';

const timer = globalThis.setTimeout;
(globalThis as { setTimeout: unknown }).setTimeout = (...args: Parameters<typeof timer>) => (timer(...args) as unknown as { unref(): unknown }).unref();
(globalThis as { AudioContext: unknown }).AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };

const offer = (id: string, more: object = {}) => ({ id, purpose: 'stt', languages: ['de'], fit: 'good', recommended: false, installed: false, downloadMb: 136, ...more });
const found = (hears: LocalSpeechModels['hears'], more: object = {}) => ({ models: [offer('a'), offer('b', { recommended: true, languages: ['en', 'de'], downloadMb: 206.6 })], engine: { ready: true }, hears, ...more }) as unknown as LocalSpeechModels;
const select = { start: 0, end: 4, focused: true };

let calls: Array<[string, unknown]> = [];
let answer: (method: string) => Promise<unknown>;
(rpc as unknown as { call: unknown }).call = (method: string, params?: unknown) => { calls.push([method, params]); return answer(method); };

const link = (now: 'open' | 'closed') => { (rpc.status as unknown as { value: string }).value = now; };

let opens = 0;
function page(id: string, cached: LocalSpeechModels | null | undefined, fresh: () => Promise<unknown> = async () => cached): string {
  const key = `local:${id}`;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never;
  updateDraft(key, { text: 'keep' });
  localModels.value = cached;
  link('open');
  answer = fresh;
  (dictation as unknown as { deps: DictationDeps }).deps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async () => { opens += 1; return { close() { return undefined; } }; },
    upload: async () => ({ id: 'a', name: 'a.wav', mime: 'audio/wav', size: 1 }) as never,
    transcribe: async () => ({ text: 'x' }),
  };
  return key;
}
beforeEach(async () => { await voice.cancelDictation(); closeHearAsk(); hearPull.value = { busy: false }; opens = 0; calls = []; });

test('nothing hears: the tap asks, records nothing and leaves the draft alone', async () => {
  const key = page('ask', found('missing'));
  await voice.startDictation(key, select);
  assert.ok(hearAsk.peek());
  assert.equal(opens, 0);
  assert.equal(voice.dictating.peek(), null);
  assert.equal(voice.dictationStarting.peek(), null);
  assert.equal(draftFor(key).peek().text, 'keep');
});

test('ready, off on purpose, an older PC and no answer yet: the microphone opens at once, without asking', async () => {
  for (const cached of [found('ready'), found('off'), found(undefined), null, undefined]) {
    const key = page('as-ever', cached);
    const start = voice.startDictation(key, select);
    assert.equal(voice.dictationStarting.peek(), key); // in the same step as the tap
    await start;
    assert.equal(voice.dictating.peek(), key);
    assert.equal(hearAsk.peek(), null);
    await voice.cancelDictation();
  }
  assert.equal(opens, 5);
  assert.deepEqual(calls.filter(([method]) => method === 'voice.localModels'), []);
});

test('after the download the held dictation starts from the question', async () => {
  const key = page('download', found('missing'));
  await voice.startDictation(key, select);
  answer = async () => found('ready');
  await pullToHear('b');
  assert.deepEqual(calls.find(([method]) => method === 'voice.pullLocal'), ['voice.pullLocal', { id: 'b' }]);
  assert.equal(localModels.peek()?.hears, 'ready');
  assert.deepEqual(hearPull.peek(), { busy: false });
  dictateNow();
  assert.equal(hearAsk.peek(), null);
  assert.equal(voice.dictationStarting.peek(), key);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opens, 1);
});

test('another person at the page: the held dictation does not start for them', async () => {
  const key = page('person', found('missing'));
  await voice.startDictation(key, select);
  session.value = { kind: 'person', person: { id: 'other' }, secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never;
  dictateNow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opens, 0);
  assert.equal(hearAsk.peek(), null);
});

test('a call begins while what hears is looked up: no microphone opens beside it', async () => {
  const gate = Promise.withResolvers<unknown>();
  const key = page('call', found('missing'), () => gate.promise);
  conversations.value = [{ id: 'c1', chatRef: '1.1.9' }] as never;
  const start = voice.startDictation(key, select);
  void voice.startVoice('c1').catch(() => undefined);
  gate.resolve(found('ready'));
  await start;
  assert.equal(voice.dictating.peek(), null);
  assert.equal(hearAsk.peek(), null);
});
