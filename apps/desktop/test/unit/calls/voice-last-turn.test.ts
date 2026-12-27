// 2.1.197: the voice's silent last turn (runtime/calls/voice/last-turn.ts, parting.ts). A call that no agent of ours ended is over
// for everyone at once; its live voice is told so, may still hand work over for a few seconds, and is closed for certain.
// Runs on the real sideband, hub, Bridge, VoiceCalls and dispatcher; the provider is a fake socket, the time a manual clock, and
// an agent's turn a fake one that is only counted.
// Owns: these checks. Never: a real socket, a real call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAST_TURN, LAST_WORDS_MS, OUTPUT_CUT, VOICE_ENDED, type CallLiveState, type LiveVoiceEngine, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { IDLE_MS, IDLE_NOTE } from '../../../src/runtime/calls/voice/call-limits.ts';
import { LAST_TURN_ASK, LAST_TURN_MAX_MS, LAST_TURN_MORE_MS, LAST_TURN_QUIET_MS, asksAgain, lastTurnDue, sameRequest } from '../../../src/runtime/calls/voice/last-turn.ts';
import { DRAIN_MAX_MS, LastWords, drained } from '../../../src/runtime/calls/voice/last-words.ts';
import { CODEX_LIVE_MODEL, LiveSideband } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import { fakeConnect, type FakeSocket } from './fake-socket.ts';
import { ClockTimers, liveSetup } from './live-fixture.ts';

const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
const LEG = 'pc-1';

/** A chat with Ava (in) and Ben (listening), and a live voice on a fake provider. `verdict`: what the small model says at a call's end. */
function world(verdict = '') {
  const asked: string[] = [];
  const opener = (() => ({ open: () => {}, say: async ({ input }: { input: string }) => { asked.push(input); return { text: verdict }; }, close: () => {} })) as unknown as ChatOpener;
  const s = liveSetup(opener);
  Object.assign(s.services, {
    settings: { get: () => ({ profile: { name: 'Ben Muster' }, voice: { realtime: 'off', vocabulary: [] }, calls: {} }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const open = new Map<string, string>();
  Object.assign(s.log, { running: () => [...open].map(([callId, conversationId]) => ({ callId, conversationId })), holder: () => LEG, who: (key: string) => key });
  const { connect, sockets } = fakeConnect();
  const later = (ms: number, run: () => void) => { const id = s.timers.set(run, ms); return { stop: () => s.timers.clear(id) }; };
  let calls = 0;
  let dialling = '';
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, events) => {
    const session = new LiveSideband({ route: { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: {}, secrets: [] }, callId: `rtc_${++calls}`, events, connect, instructions: 'I am Ava.', later, cut: (on) => voice.cut(dialling, on) });
    sockets.at(-1)!.emit('open');
    return { session, answer: 'v=0 answer' };
  } });
  const voice = new VoiceCalls({ services: () => s.services as unknown as RuntimeServices, log: s.log as unknown as CallLog, fetch: async () => { throw new Error('no network'); }, connect, engine, hub: () => s.hub, timers: s.timers });
  const control: Array<Record<string, unknown>> = [];
  s.services.bus.on('calls.voiceControl', ({ event }) => { control.push(event as Record<string, unknown>); });
  const states: CallLiveState[] = [];
  s.services.bus.on('calls.state', (state) => { states.push(state); });
  const pass = async (ms: number) => { s.timers.advance(ms); await s.flush(); };
  return {
    ...s, call_chat: s.call, voice, control, states, asked, sockets, pass,
    /** The person calls, and the live voice is up. */
    async call(callId = 'call_1'): Promise<FakeSocket> {
      open.set(callId, s.call);
      s.startCall(callId);
      dialling = callId;
      await voice.connect(callId, LEG, 'v=0 offer');
      return sockets.at(-1)!;
    },
    /** The call ends – nobody in it hears the voice from here on. */
    async hangUp(callId = 'call_1') { open.delete(callId); s.log.end(s.call, callId); await s.flush(); },
    avaTurns: () => s.executor.calls.filter((one) => one.request.agentId === 'ag_ava'),
    /** The asks that told the voice its call is over. */
    asks: (socket: FakeSocket) => socket.sent.filter((event) => JSON.stringify(event).includes(LAST_TURN_ASK.slice(0, 40))),
    lines: () => s.chats.messages(s.call, { limit: 50 }).filter((one) => one.kind === 'text').map((one) => one.body),
    turnEvents: () => control.filter((event) => event.type === LAST_TURN),
  };
}

/** The person's turn as Live sends it: its pieces, then the whole (a whole without new pieces is a repeat and no line). */
const says = (socket: FakeSocket, transcript: string) => {
  socket.message({ type: 'session.input_transcript.delta', delta: transcript });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript } });
};
const handsOver = (socket: FakeSocket, text: string, id = 'item_1') => socket.message({ type: 'session.delegation.created', item: { id, target: 'client', content: [{ type: 'input_text', text }] } });
const begins = (socket: FakeSocket) => socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
const over = (socket: FakeSocket, transcript = '') => socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript } });
const noteOf = (call: { request: { notes: Array<{ text: string }> } }) => call.request.notes.map((one) => one.text).join('\n');

/** What proves a voice is gone: the provider was told, its socket closed, and no timer of it waits. */
function assertClosed(w: ReturnType<typeof world>, socket: FakeSocket, callId = 'call_1') {
  assert.equal(socket.sent.filter((event) => event.type === 'session.close').length, 1, 'the provider was told to close the session, once');
  assert.notEqual(socket.closedWith, undefined, 'its control line is closed');
  assert.equal(w.voice.sessionOf(callId), undefined, 'no session is held');
  assert.equal(w.hub.entry(callId), undefined, 'the call left the hub');
}
/** What proves nobody heard or read a word of the last turn: the voice stays cut, and none of it is a line. */
function assertSilent(w: ReturnType<typeof world>, words: string) {
  const cuts = w.control.filter((event) => event.type === OUTPUT_CUT);
  assert.equal(cuts.at(-1)?.on, true, 'the voice stays cut');
  assert.ok(!w.lines().some((line) => line.includes(words)), 'none of its words is a line of the chat');
  assert.ok(!w.control.some((event) => event.type === VOICE_ENDED), 'and no end is reported to the person');
}

test('when a last turn is due', () => {
  const due = { here: true, byAgent: false, heardAgoMs: 1_000 };
  assert.equal(lastTurnDue(due), true);
  assert.equal(lastTurnDue({ ...due, byAgent: true }), false, 'an agent of ours ended the call itself');
  assert.equal(lastTurnDue({ ...due, here: false }), false, 'the call went on to another PC');
  assert.equal(lastTurnDue({ ...due, heardAgoMs: undefined }), false, 'nobody spoke in it');
  assert.equal(lastTurnDue({ ...due, heardAgoMs: IDLE_MS }), false, 'it was silent for minutes: the voice had its time');
});

test('only the same words are a repeat for sure; a line that may ask again is known by half of them', () => {
  assert.equal(sameRequest('Schick Ben die Datei.', ['Buch den Tisch', 'schick Ben die Datei']), true);
  assert.equal(sameRequest('Send the project report to Bob', ['Send the project report to Anna']), false, 'one word is another person');
  assert.equal(sameRequest('Turn the light off', ['Turn the light on']), false);
  assert.equal(sameRequest('Ben, send Anna the file', ['Anna, send Ben the file']), false, 'the order counts');
  assert.equal(sameRequest('book the table', ['Ava, book the table'], 'Ava'), true, 'its own name in front only calls it');
  assert.equal(sameRequest('book the table', ['Ben, book the table'], 'Ava'), false);
  assert.equal(sameRequest('book the table', ['Do not book the table'], 'Ava'), false);
  assert.equal(sameRequest('…', ['anything']), true, 'without words there is nothing to do');
  assert.equal(asksAgain('And the light on once more', 'Turn the light on'), true);
  assert.equal(asksAgain('Super, tschüss', 'buch den Tisch für Freitag'), false);
});

test('hung up with an open request: the call is over at once, the voice hands it over in silence, the agent starts once, the session closes', async () => {
  const w = world('Ava: yes – send Ben the file\nBen: no\nSummary: Ben gets the file.');
  const socket = await w.call();
  handsOver(socket, 'Look at the log'); // an earlier hand-over of the call: the ask belongs to none of them
  await w.flush();
  w.avaTurns()[0].finish();
  await w.flush();
  const before = w.avaTurns().length;

  await w.hangUp();
  assert.equal(w.hub.byChat(w.call_chat), undefined, 'no call runs in the chat any more');
  assert.equal(w.states.at(-1)!.state, 'ended', 'the screens hear the end now, not after the last turn');
  assert.deepEqual(w.turnEvents(), [{ type: LAST_TURN, ms: LAST_WORDS_MS + LAST_TURN_MAX_MS }], 'the leg lets the microphone and the loudspeaker go now');

  await w.pass(1_200); // the transcript of what was said just before the hang-up
  says(socket, 'Und schick Ben die Datei');
  await w.flush();
  assert.equal(w.asks(socket).length, 1, 'then the voice is told, once');
  assert.deepEqual([w.asks(socket)[0].type, w.asks(socket)[0].channel], ['session.context.append', 'speakable'], 'as a word of its own, not as the answer to the earlier hand-over');
  await w.pass(1_500);
  begins(socket);
  socket.message({ type: 'session.output_transcript.delta', delta: 'I pass that on.' });
  handsOver(socket, 'schick Ben die Datei', 'item_2');
  over(socket, 'I pass that on.');
  await w.flush();
  const turns = w.avaTurns().slice(before);
  assert.equal(turns.length, 1, 'Ava starts');
  assert.match(noteOf(turns[0]), /The call in "Release" has ended: my voice passes this on now/);
  assert.match(noteOf(turns[0]), /Und schick Ben die Datei/);
  assert.match(noteOf(turns[0]), /Nobody hears me there any more/);

  assert.ok(w.voice.sessionOf('call_1'), 'it has a moment for one more');
  await w.pass(LAST_TURN_MORE_MS);
  assertClosed(w, socket);
  assertSilent(w, 'I pass that on');
  assert.deepEqual(w.turnEvents().at(-1), { type: LAST_TURN, ms: 0 }, 'the leg closes its connection');
  turns[0].finish();
  await w.pass(60_000);
  assert.equal(w.asked.length, 1, 'the end still asks who has to act');
  assert.equal(w.avaTurns().length, before + 1, 'its "yes" for Ava starts nothing a second time');
});

test('the voice handed the last words over by itself (as the real one does): it is not asked again, the agent starts once, the session closes', async () => {
  const w = world();
  const socket = await w.call();
  await w.hangUp();
  await w.pass(800);
  socket.message({ type: 'session.input_transcript.delta', delta: 'Und schick Ben die Datei' });
  handsOver(socket, 'Und schick Ben die Datei'); // 0.8 to 2.2 s after the hang-up, 0.4 to 1.1 s before the turn's own end
  await w.flush();
  assert.ok(w.voice.sessionOf('call_1'), 'the rest of that turn may still come');
  await w.pass(700);
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Und schick Ben die Datei' } });
  await w.pass(LAST_WORDS_MS - 1_500 - 1);
  assert.ok(w.voice.sessionOf('call_1'), 'a new sentence may still come');
  await w.pass(1);
  assert.equal(w.asks(socket).length, 0, 'asked now, the real voice hands the same over again, up to three times');
  assert.equal(w.avaTurns().length, 1, 'Ava starts once');
  assertClosed(w, socket);
});

test('a sentence that comes in late, after a hand-over, is never lost: whatever the voice or the turn before does meanwhile, it is a line and the voice is asked for it', async () => {
  const first = 'Der Bericht soll bis Freitag fertig sein';
  const piece = (socket: FakeSocket, delta: string) => socket.message({ type: 'session.input_transcript.delta', delta });
  const speaks = (socket: FakeSocket, delta: string) => socket.message({ type: 'session.output_transcript.delta', delta });
  const done = (socket: FakeSocket, transcript: string) => socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript } });
  const hands = (socket: FakeSocket) => { piece(socket, first); handsOver(socket, first); };
  type Step = [at: number, step: (socket: FakeSocket) => void];
  const cases: Array<{ name: string; inCall?: (socket: FakeSocket) => void; steps: Step[]; late: number }> = [
    { name: 'the voice still confirms the hand-over at the hang-up', inCall: (socket) => { hands(socket); done(socket, first); begins(socket); speaks(socket, 'Ich gebe das'); }, steps: [[100, (socket) => speaks(socket, ' weiter')]], late: 900 },
    { name: 'the voice speaks after the hand-over', steps: [[800, hands], [1_000, (socket) => speaks(socket, 'Ich gebe')]], late: 1_100 },
    { name: 'a turn of the voice begins after the hand-over', steps: [[800, hands], [1_000, begins]], late: 1_100 },
    { name: 'the turn of the hand-over ends', steps: [[300, hands], [900, (socket) => done(socket, first)]], late: 1_100 },
    // the line to the provider may bring two events at once
    { name: 'the end of the turn and its hand-over come together', steps: [[800, (socket) => { says(socket, first); handsOver(socket, first); }]], late: 1_600 },
    { name: 'the voice\'s first word and the hand-over come together', steps: [[800, (socket) => { piece(socket, first); speaks(socket, 'Ich gebe'); handsOver(socket, first); }]], late: 1_600 },
    { name: 'the begin of the voice\'s turn and the hand-over come together', steps: [[800, (socket) => { piece(socket, first); begins(socket); handsOver(socket, first); }]], late: 1_600 },
  ];
  for (const { name, inCall, steps, late } of cases) {
    const w = world('Ava: no');
    const socket = await w.call();
    inCall?.(socket);
    await w.flush();
    await w.hangUp();
    let now = 0;
    for (const [at, step] of steps) { await w.pass(at - now); now = at; step(socket); await w.flush(); }
    assert.ok(w.voice.sessionOf('call_1'), `${name}: the wait goes on`);
    await w.pass(late - now);
    piece(socket, 'Und schick Ben die Datei');
    await w.pass(600);
    done(socket, 'Und schick Ben die Datei');
    await w.flush();
    assert.ok(w.lines().some((line) => line.includes('schick Ben die Datei')), `${name}: it is a line`);
    assert.equal(w.asks(socket).length, 1, `${name}: the voice is asked, once`);
    await w.pass(LAST_TURN_QUIET_MS);
    assertClosed(w, socket);
    assert.match(w.asked[0], /schick Ben die Datei/, `${name}: the check after the call reads it`);
  }
});

test('a second sentence that comes in after the voice handed the first over is a line of the call, and the voice is asked for it', async () => {
  const w = world('Ava: no');
  const socket = await w.call();
  await w.hangUp();
  await w.pass(700);
  socket.message({ type: 'session.input_transcript.delta', delta: 'Der Bericht soll bis Freitag fertig sein' });
  handsOver(socket, 'Der Bericht soll bis Freitag fertig sein');
  await w.pass(500);
  says(socket, 'Und schick Ben die Datei');
  await w.flush();
  assert.ok(w.lines().some((line) => line.includes('schick Ben die Datei')));
  assert.equal(w.asks(socket).length, 1, 'this one is still open');
  await w.pass(LAST_TURN_QUIET_MS);
  assertClosed(w, socket);
  assert.match(w.asked[0], /schick Ben die Datei/, 'and the check after the call reads it');
});

test('a piece heard during the last turn, without the end of its turn, is a line of the call when the voice goes', async () => {
  const w = world('Ava: no');
  const socket = await w.call();
  says(socket, 'Hallo Ava');
  await w.flush();
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  socket.message({ type: 'session.input_transcript.delta', delta: 'Und schick Ben die Datei' });
  await w.pass(LAST_TURN_QUIET_MS);
  assertClosed(w, socket);
  assert.ok(w.lines().some((line) => line.includes('schick Ben die Datei')));
  assert.match(w.asked[0], /schick Ben die Datei/, 'the check after the call reads it');
});

test('hung up with nothing open: the voice stays silent, nothing starts, nobody reads anything, the session closes after a few seconds', async () => {
  const w = world('Ava: no\nBen: no\nSummary: A greeting.');
  const socket = await w.call();
  says(socket, 'Danke, das war alles');
  begins(socket);
  over(socket, 'Gern, bis bald.');
  await w.flush();
  const lines = w.lines();
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  assert.equal(w.asks(socket).length, 1);
  await w.pass(LAST_TURN_QUIET_MS - 1);
  assert.ok(w.voice.sessionOf('call_1'));
  await w.pass(1);
  assertClosed(w, socket);
  await w.pass(60_000);
  assert.equal(w.avaTurns().length, 0);
  assert.deepEqual(w.lines(), lines, 'no line more in the chat');
});

test('a request the agent has already is not started again: handed over in the call, or woken by the words themselves', async () => {
  for (const how of ['handed over', 'named'] as const) {
    const w = world('Ava: no\nBen: no');
    const socket = await w.call();
    says(socket, 'Ava, buch den Tisch für Freitag');
    if (how === 'handed over') handsOver(socket, 'buch den Tisch für Freitag'); else await w.bridge.addressed('call_1', ['ag_ava']);
    await w.flush();
    assert.equal(w.avaTurns().length, 1);
    w.avaTurns()[0].finish(); // done before the hang-up: only the voice's memory could start it again
    says(socket, 'Super, tschüss');
    await w.flush();
    await w.hangUp();
    await w.pass(LAST_WORDS_MS);
    handsOver(socket, 'buch den Tisch für Freitag', 'item_2');
    await w.pass(LAST_TURN_MAX_MS);
    assertClosed(w, socket);
    assert.equal(w.avaTurns().length, 1, `${how}: started once`);
  }
});

test('the same words asked for again just before the hang-up are a new request', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Turn the light on');
  handsOver(socket, 'Turn the light on');
  await w.flush();
  w.avaTurns()[0].finish();
  await w.pass(1_000);
  await w.hangUp();
  says(socket, 'And turn the light on');
  await w.flush();
  handsOver(socket, 'turn the light on', 'item_2');
  await w.flush();
  assert.equal(w.avaTurns().length, 2);
  await w.pass(LAST_TURN_MAX_MS);
  assertClosed(w, socket);
});

/** Ava did `first` in the call; hung up after `last`, the voice hands `hand` over. */
async function handedAgain(first: string, last: string, hand: string, verdict: string) {
  const w = world(verdict);
  const socket = await w.call();
  says(socket, first);
  handsOver(socket, first);
  await w.flush();
  w.avaTurns()[0].finish();
  await w.pass(1_000);
  says(socket, last);
  await w.flush();
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  handsOver(socket, hand, 'item_2');
  await w.flush();
  const now = w.avaTurns().slice(1);
  now[0]?.finish();
  await w.pass(LAST_TURN_MAX_MS);
  await w.pass(60_000);
  assertClosed(w, socket);
  return { w, now, later: w.avaTurns().slice(1 + now.length) };
}

test('work that only sounds like an earlier request reaches the agent, with what it was given before', async () => {
  const bob = await handedAgain('Send the project report to Anna', 'And to Bob too', 'Send the project report to Bob', 'Ava: no');
  assert.equal(bob.now.length, 1, 'one word is another person: that is new work');
  assert.match(noteOf(bob.now[0]), /my voice's read: Send the project report to Bob/i);
  assert.match(noteOf(bob.now[0]), /given this in the call already: "Send the project report to Anna"\. If this is the same once more, I do nothing twice/);
  const other = await handedAgain('Send the project report to Anna', 'Thanks', 'Email Anna the project report please', 'Ava: no');
  assert.equal(other.now.length, 1, 'code cannot tell a repeat in other words from new work: the agent can');
  assert.match(noteOf(other.now[0]), /already: "Send the project report to Anna"/);
});

test('an exact repeat starts nothing, and the end\'s question names what was handed over already', async () => {
  const { w, now, later } = await handedAgain('Send the project report to Anna', 'Thanks', 'Send the project report to Anna', 'Ava: no');
  assert.equal(now.length + later.length, 0);
  assert.equal(w.asked.length, 1);
  assert.match(w.asked[0], /handed over already, so a "yes" only for what goes beyond them or was asked for again:\n- Ava: "Send the project report to Anna"/);
  const sure = await handedAgain('Send the project report to Anna', 'And once more tomorrow', 'Send the project report to Anna', 'Ava: yes – send the report again tomorrow');
  assert.equal(sure.now.length, 0);
  assert.equal(sure.later.length, 1, 'what the question still finds is started');
  assert.match(noteOf(sure.later[0]), /send the report again tomorrow\. I was given this in the call already: "Send the project report to Anna"/);
});

test('words that come in after the last hand-over are still asked about', async () => {
  const w = world('Ava: yes – book the table');
  const socket = await w.call();
  says(socket, 'Send Ben the file');
  await w.hangUp();
  await w.pass(500);
  handsOver(socket, 'Send Ben the file');
  await w.flush();
  assert.equal(w.avaTurns().length, 1);
  w.avaTurns()[0].finish();
  says(socket, 'And book the table for Friday');
  await w.pass(LAST_TURN_MAX_MS);
  await w.pass(60_000);
  assertClosed(w, socket);
  assert.equal(w.avaTurns().length, 2, 'Ava has the first request, not this one');
});

test('a wake that fails gave the agent nothing: the call\'s end starts it', async () => {
  const w = world('Ava: yes – send the report to Anna');
  const socket = await w.call();
  says(socket, 'Send the report to Anna');
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  const wake = w.services.wakes.wake.bind(w.services.wakes);
  let failed = 0;
  w.services.wakes.wake = ((args: Parameters<typeof wake>[0]) => { if (!failed++) throw new Error('the database is busy'); return wake(args); }) as typeof w.services.wakes.wake;
  handsOver(socket, 'Send the report to Anna');
  await w.flush();
  assert.equal(w.avaTurns().length, 0);
  await w.pass(LAST_TURN_MAX_MS);
  await w.pass(60_000);
  assertClosed(w, socket);
  assert.equal(w.avaTurns().length, 1);
  assert.doesNotMatch(noteOf(w.avaTurns()[0]), /given this in the call already/, 'it never got it');
});

test('an agent of ours ended the call: no last turn, the last words still come in', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Good, you can leave now');
  w.voice.parting.leaves('call_1');
  await w.hangUp();
  assert.deepEqual(w.turnEvents().map((one) => one.ms), [LAST_WORDS_MS], 'the device lets go of microphone and loudspeaker at once, and waits for the last words alone');
  assert.ok(w.voice.sessionOf('call_1'));
  says(socket, 'Bye');
  await w.pass(1_000);
  says(socket, 'And send Ben the file'); // no last turn follows that would catch it
  await w.pass(LAST_WORDS_MS - 1_000);
  assert.equal(w.asks(socket).length, 0);
  assertClosed(w, socket);
  assert.ok(w.lines().some((line) => line.includes('Bye')), 'as the end of what they said');
  assert.ok(w.lines().some((line) => line.includes('send Ben the file')), 'and what they said after it');
});

test('the connection to the model is gone: no last turn, and the agent keeps the call\'s lines', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Und schick Ben die Datei');
  await w.flush();
  await w.hangUp();
  socket.message({ type: 'session.closed', reason: 'gone' }); // e.g. the phone lost its network, so the provider ended the call
  await w.flush();
  assert.equal(w.asks(socket).length, 0);
  assertClosed(w, socket);
  assertSilent(w, 'gone');
  assert.match(takeRepairNotes(w.services, 'ag_ava', MAIN_THREAD).join('\n'), /Und schick Ben die Datei/);
});

test('the connection breaks in the middle of the last turn: it ends there, without a line for the person', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Und schick Ben die Datei');
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  const lines = w.lines();
  socket.message({ type: 'session.closed', reason: 'gone' });
  await w.flush();
  assertClosed(w, socket);
  assertSilent(w, 'gone');
  assert.deepEqual(w.lines(), lines);
  assert.deepEqual(w.turnEvents().at(-1), { type: LAST_TURN, ms: 0 });
});

test('a voice that never stops is closed at the hard limit', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Und schick Ben die Datei');
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  for (let at = 0; at < LAST_TURN_MAX_MS - 500; at += 500) {
    begins(socket);
    socket.message({ type: 'session.output_transcript.delta', delta: 'and on ' });
    await w.pass(500);
  }
  assert.ok(w.voice.sessionOf('call_1'), 'it speaks on');
  await w.pass(500);
  assertClosed(w, socket);
  assertSilent(w, 'and on');
});

test('a hand-over that takes long to arrive never holds the session, and still arrives once', async () => {
  const w = world('Ava: yes – send Ben the file');
  const socket = await w.call();
  const work = await w.turn(w.work); // Ava is in the middle of other work, and her engine takes the note only much later
  const steered: string[] = [];
  let take = () => {};
  const slow = new Promise<void>((resolve) => { take = resolve; });
  work.request.control.engine = { id: 'claude', steer: async (_run: string, text: string) => { await slow; steered.push(text); return true; } } as unknown as typeof work.request.control.engine;
  says(socket, 'Und schick Ben die Datei');
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  handsOver(socket, 'schick Ben die Datei');
  await w.pass(LAST_TURN_MORE_MS);
  assert.equal(w.voice.sessionOf('call_1'), undefined, 'the session is closed');
  assert.notEqual(socket.closedWith, undefined);
  assert.ok(w.hub.entry('call_1'), 'the call waits for the delivery on its way');
  take();
  await w.flush();
  await w.flush();
  assertClosed(w, socket);
  assert.equal(steered.filter((text) => text.includes("My voice's read: Und schick Ben die Datei")).length, 1);
  await w.pass(60_000);
  assert.equal(w.avaTurns().length, 1, 'into the turn that runs, no second one');
});

test('a new call ends a last turn that still runs; what was said there reaches the agent all the same', async () => {
  const w = world('Ava: no\nBen: no');
  const first = await w.call();
  says(first, 'Und schick Ben die Datei');
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  assert.equal(w.asks(first).length, 1);
  assert.equal(w.voice.candidates().find((one) => one.offer.id === 'codex-live')?.offer.available, true);
  const second = await w.call('call_2');
  await w.flush();
  assertClosed(w, first);
  assert.deepEqual(w.turnEvents().at(-1), { type: LAST_TURN, ms: 0 });
  assert.equal(second.closedWith, undefined, 'the new call\'s voice is untouched');
  assert.equal(w.hub.byChat(w.call_chat)?.callId, 'call_2');
  handsOver(first, 'schick Ben die Datei');
  await w.flush();
  assert.equal(w.avaTurns().length, 0, 'the closed session starts nothing any more');
  assert.match(takeRepairNotes(w.services, 'ag_ava', MAIN_THREAD).join('\n'), /Und schick Ben die Datei/);
  w.voice.stop();
});

test('a new call right after the hang-up: the last words still come in, whole or in part, and then there is no last turn', async () => {
  for (const whole of [true, false]) {
    const w = world('Ava: no\nBen: no');
    const first = await w.call();
    first.message({ type: 'session.input_transcript.delta', delta: 'Send Anna a message' });
    await w.hangUp();
    const second = await w.call('call_2');
    if (whole) {
      first.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Send Anna a message' } });
      await w.pass(1_000);
      says(first, 'And book the table');
    }
    await w.pass(LAST_WORDS_MS);
    assertClosed(w, first);
    assert.equal(w.asks(first).length, 0);
    assert.ok(w.lines().some((line) => line.includes('Send Anna a message')), 'the line is in the chat');
    assert.equal(w.lines().some((line) => line.includes('book the table')), whole, 'and a sentence after it');
    assert.equal(second.closedWith, undefined);
    w.voice.stop();
  }
});

test('a new call while the last turn already runs: a next sentence still on its way comes in, whole or in part, then the voice is gone', async () => {
  for (const [whole, ends] of [[true, 'a new call'], [false, 'a new call'], [false, 'an agent of ours']] as const) {
    const w = world('Ava: no\nBen: no');
    const first = await w.call();
    first.message({ type: 'session.input_transcript.delta', delta: 'Send Anna a message' });
    await w.hangUp();
    await w.pass(200);
    first.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Send Anna a message' } });
    await w.flush();
    assert.equal(w.asks(first).length, 1, 'its last turn began with the first sentence');
    await w.pass(300);
    const second = ends === 'a new call' ? await w.call('call_2') : undefined;
    if (!second) w.voice.parting.leaves('call_1');
    await w.pass(600); // 1.1 s after the hang-up: Live has the text of what was said right before it
    if (whole) says(first, 'And book the table');
    else first.message({ type: 'session.input_transcript.delta', delta: 'And book the table' });
    await w.pass(LAST_WORDS_MS - 1_100 - 1);
    assert.equal(first.closedWith, undefined, 'the last words have their time');
    await w.pass(1);
    assertClosed(w, first);
    assert.equal(w.asks(first).length, 1);
    assert.deepEqual(['Send Anna a message', 'And book the table'].map((text) => w.lines().filter((line) => line.includes(text)).length), [1, 1], `${ends}, ${whole ? 'whole' : 'in part'}: each sentence is a line, once`);
    assert.deepEqual(w.turnEvents().at(-1), { type: LAST_TURN, ms: 0 });
    if (second) assert.equal(second.closedWith, undefined, 'the new call\'s voice is untouched');
    w.voice.stop();
  }
});

test('a new call while the last turn already runs: the voice still hands over in that time, once, and nothing after it', async () => {
  const w = world('Ava: no\nBen: no');
  const first = await w.call();
  first.message({ type: 'session.input_transcript.delta', delta: 'Send Anna a message' });
  await w.hangUp();
  first.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Send Anna a message' } });
  await w.pass(500);
  assert.equal(w.asks(first).length, 1);
  await w.call('call_2');
  handsOver(first, 'Send Anna a message');
  await w.pass(LAST_WORDS_MS - 500);
  assertClosed(w, first);
  handsOver(first, 'Book the table', 'item_2');
  await w.pass(60_000);
  assert.equal(w.avaTurns().length, 1, 'one turn for the one hand-over');
  assert.match(noteOf(w.avaTurns()[0]), /Send Anna a message/);
  assert.doesNotMatch(noteOf(w.avaTurns()[0]), /Book the table/);
  w.voice.stop();
});

test('the provider ends the session in the middle of a sentence: what was heard of it is kept', async () => {
  const w = world();
  const socket = await w.call();
  socket.message({ type: 'session.input_transcript.delta', delta: 'Send Anna a message' });
  await w.hangUp();
  socket.message({ type: 'session.closed', reason: 'gone' });
  await w.flush();
  assertClosed(w, socket);
  assert.ok(w.lines().some((line) => line.includes('Send Anna a message')));
});

test('a new session that opens only after the hang-up is closed, and never takes the leaving voice\'s place', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Send Anna a message');
  await w.flush();
  const renewed = w.voice.connect('call_1', LEG, 'v=0 again', { renew: true });
  const refused = assert.rejects(renewed, /ended while its voice opened|not running|No live voice runs/);
  await w.hangUp();
  await refused;
  await assert.rejects(w.voice.connect('call_1', LEG, 'v=0 late', { renew: true }), /not running|No live voice runs/);
  for (const other of w.sockets) if (other !== socket) assert.notEqual(other.closedWith, undefined, 'the late session is closed');
  await w.pass(LAST_WORDS_MS);
  assert.equal(w.asks(socket).length, 1, 'the voice that heard the call has the last turn');
  await w.pass(LAST_TURN_MAX_MS);
  assertClosed(w, socket);
});

test('a session that fails or hangs at the end holds nothing: the wait is over, at the latest after its limit', async () => {
  let clock = 0;
  const timers = new ClockTimers({ now: () => clock, set: (ms) => { clock = ms; } });
  const settled = async (wait: Promise<void>) => { let over = false; void wait.then(() => { over = true; }); for (let i = 0; i < 5; i++) await Promise.resolve(); return over; };
  const session = (drain: LiveVoiceSession['drain']) => ({ drain }) as unknown as LiveVoiceSession;
  assert.equal(drained(undefined, timers), undefined);
  assert.equal(drained(session(() => { throw new Error('broken'); }), timers), undefined, 'over at once');
  assert.equal(await settled(drained(session(() => Promise.reject(new Error('gone'))), timers)!), true);
  const hangs = drained(session(() => new Promise(() => {})), timers)!;
  timers.advance(DRAIN_MAX_MS - 1);
  assert.equal(await settled(hangs), false);
  timers.advance(1);
  assert.equal(await settled(hangs), true);
  const words = new LastWords().start(LAST_WORDS_MS, (ms, run) => { const id = timers.set(run, ms); return { stop: () => timers.clear(id) }; }, () => { throw new Error('no line'); });
  timers.advance(LAST_WORDS_MS);
  assert.equal(await settled(words), true, 'also when its last line cannot go out');
});

test('whoever waits for a voice to be gone waits only for one that leaves, and never for ever', async () => {
  const w = world();
  const socket = await w.call();
  let over = 0;
  void w.voice.parting.settled('call_1').then(() => { over++; });
  await w.flush();
  assert.equal(over, 1, 'the call goes on: nobody leaves');
  says(socket, 'Send Anna a message');
  await w.hangUp();
  void w.voice.parting.settled('call_1').then(() => { over++; });
  await w.pass(LAST_WORDS_MS);
  assert.equal(over, 1);
  await w.pass(LAST_TURN_MAX_MS);
  assertClosed(w, socket);
  assert.equal(over, 2);
});

test('nobody spoke in the call: its voice closes after the last words, and is told nothing', async () => {
  const w = world();
  const socket = await w.call();
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  assert.equal(w.asks(socket).length, 0);
  assertClosed(w, socket);
  assert.deepEqual(w.turnEvents().at(-1), { type: LAST_TURN, ms: 0 });
});

test('the only words of the call came just before the hang-up: they still count', async () => {
  const w = world();
  const socket = await w.call();
  await w.hangUp();
  await w.pass(1_200);
  says(socket, 'Remind me to call Ben tomorrow');
  await w.flush();
  assert.equal(w.asks(socket).length, 1);
  await w.pass(LAST_TURN_MAX_MS);
  assertClosed(w, socket);
});

test('while a voice leaves, no limit of the call and nothing an agent posts reaches it, and nothing renews it', async () => {
  const w = world();
  const socket = await w.call();
  says(socket, 'Und schick Ben die Datei');
  await w.pass(IDLE_MS - LAST_WORDS_MS - 1_000); // the "Still there?" of the forgotten call would fall due in the last turn
  await w.hangUp();
  await w.pass(LAST_WORDS_MS);
  assert.equal(w.asks(socket).length, 1);
  const sent = socket.sent.length;
  w.chats.send({ conversationId: w.call_chat, body: 'The file is on its way.', authorId: 'ag_ava', authorKind: 'agent' });
  await w.pass(2_000);
  assert.equal(socket.sent.length, sent, 'nothing more goes to the voice');
  assert.ok(!w.lines().includes(IDLE_NOTE));
  await w.pass(LAST_TURN_MAX_MS);
  assertClosed(w, socket);
  assert.ok(!w.control.some((event) => event.type === 'autark.voice_renew'));
});
