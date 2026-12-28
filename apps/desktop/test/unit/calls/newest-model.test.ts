// A call takes the newest live model its account lists and falls back when the provider refuses it (7.1.39, Stanislaus on
// 25.12.2026: "use the newest live system"): which names are tried (realtime/newest.ts modelsToTry), what goes on to the next
// and what stops (newestThatOpens), how long a refused one is left out, and the same through GPT-Live's own creation
// (voice/voice-engines.ts engineFor) with what the call then shows and what it is said to cost (engine-choice.ts).
// Owns: these assertions only. Never: a real provider; Gemini's side with a server is in realtime-gemini.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ModelRefused } from '../../../src/runtime/calls/realtime/engine.ts';
import { modelsToTry, MUTE_OUT_MS, newestThatOpens, REFUSED_MS, RefusedModels } from '../../../src/runtime/calls/realtime/newest.ts';
import { afterMute, engineCandidates, GPT_LIVE_USD_PER_MIN, openedAs, socketCandidate, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { GPT_LIVE_MODEL, type LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { engineFor } from '../../../src/runtime/calls/voice/voice-engines.ts';
import { fakeConnect } from './fake-socket.ts';

test('which names a call tries: the newest first, the tested one last, nothing older behind it', () => {
  assert.deepEqual(modelsToTry(['gemini-3.9-live', 'gemini-4-live', 'gemini-live-1', 'gemini-live-duplex-1'], 'google-bidi', 'gemini-4-live'), ['gemini-live-1', 'gemini-4-live']);
  assert.deepEqual(modelsToTry(['gpt-realtime', 'gpt-realtime-2.1', 'gpt-realtime-2.5', 'gpt-realtime-mini', 'gpt-4o-realtime-preview'], 'openai-realtime', 'gpt-realtime-2.1'), ['gpt-realtime-2.5', 'gpt-realtime-2.1']);
  assert.deepEqual(modelsToTry([], 'openai-live', GPT_LIVE_MODEL), [GPT_LIVE_MODEL], 'an account that lists none: the tested one');
  assert.deepEqual(modelsToTry([`models/${'gemini-4-live'}`], 'google-bidi', 'gemini-4-live'), ['models/gemini-4-live'], 'the tested one as the account writes it, once');
});

test('a compatible server has no tested model: what it lists, a name we do not know behind the others, three at most', () => {
  assert.deepEqual(modelsToTry(['house-voice', 'acme-realtime-mini', 'acme-realtime'], 'openai-realtime'), ['acme-realtime', 'acme-realtime-mini', 'house-voice']);
  assert.equal(modelsToTry(['a-realtime', 'b-realtime', 'c-realtime', 'd-realtime'], 'openai-realtime').length, 3);
});

/** newestThatOpens against a provider that answers each model as `answers` says; `tried` in order. */
function provider(answers: Record<string, Error | undefined>) {
  const at = { now: 1_000_000 };
  const refused = new RefusedModels(() => at.now);
  const tried: string[] = [];
  const told: string[] = [];
  const open = (models: string[], account = 'acc') => {
    tried.length = 0;
    return newestThatOpens(models, account, refused, async (model) => { tried.push(model); const error = answers[model]; if (error) throw error; return { voice: 'on' }; }, (model) => told.push(model));
  };
  return { at, open, tried, told };
}

test('a refused model costs no call: the next one opens, and the refused one is left out for an hour on that account', async () => {
  const p = provider({ new: new ModelRefused('not for you') });
  assert.deepEqual(await p.open(['new', 'tested']), { voice: 'on', model: 'tested' });
  assert.deepEqual(p.tried, ['new', 'tested']);
  assert.deepEqual(p.told, ['new']);
  p.at.now += REFUSED_MS - 1;
  await p.open(['new', 'tested']);
  assert.deepEqual(p.tried, ['tested'], 'the next call does not begin with the same failing try');
  await p.open(['new', 'tested'], 'acc_other');
  assert.deepEqual(p.tried, ['new', 'tested'], 'another account may have it');
  p.at.now += 1;
  await p.open(['new', 'tested']);
  assert.deepEqual(p.tried, ['new', 'tested'], 'after the hour it gets its chance again');
});

test('a refused key, no connection or a hang-up stops at once and is held against no model', async () => {
  const p = provider({ new: new Error('The realtime model refused the API key.') });
  await assert.rejects(p.open(['new', 'tested']), /refused the API key/);
  assert.deepEqual(p.tried, ['new']);
  assert.deepEqual(p.told, []);
  await assert.rejects(p.open(['new', 'tested']));
  assert.deepEqual(p.tried, ['new'], 'it was not the model: it is tried first again');
});

test('the last model is always tried and its error counts; of many new ones two are tried', async () => {
  const p = provider({ a: new ModelRefused('a'), b: new ModelRefused('b'), c: new ModelRefused('c'), tested: new ModelRefused('the tested one') });
  await assert.rejects(p.open(['a', 'b', 'c', 'tested']), /^Error: the tested one$/);
  assert.deepEqual(p.tried, ['a', 'b', 'tested']);
});

test('what no model opens is held against none: credit used up, a limit or an outage keeps no good model out', async () => {
  const answers: Record<string, Error | undefined> = { a: new ModelRefused('429'), b: new ModelRefused('429'), tested: new ModelRefused('429') };
  const p = provider(answers);
  await assert.rejects(p.open(['a', 'b', 'c', 'tested']), /429/);
  await assert.rejects(p.open(['a', 'b', 'c', 'tested']), /429/);
  assert.deepEqual(p.tried, ['a', 'b', 'tested'], 'the next call begins with the newest again');
  answers.tested = undefined;
  await p.open(['a', 'b', 'c', 'tested']);
  assert.deepEqual(p.tried, ['a', 'b', 'tested']);
  await p.open(['a', 'b', 'c', 'tested']);
  assert.deepEqual(p.tried, ['c'], 'once one opened, a and b were the ones refused: they are left out');
});

test('an engine\'s own sentence with the refusal behind it goes on as well', async () => {
  const p = provider({ new: new Error('GPT-Live didn\'t connect.', { cause: new ModelRefused('403') }) });
  assert.equal((await p.open(['new', 'tested'])).model, 'tested');
});

// ------------------------------------------------------------------ GPT-Live on an OpenAI key

const KEY = { id: 'acc_key', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as Account;
const NEWER = 'gpt-live-9';
const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';
const ANSWER = 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n';
const EVENTS = new Proxy({}, { get: () => () => undefined }) as LiveVoiceEvents;

const gptLive = (listed: string[]): EngineCandidate => engineCandidates({ accounts: [KEY], realtime: 'auto', mayBill: () => true, liveOn: () => 0, listed: () => listed }).find((one) => one.offer.id === 'gpt-live')!;

test('API video pins the priced model only on explicit selection, never on a plan fallback', () => {
  const input = { accounts: [KEY], realtime: 'auto' as const, mayBill: () => true, liveOn: () => 0, listed: () => [NEWER], apiVideo: true };
  const pick = (engine: 'codex-live' | 'gpt-live', allowed = true) => engineCandidates({ ...input, pick: engine, mayBill: () => allowed }).find((one) => one.offer.id === 'gpt-live')!;
  assert.equal(pick('codex-live').model, NEWER);
  assert.ok(!pick('codex-live').apiVideo);
  assert.ok(!pick('gpt-live', false).apiVideo);
  const video = pick('gpt-live');
  assert.equal(video.apiVideo, true);
  assert.equal(video.model, GPT_LIVE_MODEL);
  assert.match(video.offer.label, /video/i);
});

function gptLiveOpens(statusOf: (model: string) => number) {
  const asked: string[] = [];
  const fetch: LiveFetch = async (_url, init) => {
    const model = String(JSON.parse(init.body ?? '{}').session.model);
    asked.push(model);
    const status = statusOf(model);
    return { status, headers: { get: () => null }, text: async () => JSON.stringify(status < 300 ? { session: { id: 'sess_1' }, transport: { sdp: ANSWER } } : { error: { message: 'no' } }) };
  };
  const warned: unknown[] = [];
  const services = { accounts: { apiKey: async () => 'sk-test' }, clock: { now: () => 1 }, log: { info() {}, warn: (_line: string, data: unknown) => warned.push(data) } } as unknown as RuntimeServices;
  const candidate = gptLive([GPT_LIVE_MODEL, NEWER, 'gpt-live-1']);
  const engine = engineFor(candidate, { services: () => services, fetch, connect: fakeConnect().connect }, { callId: 'call_1', conversationId: 'c1' });
  const open = (signal?: AbortSignal) => engine.open({ engine: 'gpt-live', model: candidate.model, instructions: 'I am Ava.', context: '', history: [], tools: false }, EVENTS, { offer: OFFER }, signal);
  return { asked, warned, open };
}

test('GPT-Live opens the newest one the key lists', async () => {
  const live = gptLiveOpens(() => 201);
  const opened = await live.open();
  opened.session.close();
  assert.equal(opened.model, NEWER);
  assert.equal(opened.answer, ANSWER);
  assert.deepEqual(live.asked, [NEWER], 'the session asks for that model');
});

test('GPT-Live: a refused newer model falls back to the tested one, also when told as a 403; the log names it', async () => {
  for (const status of [400, 403, 404, 429, 500]) {
    const live = gptLiveOpens((model) => (model === NEWER ? status : 201));
    const opened = await live.open();
    opened.session.close();
    assert.equal(opened.model, GPT_LIVE_MODEL, String(status));
    assert.deepEqual(live.asked, [NEWER, GPT_LIVE_MODEL], String(status));
    assert.deepEqual(live.warned, [{ callId: 'call_1', engine: 'gpt-live', model: NEWER }]);
  }
});

test('GPT-Live: a refused key asks once and says so', async () => {
  const live = gptLiveOpens(() => 401);
  await assert.rejects(live.open(), /The OpenAI API key was refused for GPT-Live\./);
  assert.deepEqual(live.asked, [NEWER]);
});

test('GPT-Live: a hang-up while the newer model refuses opens no second one', async () => {
  const hangUp = new AbortController();
  const live = gptLiveOpens(() => { hangUp.abort(); return 404; });
  await assert.rejects(live.open(hangUp.signal));
  assert.deepEqual(live.asked, [NEWER]);
});

test('the offer names the newest model; a price stands only beside the model it was read for', () => {
  const plain = gptLive([]);
  assert.equal(plain.model, GPT_LIVE_MODEL);
  assert.equal(plain.models, undefined);
  assert.equal(plain.offer.perMinuteUsd, GPT_LIVE_USD_PER_MIN);
  const newer = gptLive([NEWER, GPT_LIVE_MODEL]);
  assert.deepEqual(newer.models, [NEWER, GPT_LIVE_MODEL]);
  assert.equal(newer.offer.model, NEWER);
  assert.equal(newer.offer.perMinuteUsd, undefined, 'nobody read that one\'s price');
  const ran = openedAs(newer, GPT_LIVE_MODEL);
  assert.deepEqual([ran.model, ran.models, ran.offer.model, ran.offer.perMinuteUsd], [GPT_LIVE_MODEL, undefined, GPT_LIVE_MODEL, GPT_LIVE_USD_PER_MIN], 'the call shows the one that opened, and a renewal opens only that');
  assert.equal(openedAs(plain, undefined), plain, 'an engine that names no model keeps what was chosen');
  const google = socketCandidate({ account: { ...KEY, provider: 'google' }, model: 'gemini-live-1', models: ['gemini-live-1', 'gemini-4-live'] });
  assert.equal(google.offer.perMinuteUsd, undefined);
  assert.equal(openedAs(google, 'gemini-4-live').offer.perMinuteUsd, 0.02);
});

test('a newer model that opened keeps the tested one behind it: once it stays silent that one opens, and it is out for a day', () => {
  const at = { now: 1_000_000 };
  const refused = new RefusedModels(() => at.now);
  const ran = openedAs(gptLive([NEWER, GPT_LIVE_MODEL]), NEWER);
  assert.deepEqual([ran.model, ran.models, ran.last], [NEWER, undefined, GPT_LIVE_MODEL], 'a renewal without a fault opens the same one');
  const next = afterMute(ran, refused)!;
  assert.deepEqual([next.model, next.offer.model, next.offer.perMinuteUsd, next.last], [GPT_LIVE_MODEL, GPT_LIVE_MODEL, GPT_LIVE_USD_PER_MIN, undefined]);
  at.now += MUTE_OUT_MS - 1;
  assert.ok(refused.has(KEY.id, NEWER));
  at.now += 1;
  assert.ok(!refused.has(KEY.id, NEWER));

  const tested = openedAs(gptLive([NEWER, GPT_LIVE_MODEL]), GPT_LIVE_MODEL);
  assert.equal(tested.last, undefined);
  assert.equal(afterMute(tested, refused), tested, 'the tested one has nothing behind it');
  assert.ok(!refused.has(KEY.id, GPT_LIVE_MODEL), 'and is never left out');
});
