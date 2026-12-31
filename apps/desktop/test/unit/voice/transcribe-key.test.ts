// 12.12.2026: a 16-minute dictation was written by this PC's small model – the plan was off and the only key that hears
// (Gemini, billed per use) was left out. Over the real catalog, accounts and router: the plan off, such a key listens
// before this PC's model; a key named for speech to text only listens and does nothing else; a refused call or paid use
// off falls to this PC's model, with the reason in the log and `fallback` in the answer – but not where nothing else is connected. Owns: these assertions only.
// Never: a real provider, key or speech model.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { account, setup } from '../models/harness.ts';
import { tempDir } from '../store/helpers.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { localSpeechModel } from '../../../src/shared/model/local-speech-models.ts';
import { listenOptions } from '../../../src/runtime/decision/listener.ts';
import type { EngineRegistry, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { functionStatus } from '../../../src/runtime/models/functions.ts';
import { modelUses } from '../../../src/runtime/models/uses.ts';
import { hearingOrder, hearingWays } from '../../../src/runtime/voice/hear-file.ts';
import type { LocalSpeech } from '../../../src/runtime/voice/local/service.ts';
import { Transcriber } from '../../../src/runtime/voice/transcribe.ts';

const TEMP = tempDir('wf-stt-key-');
after(() => TEMP.cleanup());

const FILE_ID = 'd'.repeat(64);
const GEMINI = 'models/gemini-3.8-flash';
const WORDS = 'the words of the person';

async function rig(options: { uses?: string[]; paid?: boolean; gemini?: 'hears' | 'refuses'; bare?: true } = {}) {
  const h = setup();
  if (!options.bare) h.accounts.upsert(account('codex', 'codex', { enabled: false, state: 'disabled' }), false);
  if (!options.bare) { // bare: no codex login, no key – this PC's model is the only way there is
    h.accounts.upsert(account('google', 'google'), false);
    h.engine('compatible').lists.set('google', [{ model: GEMINI, name: 'Gemini', efforts: ['none'] }]);
  }
  h.settings.update({
    routing: { allowPaidFallback: options.paid ?? true },
    ...(options.uses ? { providers: { google: { key: 'secret://k', models: [{ id: GEMINI, uses: options.uses }] } } } : {}),
  } as never);
  await h.catalog.refresh({ force: true });
  const asked: string[] = [];
  const log: Array<{ message: string; data?: unknown }> = [];
  const engines = { get: () => ({ run: async (input: { model: string }) => {
    asked.push(input.model);
    if (options.gemini === 'refuses') throw new WorkforceError('unavailable', 'no');
    return { text: WORDS, stop: 'done', usage: { inputTokens: 10, outputTokens: 5 } };
  } }) } as unknown as EngineRegistry;
  const services = {
    engines, router: h.router, accounts: h.accounts, catalog: h.catalog, settings: h.settings, clock: h.clock,
    paths: { temp: TEMP.dir, data: TEMP.dir }, host: { media: {} },
    log: { info: (message: string, data?: unknown) => log.push({ message, data }), warn: () => undefined, error: () => undefined, debug: () => undefined },
    files: { get: () => ({ id: FILE_ID, mime: 'audio/wav', name: 'take.wav', size: 100, createdAt: 1 }), read: async () => new Uint8Array(100), local: async () => '/files/take' },
    secrets: { redact: (text: string) => text }, db: { get: () => undefined, run: () => ({ changes: 0 }) },
  } as unknown as RuntimeServices;
  const local = {
    sttModel: () => localSpeechModel('canary-180m-flash-int8', 'stt'), hostDecodes: () => false,
    hear: async () => { asked.push('local'); return { text: 'small model words' }; },
  } as unknown as LocalSpeech;
  return { h, services, asked, log, transcriber: new Transcriber({ services: () => services, local }) };
}

const lines = (log: Array<{ message: string }>) => log.map((entry) => entry.message);
const skipped = (log: Array<{ message: string; data?: unknown }>) => log.find((entry) => entry.message === 'transcription ways skipped')?.data as Record<string, string>;

test('the plan off: a pay-per-use key that hears writes the dictation before this PC\'s model', async () => {
  const { transcriber, asked, log } = await rig();
  assert.deepEqual(await transcriber.transcribe({ fileId: FILE_ID }), { text: WORDS, by: 'listener' });
  assert.deepEqual(asked, [GEMINI]);
  assert.ok(lines(log).includes('transcribe via listener'));
  assert.equal(skipped(log).plan, 'disabled');
});

test('a key named for speech to text only listens, and serves nothing else', async () => {
  const { h, services, transcriber, asked } = await rig({ uses: ['stt'] });
  assert.equal(h.catalog.list().find((model) => model.model === GEMINI)?.functions, undefined, 'no specialist for an endpoint Google does not have');
  assert.equal(listenOptions(services, 'stt').mayPay, true);
  assert.equal(listenOptions(services).models.length, 0, 'not for listening as work');
  assert.equal((await modelUses(services)).find((use) => use.use === 'stt')?.modelId, `google:${GEMINI}`, 'Settings name what dictation runs on');
  assert.equal(functionStatus(services, 'image').choice, undefined);
  assert.equal((await transcriber.transcribe({ fileId: FILE_ID })).by, 'listener');
  assert.deepEqual(asked, [GEMINI]);
});

test('a key named for decisions keeps listening, as before', async () => {
  const { transcriber } = await rig({ uses: ['decision'] });
  assert.equal((await transcriber.transcribe({ fileId: FILE_ID })).by, 'listener');
});

test('a refused call falls to this PC\'s model: the log names the way, never the words, and the answer says fallback', async () => {
  const { transcriber, asked, log } = await rig({ gemini: 'refuses' });
  const heard = await transcriber.transcribe({ fileId: FILE_ID });
  assert.deepEqual([heard.by, heard.fallback, asked.at(-1)], ['local', true, 'local']);
  assert.ok(lines(log).includes('transcribe via listener failed (unavailable)'), lines(log).join(' | '));
  assert.doesNotMatch(JSON.stringify(log), /small model words|words of the person/);
});

test('where this PC\'s model is the only way there is, the answer is not marked fallback: nobody could do better', async () => {
  const { transcriber, asked, log } = await rig({ bare: true });
  assert.deepEqual(await transcriber.transcribe({ fileId: FILE_ID }), { text: 'small model words', by: 'local', small: true });
  assert.deepEqual(asked, ['local']);
  assert.equal(skipped(log).listener, 'no connected model hears audio', 'the log still names what was left out');
});

test('paid use off, and a live line: the key is not billed, the log says why', async () => {
  const off = await rig({ paid: false });
  assert.equal((await off.transcriber.transcribe({ fileId: FILE_ID })).fallback, true);
  assert.deepEqual(off.asked, ['local']);
  assert.equal(skipped(off.log).listener, 'only a pay-per-use key hears, and paid use is off');
  const live = await rig();
  const heard = await live.transcriber.transcribe({ fileId: FILE_ID, live: true });
  assert.deepEqual([heard.by, live.asked], ['local', ['local']]);
  assert.equal(skipped(live.log).listener, 'only a pay-per-use key hears, not used for a live line');
});

test('a listener that bills comes after what is free or in a plan', async () => {
  assert.deepEqual(hearingOrder('auto', false, true), ['plan', 'service', 'login', 'listener', 'linked', 'local']);
  assert.deepEqual(hearingOrder('auto', true, true), ['plan', 'login', 'listener', 'service', 'linked', 'local']);
  const { services } = await rig();
  assert.deepEqual(hearingWays(services), ['plan', 'service', 'login', 'listener', 'linked', 'local']);
});

test('a Deepgram key a person entered hears first, also with paid use off; one an agent connected waits', async () => {
  const mine = await rig({ paid: false });
  mine.h.accounts.upsert(account('dg', 'deepgram', { secretId: 'sec_dg', personKey: 'sec_dg' }), false);
  await mine.h.catalog.refresh({ force: true });
  assert.equal(functionStatus(mine.services, 'stt').choice?.provider, 'deepgram');
  assert.equal(hearingWays(mine.services)[0], 'service');
  assert.equal((await modelUses(mine.services)).find((use) => use.use === 'stt')?.modelId, 'deepgram:nova-3');
  const theirs = await rig({ paid: false });
  theirs.h.accounts.upsert(account('dg', 'deepgram', { secretId: 'sec_dg' }), false);
  await theirs.h.catalog.refresh({ force: true });
  assert.notEqual(hearingWays(theirs.services)[0], 'service');
});