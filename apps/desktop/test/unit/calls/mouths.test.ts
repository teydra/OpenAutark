// Meetings with AIs, F3 (workspace dev/meetings/F3-PLAN.md §4): an agent the floor grants speaks in a voice of its own,
// and nobody talks over anybody – through the real hub, Bridge and floor on fake time, with fake voice sessions. Ava plays
// the lead (the shared voice and the ear), Ben the listening agent who gets a mouth, Clara a second listener. What counts
// is what the person would hear and see: which session gets the words, which one is cut or closed, which lines exist and in
// which order. A cut, a Stop and a lost device peer also run on real codex-live sessions (a fake provider), as production
// wires them. The sessions' own life (a mouth's engine, its voice, its device's events) is voice-mouths.test.ts.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { stopGate, wireGate } from '../../../src/runtime/calls/live/gate-wiring.ts';
import { floorOf } from '../../../src/runtime/calls/live/live-wiring.ts';
import { SEVERAL_VOICES_RULE } from '../../../src/runtime/calls/live/voice-context.ts';
import { CUT_MAX_MS } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { CallParts } from '../../../src/runtime/calls/wiring.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import { FLOOR_BID_TTL_MS } from '../../../src/shared/model/call-floor.ts';
import { MOUTH, OUTPUT_CUT, type MouthControl } from '../../../src/shared/model/call-live.ts';
import { agent } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

const AVA = 'ag_ava';
const BEN = 'ag_ben';
const CLARA = 'ag_clara';

/** A call with the floor on: Ava lead on the shared voice, Ben and Clara listening; the device's MOUTH events recorded. */
function meeting() {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode: 'on' } } }) } as unknown as RuntimeServices['settings'];
  s.org.add(agent(CLARA, 'Clara'));
  s.chats.setMembers(s.call, { add: [CLARA] }, 'human', { quiet: true });
  const entry = s.startCall();
  const asked: MouthControl[] = [];
  s.bus.on('calls.voiceControl' as never, ((data: { event: MouthControl }) => { if (data.event.type === MOUTH) asked.push(data.event); }) as never);
  const shared = fakeSession();
  const sink = s.hub.attachVoice('call_1', shared, VOICE);
  const floor = floorOf(s.services)!;

  /** The floor gives `agentId` a turn: the person asks, then its wish comes while nobody speaks. */
  const grant = (agentId: string) => {
    s.timers.advance(100);
    sink.heard(`Und dazu, was sagst du? (${s.clock.now()})`, 'person-mic');
    s.timers.advance(100);
    floor.bids('call_1', [{ agentId, about: 'Kurz dazu' }], s.clock.now());
  };
  /** The device's answer to MOUTH open: a session of the agent's own; closing it ends it, as the engine's does. */
  const open = (agentId: string) => {
    const session = fakeSession();
    const mouthSink = s.hub.attachVoice('call_1', session, VOICE, { agentId });
    session.close = () => { session.said.push('close'); mouthSink.closed(); };
    return { session, sink: mouthSink };
  };
  const post = async (agentId: string, body: string) => {
    s.chats.send({ conversationId: s.call, body, authorId: agentId, authorKind: 'agent', deliver: false });
    await s.flush();
  };
  /** How often a session was told these words. */
  const told = (session: { said: string[] }, words: string) => session.said.filter((line) => line.startsWith('tell:') && line.includes(words)).length;
  const spoken = () => entry.lines.filter((line) => line.who === 'voice').map((line) => `${line.agentId}: ${line.text}`);
  const speaking = () => entry.state.agents.filter((one) => one.speaking).map((one) => one.agentId);
  return { s, entry, shared, sink, floor, asked, grant, open, post, told, spoken, speaking };
}

/** The meeting with Ben's mouth open. */
function withMouth() {
  const m = meeting();
  m.grant(BEN);
  return { ...m, ben: m.open(BEN) };
}

test('F3 1: Ben speaks in his own voice – one mouth asked at Ava\'s answerDone, his post goes to it, his line follows hers', async () => {
  const m = meeting();
  m.sink.heard('Wann liefern wir?', 'person-mic');
  m.sink.answerStarted();
  m.floor.bids('call_1', [{ agentId: BEN, about: 'Laut Mail der 22.' }], m.s.clock.now());
  assert.deepEqual(m.asked, [], 'nothing while Ava speaks');
  m.sink.said('Wir liefern am Freitag.', { words: 4 });
  m.sink.answerDone();
  assert.deepEqual(m.asked, [{ type: MOUTH, agentId: BEN, open: true }]);

  const ben = m.open(BEN);
  const rules = m.shared.said.findLast((line) => line.startsWith('redirect:'))!;
  assert.match(rules, /^redirect: I am Ava, speaking live in a voice call/);
  assert.doesNotMatch(rules, /This call has more agents/, 'the shared voice no longer speaks for Ben');
  assert.ok(rules.includes(SEVERAL_VOICES_RULE));
  await m.post(BEN, 'Laut Mail ist es der 22.');
  assert.equal(m.told(ben.session, 'der 22.'), 1);
  assert.equal(m.told(m.shared, 'der 22.'), 0);
  ben.sink.answerStarted();
  assert.deepEqual(m.speaking(), [BEN]);
  ben.sink.said('Laut Mail ist es der 22.', { words: 6 });
  ben.sink.answerDone();
  assert.deepEqual(m.speaking(), []);
  assert.deepEqual(m.spoken(), [`${AVA}: Wir liefern am Freitag.`, `${BEN}: Laut Mail ist es der 22.`]);
});

test('F3 1: a mouth that attaches while the shared voice already speaks for Ben leaves that answer his', () => {
  const m = meeting();
  m.grant(BEN);
  m.sink.answerStarted(); // Ben is next: the shared voice speaks as him
  assert.deepEqual(m.speaking(), [BEN]);
  m.open(BEN);
  m.sink.said('Ich schaue nach.', { words: 3 });
  m.sink.answerDone();
  assert.deepEqual(m.speaking(), [], 'nobody stays "speaking"');
  assert.deepEqual(m.spoken(), [`${BEN}: Ich schaue nach.`]);
});

test('F3 2: nobody talks over Ava – Ben\'s post waits for her answerDone', async () => {
  const m = withMouth();
  m.sink.answerStarted();
  await m.post(BEN, 'Die Tests sind grün.');
  assert.equal(m.told(m.ben.session, 'grün'), 0, 'held while Ava speaks');
  m.sink.said('Einen Moment.', { words: 2 });
  m.sink.answerDone();
  assert.equal(m.told(m.ben.session, 'grün'), 1);
  m.ben.sink.answerStarted();
  m.ben.sink.said('Die Tests sind grün.', { words: 4 });
  m.ben.sink.answerDone();
  assert.deepEqual(m.spoken(), [`${AVA}: Einen Moment.`, `${BEN}: Die Tests sind grün.`]);
});

test('F3 2: words held longer than a bid lives stay in the chat only', async () => {
  const m = withMouth();
  m.sink.answerStarted();
  await m.post(BEN, 'Die Tests sind grün.');
  for (let ms = 0; ms < FLOOR_BID_TTL_MS; ms += 1_000) { m.s.timers.advance(1_000); m.sink.answerDelta?.(); } // a long answer of Ava's
  m.sink.answerDone();
  assert.equal(m.told(m.ben.session, 'grün'), 0);
  assert.ok(m.entry.lines.some((line) => line.who === 'agent' && line.agentId === BEN), 'the post itself stands');
});

test('F3 3: first answer wins – a mouth that starts while Ava speaks is closed, no line; the shared voice takes its words', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.'); // told at once: the floor is open
  m.sink.answerStarted(); // Ava is first
  m.ben.sink.answerStarted();
  assert.ok(m.ben.session.said.includes('close') && !m.ben.session.said.includes('interrupt'));
  assert.ok(!m.shared.said.includes('interrupt'));
  assert.deepEqual(m.speaking(), [AVA], 'the refused answer ends nobody\'s turn');
  assert.equal(m.told(m.shared, 'grün'), 1, 'nobody heard them: the shared voice says them after its answer');
  m.sink.said('Ich bin noch dran.', { words: 4 });
  m.sink.answerDone();
  assert.equal(m.told(m.shared, 'grün'), 1);
  assert.deepEqual(m.spoken(), [`${AVA}: Ich bin noch dran.`]);
  m.sink.heard('Ben, noch was?', 'person-mic');
  m.floor.named('call_1', [BEN]);
  assert.deepEqual(m.asked.map((event) => event.agentId), [BEN, BEN], 'named again: a fresh mouth');
});

test('F3 3: first answer wins the other way round – the shared voice that starts while Ben speaks is cut', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  m.sink.answerStarted();
  assert.ok(m.shared.said.includes('interrupt'));
  assert.ok(!m.ben.session.said.includes('interrupt'));
  m.sink.said('Also', { words: 1 });
  m.sink.answerDone();
  assert.deepEqual(m.speaking(), [BEN]);
  m.ben.sink.said('Die Tests sind grün.', { words: 4 });
  m.ben.sink.answerDone();
  assert.deepEqual(m.spoken(), [`${BEN}: Die Tests sind grün.`]);
});

test('F3 4: the person wins over a deaf mouth – it is closed, the ear answers, its words are not said again', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  m.sink.speechStarted();
  assert.ok(m.ben.session.said.includes('close') && !m.ben.session.said.includes('interrupt'));
  assert.deepEqual(m.speaking(), []);
  m.sink.heard('Moment, warte.', 'person-mic');
  m.sink.answerStarted();
  assert.ok(!m.shared.said.includes('interrupt'), 'the ear\'s answer is admitted');
  assert.deepEqual(m.speaking(), [AVA]);
  m.sink.said('Klar.', { words: 1 });
  m.sink.answerDone();
  assert.equal(m.told(m.shared, 'grün'), 0);
  assert.deepEqual(m.spoken(), [`${AVA}: Klar.`]);
});

test('F3 4: only words never sent wait on – what the mouth was told when the person cut in is not said again', async () => {
  const m = withMouth();
  m.s.hub.setRole('call_1', CLARA, 'in', 'person');
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  await m.post(BEN, 'Und alles ist gebaut.'); // told to his mouth while he speaks
  await m.post(CLARA, 'Die Seite ist online.'); // held while he speaks: never sent
  assert.equal(m.told(m.ben.session, 'gebaut'), 1);
  assert.equal(m.told(m.shared, 'online'), 0);
  m.sink.speechStarted();
  m.sink.heard('Moment, warte.', 'person-mic');
  m.sink.answerStarted();
  m.sink.answerDone();
  assert.equal(m.told(m.shared, 'grün'), 0);
  assert.equal(m.told(m.shared, 'gebaut'), 0, 'told to the mouth the person cut: the chat has it');
  assert.equal(m.told(m.shared, 'online'), 1);
});

test('F3 4: held words wait past the person\'s final – the ear answers first, they go at its answerDone', async () => {
  const m = withMouth();
  m.sink.speechStarted();
  await m.post(BEN, 'Die Tests sind grün.');
  assert.equal(m.told(m.ben.session, 'grün'), 0);
  m.sink.heard('Und der Preis?', 'person-mic');
  assert.equal(m.told(m.ben.session, 'grün'), 0, 'not at their final: it would start over the ear\'s answer and be refused');
  m.sink.answerStarted();
  m.sink.said('Zehn Euro.', { words: 2 });
  m.sink.answerDone();
  assert.equal(m.told(m.ben.session, 'grün'), 1);
  assert.ok(!m.ben.session.said.includes('close'));
});

test('F3: a socket voice bound to Ava answers for Ben, whom the floor brought in – that answer uses up his turn', () => {
  const m = meeting();
  m.entry.state = { ...m.entry.state, voice: { ...VOICE, agentId: AVA } }; // the device's realtime session is Ava's
  m.grant(BEN);
  assert.equal(m.entry.state.floor?.next?.agentId, BEN, 'the floor did give him the turn');
  m.sink.answerStarted();
  assert.equal(m.entry.state.floor?.next, undefined, 'his turn is taken, not left up for 20 s');
  m.sink.answerDone();
});

test('F3 5: no second voice while the only mouth has words to say – the shared voice speaks for Clara', async () => {
  const m = withMouth();
  m.ben.sink.answerStarted(); // his turn, and over
  m.ben.sink.answerDone();
  await m.post(BEN, 'Die Tests sind grün.'); // told, not started: Ben's mouth is taken
  m.grant(CLARA);
  assert.equal(m.entry.state.floor?.next?.agentId, CLARA, 'the floor did give her the turn');
  assert.deepEqual(m.asked.map((event) => event.agentId), [BEN], 'no mouth asked for Clara');
  assert.ok(!m.ben.session.said.includes('close'));
  await m.post(CLARA, 'Die Seite ist online.');
  assert.equal(m.told(m.shared, 'online'), 1);
  assert.match(m.shared.said.findLast((line) => line.startsWith('tell:'))!, /Clara/);
  assert.equal(m.told(m.ben.session, 'online'), 0);
});

test('F3 6: a newer grant takes the slot of an idle mouth; no idle time closes one', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  m.ben.sink.answerDone();
  m.s.timers.advance(10 * FLOOR_BID_TTL_MS);
  assert.ok(!m.ben.session.said.includes('close'), 'it waits for its next turn');
  m.grant(CLARA);
  assert.ok(m.ben.session.said.includes('close'));
  assert.deepEqual(m.asked.map((event) => `${event.agentId} ${event.open}`), [`${BEN} true`, `${CLARA} true`]);
  assert.deepEqual([...m.entry.voices.keys()], ['']);
  await m.post(BEN, 'Noch etwas.');
  assert.equal(m.told(m.shared, 'Noch etwas'), 1, 'Ben is in the shared voice again');
});

test('F3 7: a mouth that dies mid-answer frees the floor at once; the next post goes to the shared voice', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  m.floor.bids('call_1', [{ agentId: CLARA, about: 'Auch kurz' }], m.s.clock.now());
  m.ben.sink.closed();
  assert.deepEqual(m.speaking(), []);
  assert.equal(m.entry.state.floor?.next?.agentId, CLARA, 'the waiting one comes in');
  await m.post(BEN, 'Und gebaut.');
  assert.equal(m.told(m.shared, 'gebaut'), 1);
  assert.equal(m.told(m.ben.session, 'gebaut'), 0);
});

test('F3 7: a mouth that dies before its first word leaves the words to the shared voice', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.closed();
  assert.equal(m.told(m.shared, 'grün'), 1);
});

test('F3: after a Stop nothing that waited for its turn is said', async () => {
  const m = withMouth();
  m.sink.answerStarted();
  await m.post(BEN, 'Die Tests sind grün.'); // held while Ava speaks
  await m.s.stops.stop(m.entry, 'button');
  m.sink.answerDone();
  assert.equal(m.told(m.ben.session, 'grün'), 0);
  assert.equal(m.told(m.shared, 'grün'), 0);
});

test('F3: a Stop closes a speaking mouth, and its end brings nobody else in', async () => {
  const m = withMouth();
  await m.post(BEN, 'Die Tests sind grün.');
  m.ben.sink.answerStarted();
  m.floor.bids('call_1', [{ agentId: CLARA, about: 'Auch kurz' }], m.s.clock.now()); // she waits for his answer to end
  await m.s.stops.stop(m.entry, 'button');
  assert.ok(m.ben.session.said.includes('close') && !m.ben.session.said.includes('interrupt'));
  assert.deepEqual(m.speaking(), []);
  assert.deepEqual(m.asked.map((event) => event.agentId), [BEN], 'a Stop gives nobody the floor');
});

test('F3: the person names an agent – its own mouth opens', async (t) => {
  const m = meeting();
  wireGate(m.s.services, { log: m.s.log } as unknown as CallParts, { opener: (() => { throw new Error('a name asks no model'); }) as unknown as ChatOpener });
  t.after(() => stopGate(m.s.services));
  m.sink.heard('Ben, was meinst du?', 'person-mic');
  await m.s.flush();
  assert.equal(m.entry.state.floor?.next?.why, 'named');
  assert.deepEqual(m.asked, [{ type: MOUTH, agentId: BEN, open: true }]);
});

test('F3: in quiet mode no mouth is asked – the shared voice speaks for the agent', async () => {
  const m = meeting();
  m.s.hub.setVoiceMode('call_1', 'quiet');
  m.grant(BEN);
  assert.equal(m.entry.state.floor?.next?.agentId, BEN, 'the floor did give him the turn');
  assert.deepEqual(m.asked, []);
  await m.post(BEN, 'Die Tests sind grün.');
  assert.equal(m.told(m.shared, 'grün'), 1);
});

// ------------------------------------------------------------------ on real codex-live sessions

/** The meeting as production wires it: VoiceCalls, the codex-live engine and its sideband – only the provider is fake. */
async function realMeeting(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'mouths-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'fake-token-for-tests', account_id: 'acct-test' } }));
  const login = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home, planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 };
  const s = liveSetup();
  Object.assign(s.services, {
    settings: { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode: 'on' } }, voice: { realtime: 'auto', vocabulary: [] }, routing: { allowPaidFallback: false } }) },
    accounts: { list: () => [login], get: () => login },
    catalog: { list: () => [] },
  });
  const entry = s.startCall();
  const control: Array<Record<string, unknown>> = [];
  s.bus.on('calls.voiceControl' as never, ((data: { event: Record<string, unknown> }) => { control.push(data.event); }) as never);
  const sockets = fakeConnect();
  const log = { record: () => undefined, running: () => [{ callId: 'call_1', conversationId: s.call }], holder: () => 'pc', who: () => 'pc', onEnd: () => () => {}, onStart: () => () => {} };
  const fetch = async () => ({ status: 200, headers: { get: (name: string) => (name === 'location' ? '/v1/realtime/calls/rtc_test' : null) }, text: async () => 'v=0 answer' });
  const voice = new VoiceCalls({ services: () => s.services, log: log as never, fetch: fetch as never, connect: sockets.connect, timers: s.timers, hub: () => s.hub });
  t.after(() => voice.stop());
  await voice.connect('call_1', 'pc', 'v=0 offer');
  const shared = sockets.last();
  shared.emit('open');
  const floor = floorOf(s.services)!;
  // the person asks, Ben wants to add something, the device opens his mouth
  shared.message({ type: 'session.input_transcript.delta', delta: 'Wann liefern wir?' });
  shared.message({ type: 'session.turn.done', turn: { role: 'user', transcript: 'Wann liefern wir?' } });
  floor.bids('call_1', [{ agentId: BEN, about: 'Kurz dazu' }], s.clock.now());
  await voice.connect('call_1', 'pc', 'v=0 offer', { agentId: BEN });
  const ben = sockets.last();
  ben.emit('open');
  const post = async (body: string) => {
    s.chats.send({ conversationId: s.call, body, authorId: BEN, authorKind: 'agent', deliver: false });
    await s.flush();
  };
  const told = (socket: typeof ben, words: string) => socket.sent.filter((event) => event.channel === 'speakable' && JSON.stringify(event).includes(words)).length;
  const answers = () => {
    ben.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
    ben.message({ type: 'session.output_transcript.delta', delta: 'Die Tests' });
  };
  const closes = () => control.filter((event) => event.type === MOUTH && event.open === false);
  const cuts = () => control.filter((event) => event.type === OUTPUT_CUT);
  return { s, entry, voice, shared, ben, post, told, answers, closes, cuts };
}

const CLOSED = [{ type: MOUTH, agentId: BEN, open: false }];

test('F3 real session: the person cuts a mouth mid-answer – its device closes it; nothing un-mutes it later', async (t) => {
  const m = await realMeeting(t);
  await m.post('Die Tests sind grün.');
  assert.equal(m.told(m.ben, 'grün'), 1);
  m.answers();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  m.shared.message({ type: 'session.input_transcript.delta', delta: 'Moment' });
  t.mock.timers.tick(CUT_MAX_MS);
  assert.deepEqual(m.closes(), CLOSED, 'told once');
  assert.deepEqual(m.cuts(), [], 'no cut that could end by itself');
  assert.equal(m.voice.sessionOf('call_1', BEN), undefined);
  assert.equal(m.ben.sent.at(-1)?.type, 'session.close', 'the provider stops answering');
  assert.equal(m.told(m.shared, 'grün'), 0);
});

test('F3 real session: a Stop with words told but not started – nothing of them plays after it', async (t) => {
  const m = await realMeeting(t);
  await m.post('Die Tests sind grün.'); // told, no answer yet
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await m.s.stops.stop(m.entry, 'button');
  m.answers(); // the provider was about to say them
  t.mock.timers.tick(CUT_MAX_MS);
  assert.deepEqual(m.closes(), CLOSED);
  assert.ok(!m.cuts().some((event) => event.agentId !== undefined), 'a cut is the shared voice\'s only');
  assert.equal(m.voice.sessionOf('call_1', BEN), undefined);
  assert.equal(m.told(m.shared, 'grün'), 0);
  assert.deepEqual(m.entry.state.agents.filter((one) => one.speaking), []);
});

test('F3 real session: the device lost its mouth\'s connection – the runtime closes that mouth only, the shared voice takes over', async (t) => {
  const m = await realMeeting(t);
  const lost = [{ type: 'session.closed', reason: 'its connection on the device was lost' }];
  assert.throws(() => m.voice.relayed('call_1', 'phone', lost, BEN), /Another device/);
  m.voice.relayed('call_1', 'pc', lost, BEN);
  assert.deepEqual(m.closes(), CLOSED);
  assert.equal(m.voice.sessionOf('call_1', BEN), undefined);
  assert.throws(() => m.voice.relayed('call_1', 'pc', lost, BEN), /No live voice/);
  assert.ok(m.voice.sessionOf('call_1'), 'the shared voice is not touched');
  await m.post('Die Tests sind grün.');
  assert.equal(m.told(m.shared, 'grün'), 1);
});
