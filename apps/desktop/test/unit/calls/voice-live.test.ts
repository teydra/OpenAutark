// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2/§9.3, package P4): the Live engines without a network – codex-live's
// call creation (URL, headers, body, the call id from Location), the login read and its redaction (the token never shows in
// an error or an event), the engine order with the cost lock, the sideband's event mapping (heard/said once, delegation),
// the stop's playback cut, inform/tell, and VoiceCalls taking the next engine with one caption line when one fails.
// Owns: these checks. Never: a real login, a socket or a fetch.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { PLAN_LIVE_PER_LOGIN, type LiveVoiceConfig, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { CodexLive } from '../../../src/runtime/calls/voice/voice-engines.ts';
import { fallbackLine } from '../../../src/shared/model/voice-line.ts';
import { autoEngine, engineCandidates, tryOrder, type ChoiceInput, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { chunks } from '../../../src/runtime/calls/voice/live-fields.ts';
import { CODEX_CALLS_URL, CODEX_LIVE_MODEL, createLiveCall, LIVE_CHUNK_BYTES, LiveSideband, type LiveFetch, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { BEGIN_WAIT_MS, HUSH_WAIT_MS, NEXT_ANSWER_MS, SPOKE_ON_MS, spokeOnNote, unheardNote, unsaidNote } from '../../../src/runtime/calls/voice/live-answers.ts';
import { ModelRefused } from '../../../src/runtime/calls/realtime/engine.ts';
import { modelRefused } from '../../../src/runtime/calls/realtime/newest.ts';
import { LOGIN_NEEDS_SIGN_IN, NO_LIVE_VOICE, readLoginToken, redactSecrets, type TokenFiles } from '../../../src/runtime/calls/voice/login-token.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { voiceFailed } from '../../../src/runtime/calls/voice/voice-failures.ts';
import { CALL_FROM, CUT_MAX_MS, MIC_LOUD, OUTPUT_CUT, PHONE_SOUND, PLAYBACK } from '../../../src/shared/model/call-voice-keys.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';

const TOKEN = 'fake-access-token-for-tests-0123456789';
const LOGIN_ID = 'acct-test-0000';
const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';
const ANSWER = 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n';

const config = (extra: Partial<LiveVoiceConfig> = {}): LiveVoiceConfig => ({ engine: 'codex-live', model: CODEX_LIVE_MODEL, voice: 'Cove', instructions: 'You are Ava.', context: '', history: [{ role: 'user', text: 'Hi Ava' }], tools: false, ...extra });

interface Seen { url: string; headers: Record<string, string>; body: Record<string, any> }

function fakeFetch(status: number, body: string, location = '/v1/realtime/calls/rtc_abc123'): { fetch: LiveFetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: LiveFetch = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body ?? '{}') });
    return { status, headers: { get: (name) => name.toLowerCase() === 'location' ? location : null }, text: async () => body };
  };
  return { fetch, seen };
}

function recorder() {
  const log: string[] = [];
  const events: LiveVoiceEvents = {
    heardPartial: () => undefined,
    heard: (text) => log.push(`heard:${text}`),
    said: (text) => log.push(`said:${text}`),
    speechStarted: () => log.push('speech'),
    answerStarted: () => log.push('answer'),
    answerDone: () => log.push('done'),
    delegated: (request, mode) => log.push(`delegated:${mode}:${request}`),
    toolCall: async () => '',
    usage: (usage) => log.push(`usage:${JSON.stringify(usage)}`),
    error: (message) => log.push(`error:${message}`),
    closed: (reason) => log.push(`closed:${reason ?? ''}`),
  };
  return { log, events };
}

const codexRoute = (): LiveRoute => ({ engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: { Authorization: `Bearer ${TOKEN}`, 'chatgpt-account-id': LOGIN_ID, 'OpenAI-Alpha': 'quicksilver=v2' }, secrets: [TOKEN, LOGIN_ID] });

// ------------------------------------------------------------------ codex-live creation and the login

test('codex-live creates the call with the leg\'s offer, the login headers and the session; the call id comes from Location', async () => {
  const { fetch, seen } = fakeFetch(201, JSON.stringify({ sdp: ANSWER }));
  const { connect, last } = fakeConnect();
  const engine = new CodexLive({ provider: 'codex', home: 'C:/codex-home' }, { fetch, connect }, () => ({ token: TOKEN, accountId: LOGIN_ID }));
  const { events } = recorder();
  const opened = await engine.open(config(), events, { offer: OFFER });
  assert.equal(opened.answer, ANSWER);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, CODEX_CALLS_URL);
  assert.equal(seen[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(seen[0].headers['chatgpt-account-id'], LOGIN_ID);
  assert.equal(seen[0].headers['OpenAI-Alpha'], 'quicksilver=v2');
  for (const header of ['session-id', 'thread-id', 'x-session-id']) assert.match(seen[0].headers[header], /^[0-9a-f-]{36}$/);
  assert.equal(seen[0].body.sdp, OFFER);
  assert.equal(seen[0].body.session.model, CODEX_LIVE_MODEL);
  assert.equal(seen[0].body.session.audio.output.voice, 'cove');
  assert.deepEqual(seen[0].body.session.delegation, { type: 'client' });
  assert.match(seen[0].body.session.instructions, /You are Ava\.[\s\S]*Person: Hi Ava/);
  assert.equal(last().url, 'wss://api.openai.com/v1/live/rtc_abc123', 'the sideband attaches to the created call');
  assert.equal(last().headers.Authorization, `Bearer ${TOKEN}`);
  opened.session.close();
});

test('codex-live: 401/403 asks for a fresh sign-in, 429 says the plan has no voice time, and no error carries the token', async () => {
  const { connect } = fakeConnect();
  const login = () => ({ token: TOKEN, accountId: LOGIN_ID });
  const open = (status: number, body: string) => new CodexLive({ provider: 'codex', home: 'h' }, { fetch: fakeFetch(status, body).fetch, connect }, login).open(config(), recorder().events, { offer: OFFER });
  await assert.rejects(open(401, '{}'), (error: Error) => error instanceof WorkforceError && error.message === LOGIN_NEEDS_SIGN_IN);
  await assert.rejects(open(403, '{}'), (error: Error) => error.message === LOGIN_NEEDS_SIGN_IN);
  await assert.rejects(open(429, '{}'), /no voice time left/);
  await assert.rejects(open(404, '{"detail":"Not Found"}'), (error: Error) => error.message === NO_LIVE_VOICE && modelRefused(error), 'a login without live voice is no broken line');
  await assert.rejects(open(500, JSON.stringify({ error: { message: `bad bearer Bearer ${TOKEN} for ${LOGIN_ID}` } })), (error: Error) => {
    assert.ok(!error.message.includes(TOKEN) && !error.message.includes(LOGIN_ID), 'the provider text is redacted');
    assert.match(error.message, /ChatGPT Live didn't connect/);
    return true;
  });
  await assert.rejects(new CodexLive({ provider: 'codex', home: 'h' }, { fetch: fakeFetch(201, '{}').fetch, connect }, login).open(config(), recorder().events, {}), /SDP offer/);
});

test('createLiveCall: an answer without SDP or call id is no call; a network error is redacted', async () => {
  await assert.rejects(createLiveCall(codexRoute(), OFFER, {}, fakeFetch(201, '{}').fetch), /answered without a call/);
  await assert.rejects(createLiveCall(codexRoute(), OFFER, {}, fakeFetch(201, JSON.stringify({ sdp: ANSWER }), '').fetch), /answered without a call/);
  const failing: LiveFetch = async () => { throw new Error(`connect failed with ${TOKEN}`); };
  await assert.rejects(createLiveCall(codexRoute(), OFFER, {}, failing), (error: Error) => !error.message.includes(TOKEN));
});

test('8.1.22: a voice service that gives no answer is told as the way there, never as a missing account; a stopped call is not', async () => {
  const { connect } = fakeConnect();
  const login = () => ({ token: TOKEN, accountId: LOGIN_ID });
  const lost: LiveFetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) }); };
  const engine = new CodexLive({ provider: 'codex', home: 'h' }, { fetch: lost, connect }, login);
  const error = await engine.open(config(), recorder().events, { offer: OFFER }).then(() => undefined, (caught: unknown) => caught);
  const logged: Array<Record<string, unknown>> = [];
  const s = { log: { info: (_event: string, data: Record<string, unknown>) => { logged.push(data); } }, clock: { now: () => 1 } } as unknown as RuntimeServices;
  const why = voiceFailed(s, 'call voice engine failed', { callId: '', conversationId: 'c1' }, 'codex-live', error);
  assert.equal(fallbackLine('codex-live', undefined, why), 'ChatGPT Live didn\'t connect: the call\'s PC can\'t reach ChatGPT; check its internet connection – no voice available.');
  assert.match(String(logged[0]?.cause), /fetch failed ENOTFOUND/, 'the PC log keeps the raw reason');
  const stop = new AbortController();
  const cut: LiveFetch = async () => { stop.abort(); throw new Error('aborted'); };
  await assert.rejects(new CodexLive({ provider: 'codex', home: 'h' }, { fetch: cut, connect }, login).open(config(), recorder().events, { offer: OFFER }, stop.signal), (caught: Error) => !/internet/.test(caught.message));
});

function files(content: Record<string, string>): TokenFiles {
  return { size: (file) => { if (!(file in content)) throw new Error('ENOENT'); return content[file].length; }, read: (file) => Buffer.from(content[file]) };
}

test('the login is read from the Codex home at the call; anything but a ChatGPT login asks for a sign-in, without a path', () => {
  const file = (body: unknown) => files({ [require_path('home')]: JSON.stringify(body) });
  assert.deepEqual(readLoginToken({ provider: 'codex', home: 'home' }, file({ auth_mode: 'chatgpt', tokens: { access_token: TOKEN, account_id: LOGIN_ID } })), { token: TOKEN, accountId: LOGIN_ID });
  for (const body of [{ auth_mode: 'apikey', tokens: { access_token: TOKEN, account_id: LOGIN_ID } }, { tokens: { access_token: TOKEN } }, { OPENAI_API_KEY: 'x' }]) {
    assert.throws(() => readLoginToken({ provider: 'codex', home: 'home' }, file(body)), (error: Error) => error.message === LOGIN_NEEDS_SIGN_IN);
  }
  assert.throws(() => readLoginToken({ provider: 'codex', home: 'home' }, files({})), (error: Error) => error.message === LOGIN_NEEDS_SIGN_IN && !error.message.includes('home'));
  assert.throws(() => readLoginToken({ provider: 'claude', home: 'home' } as never, files({})), /Only a ChatGPT account/);
});

function require_path(home: string): string { return `${home}${process.platform === 'win32' ? '\\' : '/'}auth.json`; }

test('redactSecrets removes the secrets, any bearer and any JWT', () => {
  const out = redactSecrets(`token ${TOKEN} acct ${LOGIN_ID} Authorization: Bearer abcdefghijklmnop123 other eyJabcdefghijk.eyJabcdefghijk.sig`, [TOKEN, LOGIN_ID]);
  assert.ok(!out.includes(TOKEN) && !out.includes(LOGIN_ID) && !out.includes('abcdefghijklmnop123') && !out.includes('eyJabcdefghijk'));
});

// ------------------------------------------------------------------ the engine order and the cost lock

const account = (id: string, extra: Partial<Account>): Account => ({ id, provider: 'codex', label: id, auth: 'cli', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0, ...extra }) as Account;
const plan = account('acc_plan', { provider: 'codex', home: 'h' });
const key = account('acc_key', { provider: 'openai', auth: 'api_key' });
const choice = (extra: Partial<ChoiceInput>): EngineCandidate[] => engineCandidates({ accounts: [plan, key], realtime: 'auto', mayBill: () => true, liveOn: () => 0, ...extra });
const ids = (candidates: EngineCandidate[]) => candidates.filter((candidate) => candidate.offer.available).map((candidate) => candidate.offer.id);

test('Auto: codex-live on a plan account first, then the paid engines while the cost lock lets them bill, none after', () => {
  assert.deepEqual(ids(choice({})), ['codex-live', 'gpt-live']);
  assert.equal(autoEngine(choice({})), 'codex-live');
  const off = choice({ accounts: [key] });
  assert.equal(off[0].offer.available, false);
  assert.equal(off[0].offer.why, 'needs a ChatGPT plan login in Settings › Models');
  const locked = choice({ mayBill: () => false });
  assert.deepEqual(ids(locked), ['codex-live'], 'the cost lock keeps gpt-live out');
  assert.equal(locked.find((candidate) => candidate.offer.id === 'gpt-live')!.offer.why, 'paid use is off');
  assert.deepEqual(ids(choice({ realtime: 'off' })), ['codex-live']);
  const busy = choice({ liveOn: () => PLAN_LIVE_PER_LOGIN });
  assert.equal(busy[0].offer.available, false, 'a third call on the login takes the next engine');
  assert.equal(busy[0].offer.why, `${PLAN_LIVE_PER_LOGIN} calls already run on this login`);
  assert.equal(autoEngine(busy), 'gpt-live');
  assert.equal(autoEngine(choice({ accounts: [{ ...plan, state: 'needs_login' }], mayBill: () => false })), undefined);
  assert.deepEqual(choice({ pick: 'gpt-live' })[0].offer.id, 'gpt-live', 'the person\'s pick goes first when it can run');
  assert.deepEqual(choice({ pick: 'gpt-live', mayBill: () => false })[0].offer.id, 'codex-live', 'a pick the lock refuses is no pick');
  assert.deepEqual(tryOrder(choice({}), ['webrtc']).map((candidate) => candidate.offer.id), ['codex-live', 'gpt-live']);
  assert.equal(fallbackLine('codex-live', 'gpt-live'), 'ChatGPT Live didn\'t connect – using GPT-Live.');
  assert.equal(fallbackLine('codex-live'), 'ChatGPT Live didn\'t connect – no voice available; try again in a moment.');
});

test('1.4.7679: a plan at its limit greys ChatGPT Live with why; a second plan that is free takes the call', () => {
  const held = (account: Account) => (account.id === 'acc_plan' ? 'limit until 10 Dec 08:38' : undefined);
  const limited = choice({ held });
  assert.equal(limited[0].offer.id, 'codex-live');
  assert.equal(limited[0].offer.available, false);
  assert.equal(limited[0].offer.why, 'limit until 10 Dec 08:38');
  assert.equal(autoEngine(limited), 'gpt-live');
  assert.equal(choice({ held, pick: 'codex-live' })[0].offer.id, 'codex-live', 'a pick that can\'t run is no pick – Auto\'s order stays');
  const second = account('acc_plan2', { provider: 'codex', home: 'h2', priority: 2 });
  const both = choice({ accounts: [plan, second, key], held });
  assert.equal(both[0].offer.available, true);
  assert.equal(both[0].account?.id, 'acc_plan2');
});

// ------------------------------------------------------------------ the sideband

function sideband(extra: { cut?: (on: boolean) => void; route?: LiveRoute } = {}, on: Partial<LiveVoiceEvents> = {}) {
  const { connect, last, sockets } = fakeConnect();
  const { log, events } = recorder();
  const timers: Array<{ ms: number; run: () => void; stopped: boolean }> = [];
  const later = (ms: number, run: () => void) => { const timer = { ms, run, stopped: false }; timers.push(timer); return { stop: () => { timer.stopped = true; } }; };
  const all: LiveVoiceEvents = { ...events, ...on };
  const session = new LiveSideband({ route: codexRoute(), callId: 'rtc_abc123', events: all, connect, instructions: 'You are Ava.', later, ...extra });
  return { session, socket: last(), sockets, log, timers, on: all };
}

test('sideband: of the person\'s own sound that comes back only its loudness is told; an empty or broken piece is silence', () => {
  const peaks: number[] = [];
  const { session, socket, log } = sideband({}, { micLevel: (peak) => peaks.push(peak) });
  socket.emit('open');
  const piece = (...samples: number[]) => { const pcm = Buffer.alloc(samples.length * 2); samples.forEach((one, at) => pcm.writeInt16LE(one, at * 2)); return pcm.toString('base64'); };
  socket.message({ type: 'session.input_audio.append', audio: piece(12, -23_568, 4_000) });
  socket.message({ type: 'session.input_audio.append', delta: piece(0, 17) });
  socket.message({ type: 'session.input_audio.append', audio: piece(-32_768) });
  for (const audio of ['', 'AA==', '%%%', 7, null, undefined]) socket.message({ type: 'session.input_audio.append', audio });
  assert.deepEqual(peaks, [23_568, 17, 32_768, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(log, []);
  session.close();
  const without = sideband(); // nobody asks for it
  without.socket.emit('open');
  without.socket.message({ type: 'session.input_audio.append', audio: piece(9_000) });
  assert.deepEqual(without.log, []);
  without.session.close();
});

test('sideband: codex events become one heard line and one said line, in order; a delegation hands the ask to the agent', () => {
  const { session, socket, log } = sideband();
  socket.emit('open');
  socket.message({ type: 'session.input_transcript.delta', delta: 'Can you ' });
  socket.message({ type: 'session.input_transcript.delta', delta: 'hear me?' });
  socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  socket.message({ type: 'session.output_transcript.delta', delta: 'Yep, loud ' });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Can you hear me?' } });
  socket.message({ type: 'session.output_transcript.delta', delta: 'and clear.' });
  socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'Yep, loud and clear.' } });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: '.' } });
  socket.message({ type: 'session.input_transcript.delta', delta: 'Check the build' });
  socket.message({ type: 'session.delegation.created', item: { id: 'del_1', target: 'client' } });
  socket.message({ type: 'error', error: { message: `denied for Bearer ${TOKEN}` } });
  assert.deepEqual(log, ['speech', 'heard:Can you hear me?', 'answer', 'said:Yep, loud and clear.', 'done', 'speech', 'heard:Check the build', 'delegated:now:Check the build', 'error:denied for Bearer [redacted]']);
  session.tell('The build is green.');
  assert.deepEqual(socket.sent.at(-1), { type: 'delegation.context.append', delegation_item_id: 'del_1', channel: 'speakable', content: [{ type: 'input_text', text: 'The build is green.' }] });
  session.close();
  assert.deepEqual(socket.sent.at(-1), { type: 'session.close' });
  assert.equal(log.at(-1), 'closed:');
});

test('sideband: a user turn the answer split into pieces is heard piece by piece, never once more whole (hand check 07.12.2026)', () => {
  const { session, socket, log } = sideband();
  socket.emit('open');
  socket.message({ type: 'session.input_transcript.delta', delta: 'Warte, wie' });
  socket.message({ type: 'session.output_transcript.delta', delta: 'Mhm.' });
  socket.message({ type: 'session.input_transcript.delta', delta: ' heißt die' });
  socket.message({ type: 'session.output_transcript.delta', delta: ' Ja?' });
  socket.message({ type: 'session.input_transcript.delta', delta: ' Datei?' });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Warte, wie heißt die Datei?' } });
  const heard = log.filter((line) => line.startsWith('heard:'));
  assert.deepEqual(heard, ['heard:Warte, wie', 'heard:heißt die', 'heard:Datei?']);
  // The next turn, said in one piece, is the provider's transcript again.
  socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'Mhm. Ja?' } });
  socket.message({ type: 'session.input_transcript.delta', delta: 'Stop' });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Stopp.' } });
  assert.equal(log.filter((line) => line.startsWith('heard:')).at(-1), 'heard:Stopp.');
  session.close();
});

test('sideband: what the voice says over a status note on its own is unasked; the greeting, an answer to the person and a post it is told to pass on are asked', () => {
  const unasked: string[] = [];
  const { connect, last } = fakeConnect();
  const { log, events } = recorder();
  const session = new LiveSideband({ route: codexRoute(), callId: 'rtc_abc123', events: { ...events, said: (text, heard) => { if (heard.unasked) unasked.push(text); } }, connect, instructions: 'You are Ava.' });
  const socket = last();
  socket.emit('open');
  const answer = (text: string) => { socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } }); socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: text } }); };
  answer('Hallo, hier ist Ava.'); // the greeting
  socket.message({ type: 'session.input_transcript.delta', delta: 'Erzähl mir vom Buch' });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Erzähl mir vom Buch' } });
  session.inform('Status of Ava: working 2s', 'status:ag_ava'); // a status note after the person's words…
  answer('Alles klar, ich schau mal.'); // …still leaves their answer an answer
  session.inform('Status of Ava: working 12s · step 3', 'status:ag_ava');
  answer('Dauert noch einen Moment.'); // nobody asked
  session.inform('Status of Ava: working 22s · step 5', 'status:ag_ava');
  answer('Kleinen Moment noch.');
  session.tell('Ava wrote: the file is 267 pages.');
  answer('Das Buch hat 267 Seiten.'); // told to pass on: asked
  session.inform('Status of Ava: not working right now.', 'status:ag_ava');
  answer('Ich bin gleich so weit.');
  assert.deepEqual(unasked, ['Dauert noch einen Moment.', 'Kleinen Moment noch.', 'Ich bin gleich so weit.']);
  assert.ok(log.includes('answer'), 'the other events still reach the sink');
  session.close();
});

test("sideband: the person's words that arrive late (after the answer began, or only as their turn.done) still make the answer asked – decided when it ends", () => {
  const unasked: string[] = [];
  const { connect, last } = fakeConnect();
  const { events } = recorder();
  const session = new LiveSideband({ route: codexRoute(), callId: 'rtc_abc123', events: { ...events, said: (text, heard) => { if (heard.unasked) unasked.push(text); } }, connect, instructions: 'You are Ava.' });
  const socket = last();
  socket.emit('open');
  const created = (role: string) => socket.message({ type: 'session.turn.created', turn: { role } });
  const done = (role: string, transcript: string) => socket.message({ type: 'session.turn.done', turn: { role, transcript } });
  created('assistant'); done('assistant', 'Hallo, hier ist Ava.'); // the greeting
  created('assistant'); // the voice answers before the person's transcript arrives…
  socket.message({ type: 'session.input_transcript.delta', delta: 'Erzähl mir vom Buch' });
  done('user', 'Erzähl mir vom Buch');
  done('assistant', 'Alles klar, ich schau mal.'); // …still their answer
  done('user', 'Wie viele Seiten hat es?'); // a transcript with no deltas at all
  created('assistant'); done('assistant', 'Es hat 267 Seiten.');
  created('user'); // their turn begins, the transcript never comes
  created('assistant'); done('assistant', 'Ich bin da.');
  created('assistant'); done('assistant', 'Dauert noch einen Moment.'); // nobody asked since
  assert.deepEqual(unasked, ['Dauert noch einen Moment.']);
  session.close();
});

test('sideband: what is sent before the socket opens waits; inform with the same key and text goes once; long context is chunked', () => {
  const { session, socket } = sideband();
  session.inform('Ava is on the build.', 'status');
  assert.equal(socket.sent.length, 0);
  socket.emit('open');
  session.inform('Ava is on the build.', 'status');
  session.inform('Ava finished.', 'status');
  assert.equal(socket.sent.length, 2);
  assert.match(socket.sent[0].content[0].text, /Update \(status, replaces the earlier one\): Ava is on the build\./);
  assert.match(socket.sent[1].content[0].text, /Ava finished\./);
  session.inform('word '.repeat(300));
  assert.ok(socket.sent.length >= 5 && socket.sent.slice(2).every((event) => Buffer.byteLength(event.content[0].text) <= LIVE_CHUNK_BYTES));
  assert.ok(chunks('ä'.repeat(400), 100).every((piece) => Buffer.byteLength(piece) <= 100));
  const said = 'My rules in this call: I keep to what this call is for. '.repeat(12).trim();
  assert.equal(chunks(said, 100).join(''), said, 'the pieces joined are the text again – no word glued to the next');
  assert.ok(chunks(said, 100).every((piece) => Buffer.byteLength(piece) <= 100));
  // ChatGPT Live refuses a change of the session's instructions: quiet mode and new standing text are said as context
  session.setQuiet(true);
  assert.equal(socket.sent.at(-1)!.type, 'session.context.append');
  assert.match(socket.sent.at(-1)!.content[0].text, /Quiet mode/);
  session.redirect('I am Ava. Ben has joined.');
  assert.match(socket.sent.at(-1)!.content[0].text, /nothing to answer or mention\. [^\n]* in place of the earlier ones:\nI am Ava\. Ben has joined\./);
  const sent = socket.sent.length;
  session.redirect('I am Ava. Ben has joined.');
  assert.equal(socket.sent.length, sent, 'the same text is not said twice');
  assert.ok(!socket.sent.some((event) => event.type === 'session.update'));
  session.close();
});

test('sideband: the public dialect skips the same standing text too', () => {
  const { session, socket } = sideband({ route: { ...codexRoute(), engine: 'gpt-live', dialect: 'public' } });
  socket.emit('open');
  const before = socket.sent.length;
  session.redirect('You are Ava.'); // what it opened with
  session.redirect('I am Ava. Ben has joined.');
  session.redirect('I am Ava. Ben has joined.');
  assert.deepEqual(socket.sent.slice(before), [{ type: 'session.instructions.append', delegation_id: null, content: 'Background for me, nothing to answer or mention. My standing instructions now, in place of the earlier ones:\nI am Ava. Ben has joined.' }]);
  session.close();
});

// 2.1.333: whoever shares only whole new turns (calls/topics/speech.ts) counts on it. A line of the public dialect is no turn's end.
test('sideband: only the voice\'s own word ends a person\'s turn, never a line that went out in the middle of it', () => {
  for (const dialect of ['public', 'codex'] as const) {
    const ends: (string | undefined)[] = [];
    const route = dialect === 'public' ? { ...codexRoute(), engine: 'gpt-live' as const, dialect } : codexRoute();
    const { session, socket, log } = sideband({ route }, { inputTurnDone: (words) => { ends.push(words); } });
    socket.emit('open');
    socket.message({ type: 'session.input_transcript.delta', delta: 'Look at the screen' });
    socket.message({ type: 'session.delegation.created', item: { id: 'item_1', content: [{ type: 'input_text', text: 'Look at the screen' }] } });
    socket.message({ type: 'session.input_transcript.delta', delta: 'and tell me the word' });
    socket.message({ type: 'session.output_transcript.delta', delta: 'One moment.' });
    assert.ok(log.some((one) => one.includes('and tell me the word')), `${dialect}: its lines went out`);
    assert.deepEqual(ends, [], dialect);
    socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Look at the screen and tell me the word' } });
    assert.deepEqual(ends, ['Look at the screen and tell me the word'], dialect);
    session.close();
  }
});

test('sideband: a lost control line is tried again, then the call ends with a reason that carries no secret', () => {
  const { sockets, log, timers } = sideband();
  for (let round = 0; round < 5; round++) { sockets.at(-1)!.close(1006); timers.at(-1)!.run(); } // the pause before each new try
  assert.equal(sockets.length, 5);
  assert.match(log.at(-1)!, /^closed:The call's control line was lost/);
  assert.ok(!log.join(' ').includes(TOKEN));
});

test('a question with a pause in it: the agent gets the whole line, not the last piece the provider hands over', () => {
  const { session, socket, log } = sideband();
  socket.emit('open');
  const hands = (text: string) => socket.message({ type: 'session.delegation.created', item: { id: 'item_1', content: [{ type: 'input_text', text }] } });
  socket.message({ type: 'session.input_transcript.delta', delta: 'Please look at the screen.' });
  hands('Please look at the screen.');
  socket.message({ type: 'session.input_transcript.delta', delta: 'What is the code word on it?' });
  hands('?');
  hands('it');
  assert.deepEqual(log.filter((one) => one.startsWith('delegated')), ['delegated:now:Please look at the screen.', 'delegated:now:What is the code word on it?', 'delegated:now:it']);
  session.close();
});

/**
 * A call in which the person's question went to the agent and the voice said "Sure."; `told`: what the voice was given to say,
 * `cuts`: when the leg fell silent or played again, `orders`: each word to it, repeats too, `kept`: the lines and how much of them was heard.
 */
function asked() {
  const cuts: boolean[] = [], orders: boolean[] = [];
  const kept: Array<[string, number | 'all']> = [];
  const s = sideband({ cut: (on) => { orders.push(on); if (cuts.at(-1) !== on) cuts.push(on); } });
  const said_ = s.on.said!; s.on.said = (text, heard) => { kept.push([text, heard.heardChars ?? 'all']); said_(text, heard); };
  s.socket.emit('open');
  const says = (delta: string) => s.socket.message({ type: 'session.output_transcript.delta', delta });
  const turn = (state: 'created' | 'done') => s.socket.message({ type: `session.turn.${state}`, turn: { role: 'assistant' } });
  s.socket.message({ type: 'session.input_transcript.delta', delta: 'What is on the screen?' });
  s.socket.message({ type: 'session.delegation.created', item: { id: 'item_1', content: [{ type: 'input_text', text: 'What is on the screen?' }] } });
  turn('created');
  says('Sure.');
  const told = () => s.socket.sent.filter((one) => one.channel === 'speakable').map((one) => String(one.content[0].text));
  const said = () => s.log.filter((one) => one.startsWith('said:'));
  return { ...s, cuts, orders, kept, says, turn, told, said };
}

test('while an agent looks, what the voice makes up is neither played nor kept; the true answer waits for the end of that sentence', () => {
  const c = asked();
  c.session.hush!();
  assert.deepEqual(c.cuts, [true]);
  c.says(' The code word is');
  c.session.tell('TRACTOR 316');
  assert.deepEqual(c.told(), [], 'the voice is in the middle of its own');
  c.says(' Company Room.');
  assert.deepEqual([c.told(), c.cuts], [[unheardNote('TRACTOR 316')], [true]], 'its sound may still be on the way');
  c.says(' It says Tractor 316.');
  c.turn('done');
  assert.deepEqual([c.said(), c.cuts], [['said:It says Tractor 316.'], [true, false]]);
});

test('a made-up answer that is a turn of its own: the true one comes in the next turn, and plays', () => {
  const c = asked();
  c.session.hush!();
  c.says(' The code word is Company Room');
  c.session.tell('TRACTOR 316');
  c.turn('done');
  assert.deepEqual([c.told(), c.said(), c.cuts], [[unheardNote('TRACTOR 316')], [], [true]]);
  c.turn('created');
  c.says('It says Tractor 316.');
  c.turn('done');
  assert.deepEqual([c.said(), c.cuts], [['said:It says Tractor 316.'], [true, false]]);
});

test('a voice that only said "Sure." gets the answer at once, and it plays in the same breath', () => {
  const c = asked();
  c.session.hush!();
  c.session.tell('TRACTOR 316');
  c.says(' It says Tractor 316.');
  c.turn('done');
  assert.deepEqual([c.told(), c.cuts, c.said()], [['TRACTOR 316'], [true, false], ['said:It says Tractor 316.']]);
});

test('the second half of a question makes the agent look again: the answer the voice is passing on is not cut; the next question is hushed again', () => {
  const c = asked();
  const asks = (text: string) => c.socket.message({ type: 'session.delegation.created', item: { id: 'item_2', content: [{ type: 'input_text', text }] } });
  c.session.hush!();
  c.session.tell('Mia ANCHOR 247, Kim PEPPER 665');
  asks('What do they say?');
  c.says(' Mia says Anchor');
  c.session.hush!();
  c.says(' 247, Kim says Pepper 665.');
  c.session.tell('ANCHOR 247 and PEPPER 665');
  c.turn('done');
  assert.deepEqual([c.cuts, c.said()], [[true, false], ['said:Mia says Anchor 247, Kim says Pepper 665.']]);
  c.turn('created');
  c.says('Anchor 247, Pepper 665.');
  c.turn('done');
  asks('And now?');
  c.turn('created');
  c.says('Sure.');
  c.session.hush!();
  assert.deepEqual(c.cuts, [true, false, true]);
});

test('an answer the person spoke over waits for the next one: the voice gets both then, and nothing before', () => {
  const c = asked();
  const hears = (delta: string) => c.socket.message({ type: 'session.input_transcript.delta', delta });
  const waits = () => c.timers.filter((one) => !one.stopped && (one.ms === SPOKE_ON_MS || one.ms === NEXT_ANSWER_MS)).map((one) => one.ms);
  c.session.hush!();
  hears(' What is');
  c.session.tell('Quarterly numbers: North 41.2');
  hears(' the code word on it?');
  assert.deepEqual(c.told(), [], 'they are still speaking');
  const sent = c.socket.sent.length;
  c.socket.message({ type: 'session.delegation.created', item: { id: 'item_2', content: [{ type: 'input_text', text: 'What is the code word on it?' }] } });
  assert.deepEqual([c.socket.sent.length, waits()], [sent, [NEXT_ANSWER_MS]], 'a voice that knew it would begin to say it');
  c.session.tell('WALNUT 670');
  assert.deepEqual([c.told(), waits()], [[spokeOnNote('Quarterly numbers: North 41.2', 'WALNUT 670')], []]);
  c.session.tell('The mail is sent.');
  assert.equal(c.told().at(-1), 'The mail is sent.', 'only once');

  const alone = asked();
  alone.session.hush!();
  alone.socket.message({ type: 'session.input_transcript.delta', delta: ' Thanks.' });
  alone.session.tell('TRACTOR 316');
  alone.socket.message({ type: 'session.delegation.created', item: { id: 'item_2', content: [{ type: 'input_text', text: 'Thanks.' }] } });
  alone.timers.findLast((one) => one.ms === NEXT_ANSWER_MS)!.run();
  assert.deepEqual(alone.told(), ['TRACTOR 316'], 'the agent has nothing to add: it is said all the same');
});

test('words the voice said into the silence that were right: it learns that nobody heard them and says the answer', () => {
  // 23.12.2026, real call: it had said both words muted, and after the agent's answer it said no more
  const c = asked();
  c.session.hush!();
  c.says(' Mia\'s says TRACTOR 944, and Kim\'s says SADDLE 100.');
  assert.deepEqual([c.told(), c.cuts.at(-1)], [[], true]);
  c.session.tell('TRACTOR 944 and SADDLE 100');
  assert.deepEqual(c.told(), [unheardNote('TRACTOR 944 and SADDLE 100')]);
  c.says(' TRACTOR 944 and SADDLE 100.');
  c.turn('done');
  assert.deepEqual([c.cuts.at(-1), c.said().at(-1)], [false, 'said:TRACTOR 944 and SADDLE 100.']);
  c.session.tell('The mail is sent.');
  assert.equal(c.told().at(-1), 'The mail is sent.', 'only the first answer after them carries it');
});

test('a voice that says nothing after the answer gets it once more when the silence ends, and only once', () => {
  const c = asked();
  c.session.hush!();
  c.says(' It says TRACTOR 316.');
  c.session.tell('TRACTOR 316');
  const wait = c.timers.at(-1)!;
  assert.equal(wait.ms, BEGIN_WAIT_MS, 'the silence ends soon after the voice has the answer');
  wait.run();
  assert.deepEqual([c.told(), c.cuts], [[unheardNote('TRACTOR 316'), unsaidNote('TRACTOR 316')], [true, false]]);
  assert.ok(c.timers.every((one) => one === wait || one.stopped || one.ms !== BEGIN_WAIT_MS), 'nothing waits any more');

  const quick = asked();
  quick.session.hush!();
  quick.session.tell('TRACTOR 316');
  quick.says(' It says Tractor 316.');
  assert.ok(quick.timers.filter((one) => one.ms === BEGIN_WAIT_MS).every((one) => one.stopped), 'it said it: no second time');
  assert.deepEqual(quick.told(), ['TRACTOR 316']);
});

test('words that do not go to the agent: the answer they spoke over is said SPOKE_ON_MS after the last of them; without a look nothing waits; a stop drops it', () => {
  const spoken = () => {
    const c = asked();
    const hears = (delta: string) => c.socket.message({ type: 'session.input_transcript.delta', delta });
    c.session.hush!();
    hears(' Ah');
    c.session.tell('TRACTOR 316');
    hears(' okay');
    return { ...c, waits: () => c.timers.filter((one) => one.ms === SPOKE_ON_MS && !one.stopped) };
  };
  const c = spoken();
  assert.equal(c.waits().length, 1, 'each word starts the wait again');
  c.waits()[0]!.run();
  assert.deepEqual(c.told(), ['TRACTOR 316']);

  const stopped = spoken();
  stopped.session.interrupt();
  assert.deepEqual([stopped.waits(), stopped.told()], [[], []]);

  const plain = asked();
  plain.socket.message({ type: 'session.input_transcript.delta', delta: ' And' });
  plain.session.tell('The mail is sent.');
  assert.deepEqual(plain.told(), ['The mail is sent.']);
});

test('a look nobody asked for mutes nothing; an answer that waits comes at the latest after HUSH_WAIT_MS; a stop drops it', () => {
  const idle = sideband({ cut: () => assert.fail('muted') });
  idle.socket.emit('open');
  idle.session.hush!();

  const late = asked();
  late.session.hush!();
  late.says(' The code word is');
  late.session.tell('TRACTOR 316');
  const wait = late.timers.at(-1)!;
  assert.equal(wait.ms, HUSH_WAIT_MS);
  wait.run();
  assert.deepEqual([late.told(), late.cuts], [[unheardNote('TRACTOR 316')], [true, false]]);

  const stopped = asked();
  stopped.session.hush!();
  stopped.says(' The code word is');
  stopped.session.tell('TRACTOR 316');
  stopped.session.interrupt();
  stopped.turn('done');
  assert.deepEqual(stopped.told(), []);
});

test('the leg hears of the silence again when an answer makes it longer: it plays by itself CUT_MAX_MS after the last word of it', () => {
  const c = asked();
  c.session.hush!();
  c.says(' The code word is');
  c.session.tell('TRACTOR 316');
  assert.deepEqual([c.orders, c.cuts], [[true, true], [true]]);
});

test('what the voice makes up while an agent looks counts as not heard: after a stop, and when the leg had no sound', () => {
  const stopped = asked();
  stopped.session.hush!();
  stopped.says(' The code word is');
  stopped.session.interrupt();
  stopped.turn('done');
  assert.deepEqual(stopped.kept, [['Sure. The code word is', 5]], 'only "Sure." was heard');

  const own = asked();
  own.turn('done');
  own.session.hush!();
  own.turn('created');
  own.says('The code word is');
  own.session.interrupt();
  own.turn('done');
  assert.deepEqual(own.kept.at(-1), ['The code word is', 0], 'an answer that began in the silence');

  const still = asked();
  still.session.feed({ type: PLAYBACK, still: true });
  still.session.hush!();
  still.says(' The code word is Company Room.');
  still.turn('done');
  still.session.feed({ type: PLAYBACK, still: false });
  assert.deepEqual([still.told(), still.kept], [[], []], 'made-up words are never said again');
});

test('after the silence the count of what was heard starts with the true answer', () => {
  const whole = asked();
  whole.session.hush!();
  whole.says(' The code word is Company Room.');
  whole.session.tell('TRACTOR 316');
  whole.says(' It says Tractor 316.');
  whole.turn('done');
  assert.deepEqual(whole.kept, [['It says Tractor 316.', 'all']]);

  const cut = asked();
  cut.session.hush!();
  cut.says(' The code word is Company Room.');
  cut.session.tell('TRACTOR 316');
  cut.says(' It says');
  cut.session.interrupt();
  cut.says(' Tractor 316.');
  cut.turn('done');
  assert.deepEqual(cut.kept, [['It says Tractor 316.', 8]], 'a stop in the true answer');
});

test('a stop cuts the voice at the leg at once; the cut ends with the next answer, the person\'s words or the timer', () => {
  const cuts: boolean[] = [];
  const { session, socket, timers } = sideband({ cut: (on) => cuts.push(on) });
  socket.emit('open');
  socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  socket.message({ type: 'session.output_transcript.delta', delta: 'A long answer' });
  session.interrupt();
  session.interrupt();
  assert.deepEqual(cuts.splice(1), [true], 'cut in the same tick; a second stop says so again, for the leg counts CUT_MAX_MS too');
  assert.equal(timers.at(-1)!.ms, CUT_MAX_MS);
  socket.message({ type: 'session.output_transcript.delta', delta: ' goes on' });
  assert.deepEqual(cuts, [true], 'the rest of the cut answer stays cut');
  socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'A long answer goes on' } });
  socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  assert.deepEqual(cuts, [true, false], 'its next answer plays');

  session.interrupt(); // nothing is being said: the next answer plays
  socket.message({ type: 'session.input_transcript.delta', delta: 'Wait' });
  assert.deepEqual(cuts, [true, false, true, false], 'the person talks: the cut ends');

  session.interrupt();
  timers.at(-1)!.run();
  assert.deepEqual(cuts, [true, false, true, false, true, false], 'at the latest after CUT_MAX_MS');
  session.close();
});

test('what the person heard of an answer: only up to a cut, nothing while the leg plays no sound – and then it is said again', () => {
  const said: Array<{ text: string; heardChars?: number }> = [];
  const { session, socket } = sideband({}, { said: (text, heard) => { said.push({ text, ...(heard.heardChars !== undefined ? { heardChars: heard.heardChars } : {}) }); } });
  socket.emit('open');
  const answer = (text: string, during?: () => void) => {
    socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
    socket.message({ type: 'session.output_transcript.delta', delta: text.slice(0, 5) });
    during?.();
    socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: text } });
  };
  answer('All of it.');
  answer('Only the start of it.', () => session.interrupt());
  answer('All again.');
  const before = socket.sent.length;
  session.feed({ type: PLAYBACK, still: true });
  answer('The meeting is at nine.');
  session.feed({ type: PLAYBACK, still: false });
  answer('It is at nine.');
  assert.deepEqual(said, [{ text: 'All of it.' }, { text: 'Only the start of it.', heardChars: 5 }, { text: 'All again.' }, { text: 'The meeting is at nine.', heardChars: 0 }, { text: 'It is at nine.' }]);
  const told = socket.sent.slice(before);
  assert.equal(told.length, 1, 'the voice learns it once the sound is back');
  assert.match(JSON.stringify(told[0]), /speakable.*The meeting is at nine\./);
  session.feed({ type: PLAYBACK, still: true });
  session.feed({ type: PLAYBACK, still: false });
  assert.equal(socket.sent.length, before + 1, 'nothing was lost: nothing to say');
  session.close();
});

function calls(allowPaid: boolean, accounts: Account[] = [plan, key]) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'auto', vocabulary: [] }, routing: { allowPaidFallback: allowPaid } }) },
    accounts: { list: () => accounts, get: (id: string) => accounts.find((one) => one.id === id), apiKey: async () => 'sk-test' },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  return { h, chat, services, log };
}

class FakeSession implements LiveVoiceSession {
  readonly transport = 'webrtc' as const;
  closed = false;
  interrupt(): void { /* */ }
  inform(): void { /* */ }
  tell(): void { /* */ }
  redirect(): void { /* */ }
  setQuiet(): void { /* */ }
  close(): void { this.closed = true; }
}
const session = () => new FakeSession();

test('VoiceCalls: codex-live\'s login needs a sign-in → gpt-live takes the call, with one caption line', async () => {
  const { h, chat, services, log } = calls(true);
  const tried: string[] = [];
  const opened = session();
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => {
    tried.push(candidate.offer.id);
    if (candidate.offer.id === 'codex-live') throw new WorkforceError('unavailable', LOGIN_NEEDS_SIGN_IN);
    return { session: opened, answer: ANSWER };
  } });
  const logged: Array<{ message: string; data?: Record<string, unknown> }> = [];
  Object.assign(h.services, { log: { debug() {}, warn() {}, error() {}, info: (message: string, data?: Record<string, unknown>) => logged.push({ message, data }) } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: fakeFetch(500, '').fetch, connect: fakeConnect().connect, engine });
  const device = { key: 'pc-1', name: 'PC' };
  const callId = log.start(chat.id, device);
  const result = await voice.connect(callId, device.key, OFFER);
  assert.deepEqual(tried, ['codex-live', 'gpt-live']);
  assert.equal(result.engine, 'gpt-live');
  // the log names the engine the call really speaks with, not only the one that failed (3.1.100, 08.12.2026)
  const voiceLines = logged.filter((line) => line.message.startsWith('call voice engine'));
  assert.deepEqual(voiceLines.map((line) => [line.message, line.data?.engine]), [['call voice engine failed', 'codex-live'], ['call voice engine opened', 'gpt-live']]);
  assert.deepEqual(voiceLines.map((line) => line.data?.callId), [callId, callId], 'one search for the call finds both lines of a fallback');
  assert.equal(voiceLines[1].data?.leg, device.key);
  assert.equal(result.sdp, ANSWER);
  const notes = h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.body === fallbackLine('codex-live', 'gpt-live'));
  assert.equal(notes.length, 1, 'one caption line, from the agent');
  assert.equal(notes[0].authorId, 'ag_ava');
  const controls: unknown[] = [];
  h.bus.on('calls.voiceControl' as never, ((payload: unknown) => controls.push(payload)) as never);
  voice.cut(callId, true);
  assert.deepEqual(controls, [{ callId, event: { type: OUTPUT_CUT, on: true } }], 'a device leg hears the cut as calls.voiceControl');
  voice.stop();
  assert.equal(opened.closed, true);
});

test('VoiceCalls: a cut and the device\'s words about its sound are in the log, and the voice hears that it stands still', async () => {
  const { h, chat, services, log } = calls(true);
  const fed: Array<Record<string, unknown>> = [];
  const opened = Object.assign(session(), { feed: (event: Record<string, unknown>) => { fed.push(event); } });
  const logged: unknown[][] = [];
  const line = (level: string) => (message: string, data?: Record<string, unknown>) => logged.push([level, message, data]);
  Object.assign(h.services, { log: { debug() {}, error() {}, warn: line('warn'), info: line('info') } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: fakeFetch(500, '').fetch, connect: fakeConnect().connect, engine: (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => ({ session: opened, answer: ANSWER }) }) });
  const device = { key: 'dev-1', name: 'Phone' };
  const callId = log.start(chat.id, device);
  await voice.connect(callId, device.key, OFFER);
  logged.length = 0;
  voice.cut(callId, true);
  const still = { type: PLAYBACK, still: true, ms: 4000, by: 'samples', words: 'never logged' };
  const phone = { type: PHONE_SOUND, why: 'focus', focus: 'lost', mode: 'normal', route: 'x'.repeat(200), call: '3/7', media: '0/15', owner: 'telecom', routes: 'earpiece speaker', echo: 'no', mends: 4, words: 'never logged' };
  voice.relayed(callId, device.key, [still, null, 'x', phone, { type: MIC_LOUD }, { type: CALL_FROM, by: 'bubble', words: 'never logged' }]);
  assert.deepEqual(logged, [
    ['info', 'call voice cut', { callId, on: true }],
    ['warn', 'call voice playback', { callId, still: true, ms: 4000, by: 'samples' }],
    ['info', 'call phone sound', { callId, why: 'focus', focus: 'lost', mode: 'normal', route: 'x'.repeat(60), call: '3/7', media: '0/15', playing: '', owner: 'telecom', routes: 'earpiece speaker', echo: 'no', view: '', mends: '4' }],
    ['info', 'call started from', { callId, by: 'bubble' }],
  ]);
  assert.deepEqual(fed, [still]);
  voice.stop();
});

test('3.1.63: a login OpenAI has no live voice for costs one failed try, not one in every call', async () => {
  for (const withKey of [true, false]) {
    const { chat, services, log } = calls(false, withKey ? [plan, key] : [plan]);
    const tried: string[] = [];
    const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => {
      tried.push(candidate.offer.id);
      if (candidate.offer.id === 'codex-live') throw new WorkforceError('unavailable', NO_LIVE_VOICE, { cause: new ModelRefused('Not Found') });
      return { session: session(), answer: ANSWER };
    } });
    const voice = new VoiceCalls({ services: () => services, log, fetch: fakeFetch(500, '').fetch, connect: fakeConnect().connect, engine });
    const device = { key: 'pc-1', name: 'PC' };
    const callId = log.start(chat.id, device);
    const connect = () => voice.connect(callId, device.key, OFFER);
    if (withKey) {
      await connect();
      assert.deepEqual(tried, ['codex-live', 'gpt-live']);
      assert.equal(voice.engines().engines.find((offer) => offer.id === 'codex-live')?.why, NO_LIVE_VOICE);
      await connect();
      assert.deepEqual(tried, ['codex-live', 'gpt-live', 'gpt-live'], 'the next one goes straight to the voice that opens');
    } else {
      await assert.rejects(connect(), (error: Error) => error.message === NO_LIVE_VOICE);
      await assert.rejects(connect(), (error: Error) => error.message === NO_LIVE_VOICE);
      assert.deepEqual(tried, ['codex-live', 'codex-live'], 'without another voice it is asked again: the plan may have changed');
    }
    voice.stop();
  }
});

test('VoiceCalls: paid use off: a failing codex-live falls to the voices of a connected key, and to none without one', async () => {
  for (const [accounts, expected] of [[[plan], ['codex-live']], [[plan, key], ['codex-live', 'gpt-live']]] as const) {
    const { chat, services, log } = calls(false, [...accounts]);
    const tried: string[] = [];
    const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => { tried.push(candidate.offer.id); throw new WorkforceError('unavailable', LOGIN_NEEDS_SIGN_IN); } });
    const voice = new VoiceCalls({ services: () => services, log, fetch: fakeFetch(500, '').fetch, connect: fakeConnect().connect, engine });
    assert.deepEqual(voice.engines().engines.filter((offer) => offer.available).map((offer) => offer.id), [...expected, ...(accounts.length > 1 ? ['gpt-realtime'] : [])]);
    const device = { key: 'pc-1', name: 'PC' };
    const callId = log.start(chat.id, device);
    await assert.rejects(voice.connect(callId, device.key, OFFER), (error: Error) => error.message === LOGIN_NEEDS_SIGN_IN);
    assert.deepEqual(tried, expected);
    voice.stop();
  }
});

