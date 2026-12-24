// Einfach-Runde 29.11.2026: the one hearing job (voice/hear-file.ts + voice/transcribe.ts hearFile). The order of the ways
// follows the person's choice (routing.stt) – "local" means this device's model and nothing else –, the extra text-model
// correction of a local dictation is gone, a text stored with the file answers the next ask (the chain runs once per
// file), a dictation's prompt asks for bracketed alternatives and a file's does not, and a failed job waits PACE.work.
// Owns: these assertions only. Never: the real addon, a model or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { localSpeechModel } from '../../../src/shared/model/local-speech-models.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Listener } from '../../../src/runtime/decision/listener.ts';
import type { LocalSpeech } from '../../../src/runtime/voice/local/service.ts';
import { HEAR_TRIES, hearAgainIn, hearingOrder, mayPass, type HearingWay } from '../../../src/runtime/voice/hear-file.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import { quietLog } from './local-fixture.ts';

const FILE_ID = 'e'.repeat(64);
const CANARY = localSpeechModel('canary-180m-flash-int8', 'stt')!;
const FILE = { purpose: 'file' as const };
const DICTATION = { purpose: 'dictation' as const };

/**
 * A transcriber whose four ways are all there and record that they were asked (in order); `answers` says which of them
 * answers (with that text) – the others fail with a WorkforceError.
 */
function rig(choice: string | undefined, answers: Partial<Record<HearingWay, string>> = {}, during?: (step: 'plan' | 'localFile' | 'read') => void) {
  const asked: HearingWay[] = [];
  const prompts: Array<{ system: string; prompt: string }> = [];
  const stored = new Map<string, string>();
  const account = { id: 'acc_1', provider: 'compatible', label: 'Groq', auth: 'api_key', baseUrl: 'https://api.groq.example/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const hearer = { id: 'acc_l', provider: 'ollama', label: 'Ollama', auth: 'none', baseUrl: 'http://127.0.0.1:11434/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const sttModel = { id: 'compatible:whisper-1', provider: 'compatible', model: 'whisper-1', name: 'whisper-1', engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: ['acc_1'], functions: ['stt'] };
  const listening = { id: 'ollama:gemini-3-flash', provider: 'ollama', model: 'gemini-3-flash', name: 'Gemini', engine: 'compatible', efforts: [], caps: { audioIn: true }, tier: 'strong', strengths: {}, available: true, accounts: ['acc_l'] };
  const settings = { profile: { language: 'de-DE' }, voice: { vocabulary: [] }, routing: { functions: {}, allowPaidFallback: true /* the fake service is a paid key: these tests consent (cost lock, accounts/paid-lock.ts) */, ...(choice ? { stt: choice } : {}) } };
  const db = {
    get: (sql: string, params: unknown[]) => (sql.includes('text_preview') && stored.has(String(params[0])) ? { text_preview: stored.get(String(params[0])) } : undefined),
    run: (sql: string, params: unknown[]) => { if (sql.startsWith('UPDATE files SET text_preview')) stored.set(String(params[1]), String(params[0])); return { changes: 1 }; },
  };
  const services = {
    paths: { data: '/data', temp: '/data' }, log: quietLog, clock: { now: () => 10 }, host: { media: {} },
    settings: { get: () => settings, update: () => settings },
    catalog: { list: () => [sttModel, listening] },
    accounts: {
      get: (id: string) => (id === 'acc_1' ? account : id === 'acc_l' ? hearer : undefined),
      candidates: (_engine?: string, model?: string) => (model === 'gemini-3-flash' ? [hearer] : [account]),
      apiKey: async () => 'sk-test', list: () => [],
    },
    files: { get: (id: string) => (id === FILE_ID ? { id, mime: 'audio/wav', name: 'take.wav', size: 100, createdAt: 1 } : undefined), read: async () => { during?.('read'); return new Uint8Array(100); }, path: (id: string) => `/files/${id}`, local: async (id: string) => { during?.('localFile'); return `/files/${id}`; } },
    secrets: { redact: (text: string) => text }, db,
  } as unknown as RuntimeServices;
  const refuse = (way: HearingWay) => new WorkforceError('unavailable', `${way} could not hear it.`);
  const fetch: FetchFn = async () => {
    asked.push('service');
    return answers.service === undefined ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ text: answers.service }));
  };
  const listener: Listener = async (input) => {
    asked.push('listener'); prompts.push({ system: input.system, prompt: input.prompt });
    if (answers.listener === undefined) throw refuse('listener');
    return { text: answers.listener, modelId: listening.id, paid: false };
  };
  const plan = async () => { asked.push('plan'); during?.('plan'); if (answers.plan === undefined) throw refuse('plan'); return { text: answers.plan }; };
  const local = {
    sttModel: () => CANARY, hostDecodes: () => false,
    hear: async () => { asked.push('local'); if (answers.local === undefined) throw refuse('local'); return { text: answers.local }; },
  } as unknown as LocalSpeech;
  const transcriber = new Transcriber({ services: () => services, fetch, listener, plan, local, systemLocale: () => 'de-AT' });
  return { transcriber, asked, prompts, stored };
}

test('5.1.32: closing the recorder during the first attempt stops the chain, including after a file read', async () => {
  for (const step of ['plan', 'localFile', 'read'] as const) {
    const stop = new AbortController();
    const t = rig(step === 'read' ? 'compatible:whisper-1' : 'auto', { listener: 'Second way.', service: 'Endpoint.' }, (at) => {
      if (step === at) stop.abort();
    });
    await assert.rejects(t.transcriber.hearFile(FILE_ID, { ...DICTATION, wordsOnly: true, signal: stop.signal }),
      (error: unknown) => stop.signal.aborted && error === stop.signal.reason, step);
    assert.deepEqual(t.asked, step === 'read' ? [] : ['plan'], step);
    assert.equal(t.stored.size, 0);
  }
  const normal = rig('auto', { listener: 'Second way.' });
  const result = await normal.transcriber.hearFile(FILE_ID, { ...DICTATION, wordsOnly: true, signal: new AbortController().signal });
  assert.equal(result.text, 'Second way.');
  assert.deepEqual(normal.asked, ['plan', 'listener']);
});

test('5.1.32: closing during the upload read sends nothing to the chosen service', async () => {
  const stop = new AbortController();
  let reads = 0;
  const t = rig('compatible:whisper-1', { service: 'Endpoint.' }, (at) => {
    // First the WAV check in recognitionFile, then the service prepares the upload.
    if (at === 'read' && ++reads === 2) stop.abort();
  });
  await assert.rejects(t.transcriber.hearFile(FILE_ID, { ...DICTATION, wordsOnly: true, signal: stop.signal }),
    (error: unknown) => stop.signal.aborted && error === stop.signal.reason);
  assert.equal(reads, 2);
  assert.deepEqual(t.asked, []);
  assert.equal(t.stored.size, 0);
});

test('the order of the ways follows the choice: the plan, a listening model, the service, another PC, the local model – "local" means local only', () => {
  assert.deepEqual(hearingOrder('auto'), ['plan', 'listener', 'service', 'login', 'linked', 'local']);
  assert.deepEqual(hearingOrder('codex'), ['plan', 'listener', 'service', 'login', 'linked', 'local'], 'the plan picked: the same chain');
  assert.deepEqual(hearingOrder('local'), ['local'], 'chosen for privacy or cost: never beside a listening model or another PC');
  assert.deepEqual(hearingOrder('compatible:whisper-1'), ['service', 'listener', 'linked', 'local'], 'a chosen service first, the plan is not asked');
  assert.deepEqual(hearingOrder('off'), []);
});

test('hearFile asks the ways in that order for each choice; with "local" chosen nothing else is asked', async () => {
  const expected: Array<[string | undefined, HearingWay[]]> = [
    [undefined, ['plan', 'listener', 'service', 'local']],
    ['auto', ['plan', 'listener', 'service', 'local']],
    ['codex', ['plan', 'listener', 'service', 'local']],
    ['compatible:whisper-1', ['service', 'listener', 'local']],
    ['local', ['local']],
  ];
  for (const [choice, order] of expected) {
    for (const purpose of ['dictation', 'file'] as const) {
      const t = rig(choice);
      await assert.rejects(t.transcriber.hearFile(FILE_ID, { purpose }), WorkforceError, `${choice} ${purpose}`);
      assert.deepEqual(t.asked, order, `${choice} ${purpose}`);
    }
  }
  const off = rig('off');
  await assert.rejects(off.transcriber.hearFile(FILE_ID, FILE), /turned off/);
  assert.deepEqual(off.asked, []);
  assert.equal(off.transcriber.state(), 'off');
});

test('the first way that answers is the text: a listening model before the service and the local model; nothing corrects it afterwards', async () => {
  const t = rig(undefined, { listener: 'Hallo Welt', service: 'nie', local: 'nie' });
  const heard = await t.transcriber.hearFile(FILE_ID, DICTATION);
  assert.deepEqual(heard, { text: 'Hallo Welt', by: 'listener', planMissed: true });
  assert.deepEqual(t.asked, ['plan', 'listener'], 'the plan was asked first and gave no text');
  const chosen = rig('local', { listener: 'nie', local: 'Von hier' });
  assert.deepEqual(await chosen.transcriber.hearFile(FILE_ID, DICTATION), { text: 'Von hier', by: 'local' });
  assert.deepEqual(chosen.asked, ['local']);
});

test('correctDictation is gone: no module, no text-model call, no `correct` dependency', async () => {
  assert.equal(existsSync(new URL('../../../src/runtime/voice/correct-dictation.ts', import.meta.url)), false);
  const source = readFileSync(new URL('../../../src/runtime/voice/transcribe.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /correctDictation|correct-dictation|dictation-correct|corrector|helperOf/);
  // A local dictation is the local model's text with its weakest words marked – the only helper that could correct it is not asked.
  const t = rig('local', { local: 'Hallo Gerd, das ist ein Test.' });
  assert.equal((await t.transcriber.hearFile(FILE_ID, DICTATION)).text, 'Hallo Gerd, das ist ein Test.');
});

test('a stored transcript is reused: the chain runs once per file, for a dictation and for an agent alike', async () => {
  const t = rig(undefined, { listener: 'Hallo Welt' });
  const first = await t.transcriber.hearFile(FILE_ID, FILE);
  assert.equal(first.text, 'Hallo Welt');
  assert.deepEqual(t.asked, ['plan', 'listener']);
  assert.equal(t.stored.get(FILE_ID), 'Hallo Welt', 'stored with the file');
  const again = await t.transcriber.hearFile(FILE_ID, FILE);
  const dictated = await t.transcriber.hearFile(FILE_ID, DICTATION);
  const door = await t.transcriber.transcribe({ fileId: FILE_ID });
  assert.deepEqual([again.text, dictated.text, door.text], ['Hallo Welt', 'Hallo Welt', 'Hallo Welt']);
  assert.deepEqual(t.asked, ['plan', 'listener'], 'nobody was asked a second time');
  // Asked at the same time, the same file is heard once.
  const busy = rig(undefined, { service: 'Einmal' });
  const [a, b, c] = await Promise.all([busy.transcriber.hearFile(FILE_ID, DICTATION), busy.transcriber.hearFile(FILE_ID, FILE), busy.transcriber.hearFile(FILE_ID, FILE)]);
  assert.deepEqual([a.text, b.text, c.text], ['Einmal', 'Einmal', 'Einmal']);
  assert.equal(busy.asked.filter((way) => way === 'service').length, 1);
});

test('the text is stored with its unsure places; a dictation shows them, an agent reads the plain text', async () => {
  const t = rig('local', { local: 'Book ⟦?Teydra|60%|Tedra 30%⟧ for Friday.' });
  const dictated = await t.transcriber.hearFile(FILE_ID, DICTATION);
  assert.deepEqual([dictated.text, dictated.marks], ['Book Teydra for Friday.', [{ start: 5, end: 11, pct: 60, alts: [{ t: 'Tedra', pct: 30 }] }]]);
  const file = await t.transcriber.hearFile(FILE_ID, FILE);
  assert.deepEqual(file, { text: 'Book Teydra for Friday.' }, 'no marks for an agent');
  assert.equal(t.asked.length, 1);
});

test('the dictation prompt asks for the likeliest word with bracketed alternatives; the file prompt does not', async () => {
  const dictation = rig('auto', { listener: 'Kasse [oder: Tasse]' });
  assert.equal((await dictation.transcriber.hearFile(FILE_ID, { ...DICTATION, language: 'de' })).text, 'Kasse [oder: Tasse]', 'the person sees the alternatives in the text');
  assert.match(dictation.prompts[0].system, /Kasse \[oder: Tasse\]/);
  assert.match(dictation.prompts[0].system, /likeliest word/);
  const live = rig('auto', { listener: 'Hallo' });
  await live.transcriber.hearFile(FILE_ID, { ...DICTATION, live: true });
  assert.doesNotMatch(live.prompts[0].system, /\[oder: /, 'a spoken conversation line is never marked');
  const meeting = rig('auto', { listener: 'Hallo' });
  await meeting.transcriber.hearFile(FILE_ID, { ...DICTATION, wordsOnly: true });
  assert.doesNotMatch(meeting.prompts[0].system, /\[oder: |⟦/, 'a meeting\'s transcript holds the words only');
  const file = rig('auto', { listener: 'Hallo' });
  await file.transcriber.hearFile(FILE_ID, FILE);
  assert.doesNotMatch(file.prompts[0].system, /\[oder: |likeliest|square brackets/);
  assert.equal(file.prompts[0].prompt, 'Transcribe this recording.');
});

test('when no way hears it the error says what is missing in plain words – and names no main device', async () => {
  const none = new Transcriber({ services: () => rigServicesWithoutWays() });
  await assert.rejects(none.hearFile(FILE_ID, FILE), (error: unknown) => {
    assert.ok(error instanceof WorkforceError);
    assert.match(error.message, /Speech to text is not set up yet: nothing here can turn speech into text/);
    assert.doesNotMatch(error.message, /\bthe PC\b|\bthis PC\b/);
    return true;
  });
  const chosen = new Transcriber({ services: () => rigServicesWithoutWays('local') });
  await assert.rejects(chosen.hearFile(FILE_ID, FILE), /chose this device's own speech model.*none is downloaded/);
});

function rigServicesWithoutWays(choice?: string): RuntimeServices {
  const settings = { profile: {}, voice: { vocabulary: [] }, routing: { functions: {}, allowPaidFallback: true /* the fake service is a paid key: these tests consent (cost lock, accounts/paid-lock.ts) */, ...(choice ? { stt: choice } : {}) } };
  return {
    log: quietLog, clock: { now: () => 10 }, settings: { get: () => settings }, catalog: { list: () => [] },
    accounts: { get: () => undefined, candidates: () => [], list: () => [] },
    files: { get: (id: string) => ({ id, mime: 'audio/wav', name: 'take.wav', size: 100, createdAt: 1 }), read: async () => new Uint8Array(100) },
    secrets: { redact: (text: string) => text }, db: { get: () => undefined, run: () => ({ changes: 0 }) },
  } as unknown as RuntimeServices;
}

test('a failed job waits PACE.work, each wait longer; only a failure that may pass is tried again', () => {
  for (let tries = 1; tries <= HEAR_TRIES; tries++) assert.equal(hearAgainIn(tries), againIn(tries, PACE.work));
  assert.deepEqual([1, 2, 3].map(hearAgainIn), [60_000, 120_000, 240_000]);
  assert.equal(mayPass(new WorkforceError('conflict', 'busy')), true);
  assert.equal(mayPass(new WorkforceError('unavailable', 'no network')), true);
  assert.equal(mayPass(new WorkforceError('bad_request', 'cannot be read')), false);
  assert.equal(mayPass(new Error('bug')), false);
});
