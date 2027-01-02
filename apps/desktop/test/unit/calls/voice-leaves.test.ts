// 2.1.211: what ends when the live voice hangs up by itself (runtime/calls/voice/voice-leaves.ts), from its sentence to the device:
// between one person and it the call; in a meeting only the voice. Runs on the real sideband, hub and VoiceCalls; the provider
// is a fake socket, the time a manual clock.
// Owns: these checks. Never: a real socket, a real call.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { LAST_TURN, MIC_LOUD, VOICE_ENDED, VOICE_LEFT, type CallPersonState, type LiveVoiceEngine } from '../../../src/shared/model/call-live.ts';
import { RING_MS } from '../../../src/shared/model/call.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { amongPeople } from '../../../src/runtime/calls/live/deaf-agents.ts';
import { stopGate, wireGate } from '../../../src/runtime/calls/live/gate-wiring.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { ringColleague } from '../../../src/runtime/calls/live/ring-person.ts';
import { ANSWER_MS, PLAYED_MS } from '../../../src/runtime/calls/voice/hang-up.ts';
import { LAST_TURN_ASK } from '../../../src/runtime/calls/voice/last-turn.ts';
import { DRAIN_MAX_MS } from '../../../src/runtime/calls/voice/last-words.ts';
import { CODEX_LIVE_MODEL, LiveSideband } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { CallParts } from '../../../src/runtime/calls/wiring.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import { fakeConnect, type FakeSocket } from './fake-socket.ts';
import { ClockTimers, liveSetup } from './live-fixture.ts';

const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
const LEG = 'pc-1';
const BYE = 'Tschüss, bis später! Ich lege jetzt auf.';

/** A call of the person with Ava (in) and Ben (listening), and a live voice on a fake provider. `room`: its chat is a meeting. */
async function world(options: { room?: boolean } = {}) {
  const s = liveSetup();
  Object.assign(s.services, {
    settings: { get: () => ({ profile: { name: 'Ben Muster' }, voice: { realtime: 'off', vocabulary: [] }, calls: {} }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  if (options.room) s.db.run(`UPDATE conversations SET settings = json_set(settings, '$.room', json('true')) WHERE id = ?`, [s.call]);
  const ended: string[] = [];
  const open = new Set(['call_1']);
  const over = s.log.end.bind(s.log);
  Object.assign(s.log, {
    running: () => [...open].map((callId) => ({ callId, conversationId: s.call })), holder: () => LEG, who: (key: string) => key,
    end: (callId: string) => { if (!open.delete(callId)) return; ended.push(callId); over(s.call, callId); },
  });
  const { connect, sockets } = fakeConnect();
  const later = (ms: number, run: () => void) => { const id = s.timers.set(run, ms); return { stop: () => s.timers.clear(id) }; };
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, events) => {
    const session = new LiveSideband({ route: { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: {}, secrets: [] }, callId: 'rtc_1', events, connect, instructions: 'I am Ava.', later, cut: (on) => voice.cut('call_1', on) });
    sockets.at(-1)!.emit('open');
    return { session, answer: 'v=0 answer' };
  } });
  const voice = new VoiceCalls({ services: () => s.services as unknown as RuntimeServices, log: s.log as unknown as CallLog, fetch: async () => { throw new Error('no network'); }, connect, engine, hub: () => s.hub, timers: s.timers });
  const control: Array<Record<string, unknown>> = [];
  s.services.bus.on('calls.voiceControl', ({ event }) => { control.push(event as Record<string, unknown>); });
  s.startCall('call_1');
  if (options.room) { // a room opens without agents: both were brought in
    s.hub.setRole('call_1', 'ag_ava', 'in', 'person');
    s.hub.setRole('call_1', 'ag_ben', 'listening', 'person');
  }
  await voice.connect('call_1', LEG, 'v=0 offer');
  const socket = sockets.at(-1)!;
  return {
    ...s, voice, control, socket, ended,
    pass: async (ms: number) => { s.timers.advance(ms); await s.flush(); },
    roles: () => Object.fromEntries(s.hub.state('call_1')?.agents.map((agent) => [agent.agentId, agent.role]) ?? []),
    notes: () => s.chats.messages(s.call, { limit: 50 }).filter((one) => one.kind === 'status').map((one) => one.body),
    asked: () => socket.sent.some((event) => JSON.stringify(event).includes(LAST_TURN_ASK.slice(0, 40))),
    closed: () => socket.sent.filter((event) => event.type === 'session.close').length,
    avaTurns: () => s.executor.calls.filter((one) => one.request.agentId === 'ag_ava').length,
  };
}

const person = (id: string, state: CallPersonState['state'] = 'in') => ({ id, name: id, state, devices: [] }) as unknown as CallPersonState;
const hears = (socket: FakeSocket, transcript: string) => {
  socket.message({ type: 'session.input_transcript.delta', delta: transcript });
  socket.message({ type: 'session.turn.done', turn: { role: 'user', transcript } });
};
const answers = (socket: FakeSocket, transcript: string) => {
  socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  socket.message({ type: 'session.output_transcript.delta', delta: transcript });
  socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript } });
};

test('between one person and the voice: its goodbye is heard, then the call is over and the device leaves', async () => {
  const w = await world();
  hears(w.socket, 'Danke, tschüss!');
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS - 50);
  assert.deepEqual(w.ended, [], 'the goodbye still plays');
  await w.pass(100);
  assert.deepEqual(w.ended, ['call_1']);
  assert.ok(w.control.some((event) => event.type === LAST_TURN && Number(event.ms) > 0), 'the device lets go of microphone and loudspeaker at once');
  await w.pass(DRAIN_MAX_MS);
  assert.equal(w.asked(), false, 'nobody cut it short: no silent last turn');
  assert.equal(w.closed(), 1, 'its session is closed, once');
  assert.ok(!w.control.some((event) => event.type === VOICE_ENDED), 'and it is no failure');
  assert.ok(w.chats.messages(w.call, { limit: 50 }).some((one) => one.body === BYE), 'what it said stands in the chat, whole');
});

test('the person still says goodbye while the voice does, and a blank piece follows (real, 23.12.2026): it goes without a long wait', async () => {
  const w = await world();
  const heard = (text: string) => w.socket.message({ type: 'input_transcript.added', item: { type: 'input_transcript', text } });
  const says = (text: string) => w.socket.message({ type: 'output_transcript.added', item: { type: 'output_transcript', text } });
  w.socket.message({ type: 'turn.created', turn: { role: 'user' } });
  heard('Danke dir, du kannst jetzt auflegen');
  says(' Alles klar, bis später.');
  heard('. T'); heard('schüss');
  says(' Ich');
  heard(' '); // nobody speaks
  says(' lege jetzt auf.');
  w.socket.message({ type: 'turn.done', turn: { role: 'user', transcript: 'Danke dir, du kannst jetzt auflegen. Tschüss' } });
  w.socket.message({ type: 'turn.created', turn: { role: 'assistant' } });
  await w.pass(1_900);
  w.socket.message({ type: 'turn.done', turn: { role: 'assistant', transcript: 'Alles klar, bis später. Ich lege jetzt auf.' } });
  await w.pass(ANSWER_MS);
  assert.deepEqual(w.ended, ['call_1']);
});

test('the person begins to speak in the last moment before the line closes, and only their device knows it yet (real, 24.12.2026): they are heard and answered', async () => {
  const w = await world();
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS - 100);
  w.voice.relayed('call_1', LEG, [{ type: MIC_LOUD }]);
  await w.pass(1_500);
  assert.deepEqual(w.ended, [], 'the line is still open for their words');
  hears(w.socket, 'Ach, und sag Ben noch, er soll mich anrufen.');
  answers(w.socket, 'Klar, das sage ich ihm.');
  await w.pass(20_000);
  assert.deepEqual(w.ended, []);
  assert.throws(() => w.voice.relayed('call_1', 'phone-2', [{ type: MIC_LOUD }]), /Another device/);
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS);
  assert.deepEqual(w.ended, ['call_1']);
});

test('the person begins to speak just before the line closes, and their first word is written after that moment (real, 23.12.2026): they are heard and answered', async () => {
  const w = await world();
  const sound = async (...peaks: number[]) => { // GPT-Live sends the person's own sound back in pieces of 200 ms
    for (const peak of peaks) {
      const pcm = Buffer.alloc(9_600);
      pcm.writeInt16LE(-peak, 4_000);
      w.socket.message({ type: 'session.input_audio.append', audio: pcm.toString('base64') });
      await w.pass(200);
    }
  };
  await sound(...Array.from({ length: 12 }, () => 17));
  answers(w.socket, BYE);
  await sound(17, 17, 13_966);
  await w.pass(PLAYED_MS - 600 + 95);
  assert.deepEqual(w.ended, [], 'the line is still open for their words');
  hears(w.socket, 'Ach, und sag Ben noch, er soll mich anrufen.');
  answers(w.socket, 'Klar, das sage ich ihm.');
  await w.pass(20_000);
  assert.deepEqual(w.ended, []);
  assert.ok(w.voice.sessionOf('call_1'));
  answers(w.socket, BYE); // and a goodbye into silence ends it as fast as ever
  await sound(17, 17, 17);
  await w.pass(PLAYED_MS - 600);
  assert.deepEqual(w.ended, ['call_1']);
});

test('a goodbye without its sentence, a "stop" and a thank-you end nothing', async () => {
  const w = await world();
  for (const [said, answer] of [['Stop.', 'Okay.'], ['Danke!', 'Gerne.'], ['Kannst du auflegen?', 'Ja, das kann ich.'], ['Er sagte tschüss.', 'Verstanden.']]) {
    hears(w.socket, said);
    answers(w.socket, answer);
    await w.pass(20_000);
  }
  assert.deepEqual(w.ended, []);
  assert.ok(w.voice.sessionOf('call_1'));
});

for (const [name, meeting] of [
  ['a meeting room, one person in it', { room: true, people: [person('human')] }],
  ['a call with a second person', { room: false, people: [person('human'), person('per_mia')] }],
  ['a second person is on the way in', { room: false, people: [person('human'), person('per_mia', 'ringing')] }],
] as const) {
  test(`${name}: only the voice leaves, quietly, and its agent with it`, async () => {
    const w = await world({ room: meeting.room });
    w.hub.setPeople('call_1', [...meeting.people]);
    hears(w.socket, 'Danke, du kannst gehen. Tschüss!');
    answers(w.socket, BYE);
    await w.pass(PLAYED_MS + 50);
    assert.deepEqual(w.ended, [], 'the call goes on');
    assert.equal(w.closed(), 1);
    assert.equal(w.voice.sessionOf('call_1'), undefined);
    assert.deepEqual(w.control.filter((event) => event.type === VOICE_ENDED), [{ type: VOICE_ENDED, reason: VOICE_LEFT }], 'the device goes on without it');
    assert.deepEqual(w.notes(), [], 'no line about a lost voice');
    assert.equal(w.roles().ag_ava, 'out');
    assert.equal(w.roles().ag_ben, 'listening', 'who only listens stays');
  });
}

test('after the voice left a meeting, what people say to each other wakes no agent – a name does', async () => {
  const w = await world({ room: true });
  w.hub.setRole('call_1', 'ag_ava', 'listening', 'gate'); // as a room opens: the voice speaks for its lead, who only listens
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS + 50);
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'listening' });
  const before = w.executor.calls.length;
  const line = (body: string, mentions: string[] = []) => w.chats.send({ conversationId: w.call, body, authorId: 'human', mentions, meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
  line('Wir machen am Montag weiter.');
  await w.pass(1_000);
  assert.equal(w.executor.calls.length, before);
  line('@Ava schreib das auf.', ['ag_ava']);
  await w.pass(1_000);
  assert.equal(w.avaTurns(), 1);
});

/** The Gate on that call, its model always bidding for Ben; what it was asked. */
function gated(t: TestContext, w: Awaited<ReturnType<typeof world>>): string[] {
  const asked: string[] = [];
  const opener = (() => ({ open: () => {}, close: () => {}, say: async (line: { input: string }) => { asked.push(line.input); return { text: '{"live":true,"bids":[{"agentId":"ag_ben","about":"the date"}]}' }; } })) as unknown as ChatOpener;
  const lean = { fetch: (async () => new Response('no', { status: 400 })) as unknown as typeof globalThis.fetch, readToken: () => ({ token: 't', accountId: 'x' }), refresh: async () => false };
  wireGate(w.services, { log: w.log } as unknown as CallParts, { opener, lean });
  t.after(() => stopGate(w.services));
  return asked;
}

test('after the voice left a meeting, with the Gate: talk asks no model and wakes nobody; its agent called by its name is back', async (t) => {
  const w = await world({ room: true });
  const asked = gated(t, w);
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS + 50);
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'listening' });
  const line = async (body: string) => {
    w.chats.send({ conversationId: w.call, body, authorId: 'human', mentions: [], meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
    for (let i = 0; i < 10; i += 1) await w.pass(200);
  };
  const before = w.executor.calls.length;
  await line('Wir machen am Montag weiter.');
  assert.deepEqual([asked.length, w.executor.calls.length - before], [0, 0]);
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'listening' });
  await line('Ava, was war das Datum?');
  assert.equal(w.roles().ag_ava, 'in');
  assert.equal(w.avaTurns(), 1, 'woken once');
});

for (const [name, options, by] of [
  ['the lead leaves a meeting by itself', { room: true }, 'agent:ag_ava'],
  ['the person takes the lead out of a meeting', { room: true }, 'person'],
  ['the lead leaves a call with two people', { room: false }, 'agent:ag_ava'],
] as const) {
  test(`${name}, and the voice stays: a question that names nobody still brings in who listens`, async (t) => {
    const w = await world(options);
    if (!options.room) w.hub.setPeople('call_1', [person('human'), person('per_mia')]);
    const asked = gated(t, w);
    w.hub.setRole('call_1', 'ag_ava', 'out', by);
    assert.ok(w.voice.sessionOf('call_1'));
    hears(w.socket, 'Wann war noch mal das Datum der Freigabe?');
    for (let i = 0; i < 15; i += 1) await w.pass(200);
    assert.equal(asked.length, 1);
    assert.equal(w.roles().ag_ben, 'in');
  });
}

test('a room opened without agents: talk asks no model and wakes nobody, a name said brings that member in, once', async (t) => {
  const s = liveSetup();
  s.db.run(`UPDATE conversations SET settings = json_set(settings, '$.room', json('true')) WHERE id = ?`, [s.call]);
  const now = s.clock.now();
  s.log.records.set('call_1', { id: 'call_1', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc' } as never); // opened by the person, no agent rang
  s.log.start(s.call, 'call_1');
  const roles = () => Object.fromEntries(s.hub.state('call_1')!.agents.map((one) => [one.agentId, one.role]));
  assert.deepEqual([roles(), s.hub.state('call_1')!.lead], [{ ag_ava: 'out', ag_ben: 'out' }, '']);
  const asked = gated(t, s as never);
  const line = async (body: string) => {
    s.chats.send({ conversationId: s.call, body, authorId: 'human', mentions: [], meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
    for (let i = 0; i < 10; i += 1) { s.timers.advance(200); await s.flush(); }
  };
  await line('Wir machen am Montag weiter.');
  await line('Und was sagt ihr alle dazu?');
  assert.deepEqual([asked.length, s.executor.calls.length], [0, 0]);
  assert.deepEqual(roles(), { ag_ava: 'out', ag_ben: 'out' });
  await line('Ben, was war das Datum?');
  assert.deepEqual([roles(), s.hub.state('call_1')!.lead], [{ ag_ava: 'out', ag_ben: 'in' }, 'ag_ben']);
  assert.deepEqual(s.executor.calls.map((one) => one.request.agentId), ['ag_ben'], 'woken once');
});

test('an agent the person took out of the call does not come back when its name is said', async (t) => {
  const w = await world({ room: true });
  gated(t, w);
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS + 50);
  w.hub.setRole('call_1', 'ag_ava', 'in', 'person');
  w.hub.setRole('call_1', 'ag_ava', 'out', 'person');
  w.chats.send({ conversationId: w.call, body: 'Ava, was war das Datum?', authorId: 'human', mentions: [], meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
  for (let i = 0; i < 10; i += 1) await w.pass(200);
  assert.equal(w.roles().ag_ava, 'out');
  assert.equal(w.avaTurns(), 0);
});

test('a colleague who was rung and never came does not hold the call: the goodbye ends it', async () => {
  const w = await world();
  const services = { ...w.services, chats: { members: () => [{ memberId: 'per_mia', kind: 'human' }] } } as unknown as RuntimeServices;
  useCallHub(services, w.hub);
  const ring = () => ringColleague(services, w.hub.state('call_1')!, 'ag_ava', 'per_mia', 'Please look', { timers: w.timers });
  const mia = () => w.hub.state('call_1')!.people.find((one) => one.id === 'per_mia')?.state;
  await ring();
  await w.pass(RING_MS - 5_000);
  await ring();
  await w.pass(RING_MS - 1_000);
  assert.equal(mia(), 'ringing', 'the second ring has its own time');
  await w.pass(1_000);
  assert.equal(mia(), 'missed');
  hears(w.socket, 'Sie kommt nicht. Danke, tschüss!');
  answers(w.socket, BYE);
  await w.pass(PLAYED_MS + 50);
  assert.deepEqual(w.ended, ['call_1']);
});

test('a colleague who comes in while their ring still goes out is not shown as ringing, then missed', async () => {
  const w = await world();
  const services = { ...w.services, chats: { members: () => [{ memberId: 'per_mia', kind: 'human' }] }, people: { nameOf: () => 'Mia' } } as unknown as RuntimeServices;
  useCallHub(services, w.hub);
  const mia = () => w.hub.state('call_1')!.people.filter((one) => one.name === 'Mia').map((one) => `${one.id} ${one.state}`);
  const rings = () => ringColleague(services, w.hub.state('call_1')!, 'ag_ava', 'per_mia', 'Please look', { timers: w.timers });
  const ringing = rings();
  w.hub.setPeople('call_1', [person('human'), { ...person('leg:Mia'), name: 'Mia' }]); // on a leg she goes by her name (live/call-people.ts)
  await ringing;
  assert.deepEqual(mia(), ['leg:Mia in']);
  await w.pass(RING_MS + 1_000);
  assert.deepEqual(mia(), ['leg:Mia in']);
  assert.deepEqual(await rings(), { why: 'already in the call' });
});

test('a meeting that never had a live voice: a lead that left does not make the others deaf', async () => {
  const s = liveSetup();
  s.db.run(`UPDATE conversations SET settings = json_set(settings, '$.room', json('true')) WHERE id = ?`, [s.call]);
  s.startCall('call_1');
  const services = s.services as unknown as RuntimeServices;
  assert.equal(amongPeople(services, s.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava')), false);
});

test('a call without a live voice: what the person says wakes who is in, not who left', async () => {
  const w = await world();
  const line = async (body: string) => {
    const before = w.executor.calls.length;
    w.chats.send({ conversationId: w.call, body, authorId: 'human', mentions: [], meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
    await w.pass(1_000);
    const woken = w.executor.calls.slice(before).map((one) => one.request.agentId);
    for (const one of w.executor.calls.slice(before)) one.finish();
    await w.flush();
    return woken;
  };
  assert.ok((await line('Wie spät ist es?')).includes('ag_ava'));
  w.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava');
  assert.ok(!(await line('Und morgen?')).includes('ag_ava'));
});

test('the last agent leaves with a note (tool call.leave): the voice says it, then the call of two is over', async () => {
  const w = await world();
  w.hub.setRole('call_1', 'ag_ben', 'out', 'agent:ag_ben');
  w.voice.agentsLeft(w.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava', 'I am off to fix the build'), 'ag_ava', true);
  await w.pass(ANSWER_MS - 500);
  assert.deepEqual(w.ended, [], 'the voice still has time to begin');
  w.socket.message({ type: 'session.turn.created', turn: { role: 'assistant' } });
  await w.pass(4_000);
  assert.deepEqual(w.ended, [], 'it speaks');
  w.socket.message({ type: 'session.output_transcript.delta', delta: 'I am off to fix the build.' });
  w.socket.message({ type: 'session.turn.done', turn: { role: 'assistant', transcript: 'I am off to fix the build.' } });
  await w.pass(PLAYED_MS + 50);
  assert.deepEqual(w.ended, ['call_1']);
});

test('the last agent left and another comes in before the voice went: the call goes on', async () => {
  const w = await world();
  w.voice.agentsLeft(w.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava', 'I am off'), 'ag_ava', true);
  await w.pass(1_000);
  w.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  await w.pass(60_000);
  assert.deepEqual(w.ended, []);
});

test('the last agent left, another came in, and then the voice says goodbye itself: the call is over', async () => {
  const w = await world();
  w.voice.agentsLeft(w.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava', 'I am off'), 'ag_ava', true);
  await w.pass(500);
  w.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  hears(w.socket, 'Danke, tschüss!');
  answers(w.socket, BYE);
  await w.pass(ANSWER_MS + PLAYED_MS);
  assert.deepEqual(w.ended, ['call_1']);
});

test('without a note, or when the voice says nothing, it does not wait for ever', async () => {
  for (const note of [false, true]) {
    const w = await world();
    w.voice.agentsLeft(w.hub.setRole('call_1', 'ag_ava', 'out', 'agent:ag_ava'), 'ag_ava', note);
    await w.pass(ANSWER_MS + 50);
    assert.deepEqual(w.ended, ['call_1'], `note: ${note}`);
  }
});
