// 3.1.183: the Live sideband's redial (voice/sideband-link.ts through LiveSideband) – a dropped control line is attached
// again to the same call, paced and with a limit, before the call gives up its live voice; and a ChatGPT account that is
// turned off still gets its one line.
// Owns: these checks, on a fake socket and hand-run timers. Never: a real login, a socket or a clock.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { engineCandidates, expectedLive } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { CODEX_LIVE_MODEL, LiveSideband, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { ATTACH_MS, REDIAL_WAITS_MS, STEADY_MS, type Redialed } from '../../../src/runtime/calls/voice/sideband-link.ts';
import { fakeConnect } from './fake-socket.ts';

const TOKEN = 'fake-access-token-for-tests-0123456789';
const route: LiveRoute = { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: { Authorization: `Bearer ${TOKEN}` }, secrets: [TOKEN] };

function sideband() {
  const { connect, sockets, last } = fakeConnect();
  const log: string[] = [];
  const events: LiveVoiceEvents = {
    heardPartial: () => undefined, heard: (text) => log.push(`heard:${text}`), said: (text) => log.push(`said:${text}`),
    speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined, delegated: () => undefined,
    toolCall: async () => '', usage: () => undefined, error: (message) => log.push(`error:${message}`), closed: (reason) => log.push(`closed:${reason ?? ''}`),
  };
  const clock = { now: 1_000 };
  const timers: Array<{ ms: number; run: () => void; done: boolean }> = [];
  const later = (ms: number, run: () => void) => { const timer = { ms, run, done: false }; timers.push(timer); return { stop: () => { timer.done = true; } }; };
  const waiting = () => timers.filter((timer) => !timer.done).map((timer) => timer.ms);
  /** Runs the one pending timer of `ms` and moves the clock by it. */
  const pass = (ms: number) => {
    const timer = timers.find((one) => !one.done && one.ms === ms);
    assert.ok(timer, `a timer of ${ms} ms waits (waiting: ${waiting().join(', ')})`);
    timer.done = true; clock.now += ms; timer.run();
  };
  const backs: Redialed[] = [];
  const session = new LiveSideband({ route, callId: 'rtc_abc123', events, connect, instructions: 'You are Ava.', later, now: () => clock.now, back: (info) => backs.push(info) });
  return { session, sockets, last, log, backs, clock, waiting, pass };
}

const closes = (log: string[]) => log.filter((line) => line.startsWith('closed:'));
const sentTexts = (socket: { sent: Array<Record<string, any>> }) => socket.sent.map((event) => event.content?.[0]?.text ?? event.type);

test('sideband redial: a 1006 attaches again to the same call, what was sent meanwhile goes out, events flow, no fallback', () => {
  const { session, sockets, last, log, backs, waiting, pass } = sideband();
  const first = last();
  first.emit('open');
  first.emit('close', 1006, '');
  assert.equal(sockets.length, 1, 'not at once: a short network cut would take that try too');
  session.tell('The build is green.');
  pass(REDIAL_WAITS_MS[0]);
  const second = last();
  assert.equal(sockets.length, 2);
  assert.equal(second.url, first.url);
  assert.deepEqual(second.headers, first.headers);
  assert.deepEqual(second.sent, []);
  second.emit('open');
  assert.deepEqual(sentTexts(second), ['The build is green.']);
  second.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'It is green.' } });
  assert.deepEqual(log, ['said:It is green.']);
  assert.equal(backs.length, 1);
  assert.deepEqual({ tries: backs[0].tries, ms: backs[0].ms, why: backs[0].why }, { tries: 1, ms: REDIAL_WAITS_MS[0], why: 'sideband closed (1006)' });
  assert.deepEqual(waiting(), [STEADY_MS], 'the try\'s time limit is gone');
  session.close();
  assert.deepEqual(waiting(), []);
});

test('sideband redial: the old line\'s late events and close are ignored', () => {
  const { session, sockets, last, log, waiting, pass } = sideband();
  const first = last();
  first.emit('open');
  first.emit('close', 1006, '');
  pass(REDIAL_WAITS_MS[0]);
  last().emit('open');
  first.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'From the old line.' } });
  first.emit('close', 1006, '');
  first.emit('open');
  assert.deepEqual(log, []);
  assert.equal(sockets.length, 2);
  assert.deepEqual(waiting(), [STEADY_MS]);
  session.close();
});

test('sideband redial: when every try fails the call gives up once, with the first close code and the tries, and no secret', () => {
  const { sockets, last, log, backs, waiting, pass } = sideband();
  last().emit('open');
  last().emit('close', 1006, '');
  for (const wait of REDIAL_WAITS_MS) {
    pass(wait);
    last().emit('error', new Error(`getaddrinfo EAI_AGAIN api.openai.com Bearer ${TOKEN}`));
    last().emit('close', 1006, '');
  }
  assert.equal(sockets.length, 1 + REDIAL_WAITS_MS.length);
  assert.equal(closes(log).length, 1);
  assert.match(closes(log)[0], /^closed:The call's control line was lost: sideband closed \(1006\), 4 tries \(last: getaddrinfo EAI_AGAIN .*\)$/);
  assert.ok(!log.join(' ').includes(TOKEN));
  assert.deepEqual(waiting(), [], 'nothing dials on');
  assert.deepEqual(backs, []);
});

test('sideband redial: "not found" means the provider ended the call – no further try', () => {
  const { sockets, last, log, pass } = sideband();
  last().emit('open');
  last().emit('close', 1006, '');
  pass(REDIAL_WAITS_MS[0]);
  last().emit('error', new Error('Unexpected server response: 404'));
  last().emit('close', 1006, '');
  assert.equal(sockets.length, 2);
  assert.match(closes(log)[0], /the call is gone after 1 tries \(last: Unexpected server response: 404\)/);
});

test('sideband redial: a try that never answers is given up, and slow failures stop at the time limit', () => {
  const { sockets, last, log, clock, pass } = sideband();
  last().emit('open');
  last().emit('close', 1006, '');
  pass(REDIAL_WAITS_MS[0]);
  const hung = last();
  pass(ATTACH_MS);
  assert.equal(hung.closedWith, 1005, 'the silent try is closed');
  assert.deepEqual(closes(log), []);
  pass(REDIAL_WAITS_MS[1]);
  clock.now += 3_000; // this one takes long to fail
  last().emit('close', 1006, '');
  assert.equal(sockets.length, 3);
  assert.match(closes(log)[0], /sideband closed \(1006\), 2 tries/);
});

test('sideband redial: a line that drops again at once goes on counting; one that held starts afresh', () => {
  const { session, last, waiting, pass } = sideband();
  last().emit('open');
  last().emit('close', 1006, '');
  pass(REDIAL_WAITS_MS[0]);
  last().emit('open');
  last().emit('close', 1006, '');
  assert.deepEqual(waiting(), [REDIAL_WAITS_MS[1]]);
  pass(REDIAL_WAITS_MS[1]);
  last().emit('open');
  pass(STEADY_MS);
  last().emit('close', 1006, '');
  assert.deepEqual(waiting(), [REDIAL_WAITS_MS[0]]);
  session.close();
});

test('sideband redial: none after a proper close (1000), none after the call ended', () => {
  const proper = sideband();
  proper.last().emit('open');
  proper.last().emit('close', 1000, '');
  assert.equal(proper.sockets.length, 1);
  assert.deepEqual(proper.waiting(), []);
  assert.match(closes(proper.log)[0], /sideband closed \(1000\)/);

  const ended = sideband();
  ended.last().emit('open');
  ended.session.close();
  ended.session.close();
  assert.deepEqual(ended.last().sent.filter((event) => event.type === 'session.close'), [{ type: 'session.close' }]);
  assert.equal(ended.last().closedWith, 1000);
  assert.deepEqual(ended.waiting(), []);
  assert.deepEqual(closes(ended.log), ['closed:']);

  const hungUp = sideband(); // hung up while the line is being repaired
  hungUp.last().emit('open');
  hungUp.last().emit('close', 1006, '');
  hungUp.session.close();
  assert.deepEqual(hungUp.waiting(), []);
  assert.equal(hungUp.sockets.length, 1);
  assert.deepEqual(closes(hungUp.log), ['closed:']);
});

test('a ChatGPT account turned off or signed out is still the voice the call should run on, with its reason; never switched on is not', () => {
  const plan = (extra: Partial<Account> = {}) => ({ id: 'acc_plan', provider: 'codex', auth: 'cli', planVoice: true, enabled: true, state: 'ok', home: '/h', priority: 1, ...extra }) as Account;
  const choose = (accounts: Account[]) => {
    const candidates = engineCandidates({ accounts, realtime: 'off', mayBill: () => false, liveOn: () => 0 });
    const expected = expectedLive(candidates, 'auto');
    return expected && candidates.find((candidate) => candidate.offer.id === expected)!.offer.why;
  };
  assert.equal(choose([plan({ enabled: false })]), 'Live voice can\'t run while this ChatGPT account is switched off – switch it on under Models.');
  assert.equal(choose([plan({ state: 'needs_login' })]), 'Live voice can\'t run while this ChatGPT account is signed out – sign in again.');
  assert.equal(choose([plan({ planVoice: undefined })]), undefined);
  assert.equal(choose([]), undefined);
});
