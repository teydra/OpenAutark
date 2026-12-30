// A tap on the mic where nothing turns speech into text: it asks what to use and opens no microphone; everywhere else it starts as ever.
// The real voice.ts, dictation.ts and hear-choice.ts over stand-ins for the microphone and the link (as in dictation-start.test.ts).
// Owns: these assertions. Never: a real microphone, runtime or download.

import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import * as voice from '../../../src/ui/chat/composer/voice.ts';
import { draftFor, updateDraft } from '../../../src/ui/chat/composer/draft.ts';
import { keepTakes } from '../../../src/ui/chat/composer/field-words.ts';
import { conversations } from '../../../src/ui/lib/chat-map.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loaded } from '../../../src/ui/lib/store.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { askForMoon, closeHearAsk, dictateNow, downloadChoice, dropHearAsk, hearAsk, hearPull, pullToHear, registerHearing } from '../../../src/ui/settings/hear-choice.ts';
import { localModels } from '../../../src/ui/settings/speech-models.ts';
import type { LocalSpeechModels } from '../../../src/shared/model/local-speech-models.ts';

/** The page's own way to the PC, before page() puts stand-ins in its place. */
const { transcribe } = (dictation as unknown as { deps: DictationDeps }).deps;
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

test('what was kept is old, or the PC gives no answer: it starts', async () => {
  for (const fresh of [async () => found('ready'), async () => { throw new Error('gone'); }]) {
    const key = page('fresh', found('missing'), fresh);
    await voice.startDictation(key, select);
    assert.equal(voice.dictating.peek(), key);
    assert.equal(hearAsk.peek(), null);
    await voice.cancelDictation();
  }
});

test('a second tap while it looks opens neither a microphone nor a second question', async () => {
  const gate = Promise.withResolvers<unknown>();
  const key = page('twice', found('missing'), () => gate.promise);
  const one = voice.startDictation(key, select);
  await voice.startDictation(key, select);
  gate.resolve(found('missing'));
  await one;
  assert.equal(calls.length, 1);
  assert.equal(opens, 0);
  assert.ok(hearAsk.peek());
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

test('a failed download says why and can be pressed again', async () => {
  const key = page('failed', found('missing'));
  await voice.startDictation(key, select);
  answer = async (method) => { if (method === 'voice.pullLocal') throw new Error('No room on the disk.'); return found('missing'); };
  await pullToHear('b');
  assert.deepEqual(hearPull.peek(), { busy: false, error: 'No room on the disk.' });
  assert.equal(downloadChoice(localModels.peek(), undefined, false, undefined).id, 'b');
});

test('the link is down, or the answer takes too long: it starts instead of waiting', async () => {
  const down = page('down', found('missing'));
  link('closed');
  await voice.startDictation(down, select);
  assert.equal(voice.dictating.peek(), down);
  assert.deepEqual(calls.filter(([method]) => method === 'voice.localModels'), []);
  await voice.cancelDictation();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const slow = page('slow', found('missing'), () => new Promise(() => undefined));
    const start = voice.startDictation(slow, select);
    mock.timers.tick(2_000);
    await start;
    assert.equal(voice.dictating.peek(), slow);
    assert.equal(hearAsk.peek(), null);
    await voice.cancelDictation();
  } finally { mock.timers.reset(); }
});

test('the field is gone: its question closes, and one still being looked up neither asks nor starts', async () => {
  const key = page('gone', found('missing'));
  await voice.startDictation(key, select);
  dropHearAsk('local:another');
  assert.ok(hearAsk.peek());
  dropHearAsk(key);
  assert.equal(hearAsk.peek(), null);
  for (const late of [found('missing'), found('ready')]) {
    const gate = Promise.withResolvers<unknown>();
    page('gone', found('missing'), () => gate.promise);
    const start = voice.startDictation(key, select);
    dropHearAsk(key);
    gate.resolve(late);
    await start;
    assert.equal(hearAsk.peek(), null);
    assert.equal(opens, 0);
  }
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

test('the download\'s line: the recommended model, its progress, or why there is none', () => {
  const pull = { id: 'b', state: 'downloading', done: 42, total: 100 } as const;
  assert.deepEqual(downloadChoice(found('missing'), undefined, false, undefined), { id: 'b', text: 'Free, and your voice stays on your PC. English, German, 207 MB.' });
  assert.deepEqual(downloadChoice(found('missing'), undefined, true, pull), { text: 'Downloading 42 % – you can close this, it goes on.' });
  assert.deepEqual(downloadChoice(found('missing'), 'Only the owner', false, undefined), { text: 'Only the owner' });
  assert.equal(downloadChoice(found('missing', { engine: { ready: false } }), undefined, false, undefined).id, undefined);
  assert.equal(downloadChoice(found('missing', { models: [offer('a', { fit: 'too-big' })] }), undefined, false, undefined).id, undefined);
});

test('a field whose line keeps recordings counts as one that keeps them', async () => {
  const key = page('line', found('missing'));
  keepTakes(key, {} as never);
  await voice.startDictation(key, select, { attach: false });
  assert.equal(hearAsk.peek()?.keeps, true);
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

test('Moonwalk could not hear: the same question, once, and only where nothing hears', async () => {
  page('moon', undefined, async () => found('missing'));
  session.value = { kind: 'owner', secure: true, allowedMethods: ['voice.localModels'] } as never;
  await askForMoon();
  const ask = hearAsk.peek();
  assert.deepEqual([ask?.moon, ask?.why], [true, 'Moonwalk can’t hear you yet.']);
  await askForMoon();
  assert.equal(hearAsk.peek(), ask);
  closeHearAsk();
  answer = async () => found('missing', { claude: { can: true, on: true, again: false } });
  await askForMoon();
  assert.match(hearAsk.peek()?.why ?? '', /Claude Code only hears what you dictate in the app itself/);
  closeHearAsk();
  answer = async () => found('ready');
  await askForMoon();
  assert.equal(hearAsk.peek(), null);
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('a take nothing could hear: what hears is read again, so the next tap asks', async () => {
  const key = page('unheard', found('ready'), async () => found('missing'));
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe', 'voice.localModels'] } as never;
  answer = async (method) => { if (method === 'voice.transcribe') throw new Error('Speech to text is not set up yet.'); return found('missing'); };
  await assert.rejects(transcribe({ fileId: 'f' }), /not set up yet/);
  await settled();
  await voice.startDictation(key, select);
  assert.ok(hearAsk.peek());
  assert.equal(opens, 0);
});

test('another PC comes, goes or says that nothing hears there: what hears is read again, and only then', async () => {
  const told = new Map<string, (device: unknown) => void>();
  const real = rpc.on;
  (rpc as unknown as { on: unknown }).on = (event: string, run: (device: unknown) => void) => { told.set(event, run); return () => { told.delete(event); }; };
  page('others', found('ready'));
  session.value = { kind: 'owner', secure: true, allowedMethods: ['voice.localModels'] } as never;
  loaded.value = true;
  const off = registerHearing();
  try {
    await settled();
    const reads = async (device: object) => { calls = []; told.get('device.upserted')!({ id: 'server', kind: 'pc', self: false, status: 'online', caps: {}, ...device }); await settled(); return calls.length; };
    assert.equal(await reads({}), 1, 'it came');
    assert.equal(await reads({ name: 'Server' }), 0, 'nothing about its hearing');
    assert.equal(await reads({ caps: { hears: false } }), 1);
    assert.equal(await reads({ status: 'offline', caps: { hears: false } }), 1);
    assert.equal(await reads({ id: 'phone', kind: 'phone' }), 0);
    assert.equal(await reads({ id: 'here', self: true }), 0);
  } finally { off(); loaded.value = false; (rpc as unknown as { on: unknown }).on = real; }
  assert.equal(told.has('device.upserted'), false);
});

// Last: from here on this window asks no more in a field that keeps recordings.
test('Only record: it starts and is not asked again, but a field without chips still asks', async () => {
  const key = page('record', found('missing'));
  await voice.startDictation(key, select);
  dictateNow(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(voice.dictating.peek(), key);
  await voice.cancelDictation();
  await voice.startDictation(key, select);
  assert.equal(voice.dictating.peek(), key);
  assert.equal(opens, 2);
  await voice.cancelDictation();
  await voice.startDictation(key, select, { attach: false });
  assert.equal(opens, 2);
  assert.equal(hearAsk.peek()?.keeps, false);
});
