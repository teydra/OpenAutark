// Hand check 07.12.2026 F2/F3/F5/F6: the last words before a hang-up still reach the agent (the sideband drains up to
// LAST_WORDS_MS for their transcript, the hub and VoiceCalls wait for it before the end), a normal hang-up is unchanged; the
// Audio Port says a plan login is busy instead of "turn it on"; no voice says that something is stopped, to the
// person or to an outside caller.
// Owns: these checks. Never: a real socket, a real call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { LAST_WORDS_MS, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { noPortVoice } from '../../../src/runtime/calls/audio-port/server.ts';
import { VOICE_RULES } from '../../../src/runtime/calls/live/voice-context.ts';
import { engineCandidates } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { CODEX_LIVE_MODEL, LiveSideband, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { CALLER_STOP_RULE, guardOutside, outsideInstructions } from '../../../src/runtime/calls/voice/outside-leg.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

const route = (): LiveRoute => ({ engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: { Authorization: 'Bearer test-token-000' }, secrets: ['test-token-000'] });

function sideband() {
  const { connect, last } = fakeConnect();
  const log: string[] = [];
  const events: LiveVoiceEvents = {
    heardPartial: () => undefined, heard: (text) => log.push(`heard:${text}`), said: (text) => log.push(`said:${text}`),
    speechStarted: () => undefined, answerStarted: () => log.push('answer'), answerDone: () => log.push('done'),
    delegated: (request) => log.push(`delegated:${request}`), toolCall: async () => '', usage: () => undefined,
    error: (message) => log.push(`error:${message}`), closed: () => log.push('closed'),
  };
  const timers: Array<{ ms: number; run: () => void; stopped: boolean }> = [];
  const later = (ms: number, run: () => void) => { const timer = { ms, run, stopped: false }; timers.push(timer); return { stop: () => { timer.stopped = true; } }; };
  const cuts: boolean[] = [];
  const session = new LiveSideband({ route: route(), callId: 'rtc_1', events, connect, instructions: 'You are Ava.', later, cut: (on) => cuts.push(on) });
  const socket = last();
  socket.emit('open');
  return { session, socket, log, timers, cuts };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('drain: the last words\' transcript 1.2 s after the hang-up goes out as a heard line; with no last turn to follow, the drain waits its time for more; the voice says nothing more', async () => {
  const { session, socket, log, timers, cuts } = sideband();
  let done = false;
  void session.drain(LAST_WORDS_MS).then(() => { done = true; });
  assert.deepEqual(cuts, [true], 'the voice is cut at the leg at once');
  assert.equal(timers.at(-1)!.ms, LAST_WORDS_MS);
  // 1.2 s later (the provider's transcript lag): the person's last turn arrives, and the voice begins an answer nobody hears
  socket.message({ type: 'session.input_transcript.delta', delta: 'Und deploy es dann auf den Server' });
  socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  socket.message({ type: 'session.output_transcript.delta', delta: 'Okay, ' });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Und deploy es dann auf den Server.' } });
  await tick();
  assert.equal(done, false, 'a next sentence can still come, and nothing after the drain would catch it');
  timers.at(-1)!.run();
  await tick();
  assert.equal(done, true);
  assert.deepEqual(log.filter((line) => line.startsWith('heard:')), ['heard:Und deploy es dann auf den Server']);
  assert.ok(!log.some((line) => line.startsWith('said:') || line === 'answer'), 'nothing said after the hang-up');
  assert.deepEqual(cuts, [true], 'the cut stays');
  session.close();
  assert.equal(log.at(-1), 'closed');
});

test('drain: the person\'s whole last turn (turn.done) ends the wait when the last turn follows, and a second drain is the same wait', async () => {
  const { session, socket, log, timers } = sideband();
  const first = session.drain(LAST_WORDS_MS, () => 'The call has ended.');
  assert.equal(session.drain(LAST_WORDS_MS), first, 'idempotent');
  const wait = timers.at(-1)!;
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Danke, tschüss.' } });
  await tick();
  assert.equal(wait.stopped, true, 'the wait is over');
  assert.equal(socket.sent.length, 1, 'and the voice is told');
  assert.deepEqual(log, ['heard:Danke, tschüss.']);
  session.close();
  await first;
});

test('drain: without a transcript it ends at LAST_WORDS_MS; a session already closed ends at once', async () => {
  const { session, timers, log } = sideband();
  let done = false;
  void session.drain(LAST_WORDS_MS).then(() => { done = true; });
  await tick();
  assert.equal(done, false, 'waits');
  const timer = timers.at(-1)!;
  assert.equal(timer.ms, LAST_WORDS_MS);
  timer.run();
  await tick();
  assert.equal(done, true, 'ends at 2.5 s');
  assert.ok(!log.some((line) => line.startsWith('heard:')));
  session.close();
  await session.drain(LAST_WORDS_MS); // resolves: nothing to wait for
  const other = sideband();
  other.session.close();
  await other.session.drain(LAST_WORDS_MS);
});

test('drain: a half-heard line at the timer still goes out', async () => {
  const { session, socket, timers, log } = sideband();
  const wait = session.drain(LAST_WORDS_MS);
  socket.message({ type: 'session.input_transcript.delta', delta: 'Noch eine Sa' });
  timers.at(-1)!.run();
  await wait;
  assert.deepEqual(log.filter((line) => line.startsWith('heard:')), ['heard:Noch eine Sa']);
  session.close();
});

test('drain: a later call with 0 ends the wait or the last turn now, and a half-heard line goes out', async () => {
  for (const asked of [false, true]) {
    const { session, socket, timers, log } = sideband();
    const wait = session.drain(LAST_WORDS_MS, () => 'The call has ended.');
    if (asked) {
      socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Danke.' } });
      await tick();
    }
    assert.equal(socket.sent.length, asked ? 1 : 0);
    socket.message({ type: 'session.input_transcript.delta', delta: 'Noch eine Sa' });
    assert.equal(session.drain(0), wait, 'the same promise');
    await wait;
    assert.equal(log.at(-1), 'heard:Noch eine Sa');
    assert.equal(socket.sent.length, asked ? 1 : 0, 'the voice is told nothing any more');
    assert.ok(timers.every((timer) => timer.stopped), 'no timer waits');
    session.close();
  }
});

test('close() during a drain ends the wait at once', async () => {
  const { session } = sideband();
  const wait = session.drain(LAST_WORDS_MS);
  session.close();
  await wait;
});

// ------------------------------------------------------------------ the hub: the late line reaches the agents' end

function draining() {
  const session = fakeSession() as ReturnType<typeof fakeSession> & { drain(ms: number): Promise<void> };
  const asked: number[] = [];
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  session.drain = (ms) => { asked.push(ms); return wait; };
  return { session, asked, release: () => release() };
}

test('hub: hung up right after speaking – the line 1.2 s later reaches the agents before the end; then the call ends as always', async () => {
  const s = liveSetup();
  s.startCall();
  const { session, asked, release } = draining();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  s.log.end(s.call, 'call_1');
  assert.deepEqual(asked, [LAST_WORDS_MS]);
  assert.ok(s.hub.entry('call_1'), 'the call waits for its last words');
  s.timers.advance(1_200);
  sink.heard('Und schick Ben die Datei', 'person-mic');
  release();
  await s.flush();
  assert.equal(s.hub.entry('call_1'), undefined, 'then the call ended');
  assert.match(takeRepairNotes(s.services, 'ag_ava', MAIN_THREAD).join('\n'), /Und schick Ben die Datei/, 'the last line is in the end block the agent keeps');
});

test('hub: a normal hang-up is unchanged – a voice without drain, or a call that left this PC, ends at once', async () => {
  const s = liveSetup();
  s.startCall('call_1');
  s.hub.attachVoice('call_1', fakeSession(), VOICE);
  s.log.end(s.call, 'call_1');
  assert.equal(s.hub.entry('call_1'), undefined);

  s.startCall('call_2');
  const { session, asked } = draining();
  s.hub.attachVoice('call_2', session, VOICE);
  s.log.end(s.call, 'call_2', false);
  assert.deepEqual(asked, [], 'no hand-over: nothing to wait for');
  assert.equal(s.hub.entry('call_2'), undefined);
});

// ------------------------------------------------------------------ VoiceCalls: the session closes after its last words

const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;

function voiceCalls() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'off', vocabulary: [] } }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  return { chat, services, log: new CallLog(() => services) };
}

class Session implements LiveVoiceSession {
  readonly transport = 'webrtc' as const;
  closed = false;
  interrupt(): void { /* */ }
  inform(): void { /* */ }
  tell(): void { /* */ }
  redirect(): void { /* */ }
  setQuiet(): void { /* */ }
  close(): void { this.closed = true; }
}

test('VoiceCalls: after the hang-up the voice stays until its last words went out, and they reach the listeners; without drain it closes at once', async () => {
  const { chat, services, log } = voiceCalls();
  const opened = new Session();
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const drained = Object.assign(opened, { drain: (_ms: number) => wait });
  let sink: LiveVoiceEvents | undefined;
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, events) => { sink = events; return { session: drained, answer: 'v=0 answer' }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine });
  const device = { key: 'pc-1', name: 'PC' };
  const callId = log.start(chat.id, device);
  await voice.connect(callId, device.key, 'v=0 offer');
  const heard: string[] = [];
  voice.watch(callId, { heard: (text) => heard.push(text) });
  log.end(callId, device.key);
  assert.equal(opened.closed, false, 'waits for the last words');
  sink!.heard('Und schick die Mail', 'person-mic');
  assert.deepEqual(heard, ['Und schick die Mail']);
  release();
  await tick();
  assert.equal(opened.closed, true, 'then closed');
  voice.stop();

  // a session without drain: closed with the hang-up
  const plain = new Session();
  const engine2 = (): LiveVoiceEngine => ({ id: 'codex-live', open: async () => ({ session: plain, answer: 'v=0 answer' }) });
  const voice2 = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine: engine2 });
  const callId2 = log.start(chat.id, device);
  await voice2.connect(callId2, device.key, 'v=0 offer');
  log.end(callId2, device.key);
  assert.equal(plain.closed, true);
  voice2.stop();
});

// ------------------------------------------------------------------ F3, F5, F6: what is said

test('F3: the Audio Port with a busy plan login says so, not "turn it on"', () => {
  const busy = engineCandidates({ accounts: [plan], realtime: 'off', mayBill: () => false, liveOn: () => 2 });
  assert.match(noPortVoice(busy), /No live voice is free for the Audio Port: .*2 calls already run on this login\. End one of those calls/);
});

test('#605 review: the Audio Port line says each live voice\'s own reason, true in every case', () => {
  const line = (accounts: Account[], realtime: 'auto' | 'off') => noPortVoice(engineCandidates({ accounts, realtime, mayBill: () => true, liveOn: () => 0 }));
  // no plan login and no key, paid voices on: nothing says they are off
  assert.equal(line([], 'auto'), 'The Audio Port needs a live voice: ChatGPT Live · your plan – needs a ChatGPT plan login in Settings › Models; GPT-Live · API key – needs an OpenAI API key.');
  // a plan login that is switched off: says so
  assert.match(line([{ ...plan, enabled: false } as unknown as Account], 'auto'), /: ChatGPT Live · your plan – Live voice can't run while this ChatGPT account is switched off – switch it on under Models\.; GPT-Live/);
  // paid voices off
  assert.match(line([], 'off'), /; GPT-Live · API key – paid voices are off – ask the AI to allow paid use\.$/);
});

test('F5/F6: "stop" is a sentence like any other to the voice: it never says something is stopped, to the person or to a caller', () => {
  const rule = VOICE_RULES.find((one) => one.startsWith('"Stop" (or "Stopp") is a sentence like any other'));
  assert.match(rule ?? '', /I never say that something is stopped or paused, unless the record shows it/);
  assert.ok(!VOICE_RULES.some((one) => one.includes('"Stopped."') || one.includes('"Gestoppt."')), 'no word it says for a stop');
  const s = { settings: { get: () => ({ profile: { name: 'Ben' } }) }, org: { get: () => ({ name: 'Ava', role: 'Builder' }) } } as unknown as Pick<RuntimeServices, 'settings' | 'org'>;
  const text = outsideInstructions(s, 'ag_ava');
  assert.ok(text.includes(CALLER_STOP_RULE));
  assert.match(CALLER_STOP_RULE, /never say I am stopping/);
  // the outside guard passes the drain on
  const { session } = draining();
  assert.equal(typeof guardOutside(session, text).drain, 'function');
  assert.equal(guardOutside(fakeSession(), text).drain, undefined);
});
