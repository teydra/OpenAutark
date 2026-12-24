// The listener pass (Meetings with AIs F2, workspace dev/meetings/SIMPLICITY.md §3; src/runtime/calls/live/gate.ts,
// gate-prompt.ts, gate-wiring.ts): one Luna answer {live, bids} for all listening agents. With the call floor off a bid
// brings its agent in exactly as today's pick did (pick = the bids' ids, why = the first bid's about); with a floor the
// bids go to it with the person's newest final the pass read – only for listening agents that may join – and nobody is
// brought in directly. The pass also runs when the voice finished an answer (only with a floor and listening agents;
// its live is not asked), one pass in flight per call, a waiting one dropped behind a newer moment; none in a 1:1. A name
// said never waits for a pass, and a pass a newer sentence overtook has no effect.
// Through the real hub, Bridge and floor: a bid waits while the lead speaks and comes in at its answerDone, which asks
// Luna once more; a pass that read less than the ear heard since is dropped by the floor. The person's taps on the
// queue (calls.floorTap): Let speak brings the agent in next, Not now takes it back; no floor, no tap.
// Owns: these assertions only. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gate, type GateAsk, type GateDecision } from '../../../../src/runtime/calls/live/gate.ts';
import { gateLine, type GateInput } from '../../../../src/runtime/calls/live/gate-prompt.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { floorOf } from '../../../../src/runtime/calls/live/live-wiring.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import { emptyFloor } from '../../../../src/runtime/calls/floor/arbiter.ts';
import type { CallCaptionLine, CallLiveState } from '../../../../src/shared/model/call-live.ts';
import type { CallRecord } from '../../../../src/shared/model/call.ts';
import { createLive, setLive } from '../../../../src/runtime/calls/live/live-wiring.ts';
import { HandlerTable } from '../../../../src/runtime/rpc/table.ts';
import { register as callsRing } from '../../../../src/runtime/rpc/handlers/calls-ring.ts';
import { agent } from '../../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../../rpc/s1-helpers.ts';
import { ClockTimers, FakeCallLog, VOICE, fakeSession, liveSetup } from '../live-fixture.ts';
import { FakeHub } from './fake-hub.ts';

const TEAM = [{ id: 'ag_oskar', name: 'Oskar' }, { id: 'ag_carla', name: 'Carla' }, { id: 'ag_greta', name: 'Greta' }, { id: 'ag_lina', name: 'Lina' }];
const VOICE_STATE = { engine: 'gpt-realtime', model: 'm', transport: 'webrtc', paid: 'api', mode: 'live', wordsSpoken: 0 } as const;

type Answer = (input: GateInput, index: number) => unknown | Promise<unknown>;

/** A Gate on a fake hub; `floor`: the call has one (its bids recorded), else floor mode off. */
function passSetup(options: { answer?: Answer; floor?: boolean; agents?: typeof TEAM; closedTo?: string[]; caption?: CallCaptionLine[]; amongPeople?: () => boolean } = {}) {
  let now = 1_000;
  const hub = new FakeHub(() => now);
  const team = options.agents ?? TEAM;
  const opened = hub.open({ callId: 'call_1', conversationId: 'ch_1', lead: team[0].id, agents: team });
  hub.calls.set('call_1', { ...opened, voice: { ...VOICE_STATE }, caption: options.caption ?? [], ...(options.floor ? { floor: emptyFloor() } : {}) });
  const asked: GateInput[] = [];
  const bids: Array<{ callId: string; bids: Array<{ agentId: string; about: string }>; heard: number }> = [];
  const gate = new Gate({
    hub,
    ask: (): GateAsk => async (input) => { asked.push(input); return options.answer ? options.answer(input, asked.length - 1) : { live: true, bids: [] }; },
    mayJoin: (_state, agentId) => (options.closedTo?.includes(agentId) ? 'not in this chat' : undefined),
    card: (state, agentId) => ({ agentId, name: state.agents.find((one) => one.agentId === agentId)?.name ?? agentId, role: 'helps', quests: [] }),
    ...(options.amongPeople ? { amongPeople: options.amongPeople } : {}),
    bids: (callId, given, heard) => bids.push({ callId, bids: given, heard }),
    clock: { now: () => now },
    timers: { set: () => 0, clear: () => undefined },
    log: { info: () => undefined },
  });
  return { hub, gate, asked, bids, advance: (ms: number) => { now += ms; } };
}

const TWO_BIDS = { live: false, bids: [{ agentId: 'Carla', about: 'die Posts von Freitag' }, { agentId: 'ag_greta', about: 'zwei Mails dazu' }] };

test('floor off: the bids are today\'s pick – the same answer brings them in by the gate, why = the first bid\'s about', async () => {
  const g = passSetup({ answer: () => TWO_BIDS });
  const decision = await g.gate.utterance('call_1', 'Wie laufen Posts und Mails?', 'person-mic');
  assert.deepEqual([decision?.by, decision?.pick, decision?.why, decision?.live], ['luna', ['ag_carla', 'ag_greta'], 'die Posts von Freitag', false]);
  assert.deepEqual(g.hub.roles, [
    { callId: 'call_1', agentId: 'ag_carla', role: 'in', by: 'gate', why: 'die Posts von Freitag' },
    { callId: 'call_1', agentId: 'ag_greta', role: 'in', by: 'gate', why: 'die Posts von Freitag' },
  ]);
  assert.deepEqual(g.hub.modes.at(-1), { callId: 'call_1', mode: 'quiet' }, 'live false: the voice listens, as today');
  assert.deepEqual(g.bids, [], 'no floor: nothing goes to it');
  assert.equal(g.hub.state('call_1')?.gate?.pending, false);
  assert.deepEqual(Object.keys(g.hub.state('call_1')!.gate!), ['pending'], 'the gate state is only "Luna is listening…"');
});

test('with a floor: the same answer becomes wishes – to the floor with the person\'s newest final read, nobody brought in; live as today', async () => {
  const caption: CallCaptionLine[] = [
    { at: 500, from: 'person', name: 'You', text: 'Hallo zusammen' },
    { at: 700, from: 'voice:ag_oskar', name: 'Oskar', text: 'Hallo!' },
    { at: 900, from: 'person', name: 'You', text: 'Wie laufen Posts und Mails?' },
  ];
  const g = passSetup({ floor: true, caption, answer: () => TWO_BIDS });
  const decision = await g.gate.utterance('call_1', 'Wie laufen Posts und Mails?', 'person-mic');
  assert.deepEqual(decision?.pick, []);
  assert.deepEqual(g.hub.roles, [], 'no setRole: the floor grants when it is open');
  assert.deepEqual(g.bids, [{ callId: 'call_1', heard: 900, bids: [{ agentId: 'ag_carla', about: 'die Posts von Freitag' }, { agentId: 'ag_greta', about: 'zwei Mails dazu' }] }]);
  assert.deepEqual(g.hub.modes.at(-1), { callId: 'call_1', mode: 'quiet' });
  assert.deepEqual(g.asked[0].lines, ['You: Hallo zusammen', 'Oskar: Hallo!'], 'the call\'s lines with names, without the sentence itself');
  assert.match(gateLine(g.asked[0]), /The person now says: "Wie laufen Posts und Mails\?"/);
});

test('bids reach the floor for every agent in the call or listening that may join', async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const g = passSetup({ floor: true, closedTo: ['ag_lina'], answer: async () => { await held; return { live: true, bids: [{ agentId: 'Carla', about: 'a' }, { agentId: 'Lina', about: 'b' }] }; } });
  const pending = g.gate.utterance('call_1', 'Was meint ihr?', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.hub.state('call_1')?.gate?.pending, true);
  g.hub.setRole('call_1', 'ag_carla', 'in', 'person'); // the person brought Carla in meanwhile
  release();
  await pending;
  assert.deepEqual(g.bids, [{ callId: 'call_1', heard: 0, bids: [{ agentId: 'ag_carla', about: 'a' }] }], 'Carla is in: she may still want to speak; Lina may not join');
  const off = passSetup({ closedTo: ['ag_lina'], answer: () => ({ live: true, bids: [{ agentId: 'Lina', about: 'b' }] }) });
  assert.deepEqual((await off.gate.utterance('call_1', 'Was meint ihr?', 'person-mic'))?.pick, [], 'floor off: the same rule as the pick');
});

test('a pass at answerDone: only with a floor and listening agents; it reads the lines and who answered, its live is not asked', async () => {
  const caption: CallCaptionLine[] = [
    { at: 900, from: 'person', name: 'You', text: 'Wann liefern wir?' },
    { at: 1_000, from: 'voice:ag_oskar', name: 'Oskar', text: 'Am Freitag.' },
  ];
  const g = passSetup({ floor: true, caption, answer: () => ({ live: false, bids: [{ agentId: 'Greta', about: 'Laut Mail der 22.' }] }) });
  const modes = g.hub.modes.length;
  const decision = await g.gate.answered('call_1', 'ag_oskar');
  assert.equal(g.asked.length, 1);
  assert.deepEqual([g.asked[0].utterance, g.asked[0].answered, g.asked[0].lines], ['', 'Oskar', ['You: Wann liefern wir?', 'Oskar: Am Freitag.']]);
  assert.match(gateLine(g.asked[0]), /Oskar has just finished answering/);
  assert.doesNotMatch(gateLine(g.asked[0]), /The person now says/);
  assert.deepEqual(g.bids, [{ callId: 'call_1', heard: 900, bids: [{ agentId: 'ag_greta', about: 'Laut Mail der 22.' }] }]);
  assert.equal(g.hub.modes.length, modes, 'live false after an answer does not quiet the voice');
  assert.deepEqual(decision?.bids?.map((bid) => bid.agentId), ['ag_greta']);
  const failed = passSetup({ floor: true, answer: () => 'nonsense' });
  await failed.gate.answered('call_1', 'ag_oskar');
  assert.deepEqual(failed.hub.modes, [], 'nor does a failed pass after an answer');

  const off = passSetup({ answer: () => TWO_BIDS });
  assert.equal(await off.gate.answered('call_1', 'ag_oskar'), undefined, 'floor off: no pass at answerDone – today\'s call');
  const one = passSetup({ agents: [TEAM[0]] });
  assert.equal(await one.gate.answered('call_1', 'ag_oskar'), undefined, 'a 1:1');
  assert.equal(await one.gate.utterance('call_1', 'Wann liefern wir?', 'person-mic'), undefined);
  const everyoneIn = passSetup({ floor: true, agents: TEAM.slice(0, 2) });
  everyoneIn.hub.setRole('call_1', 'ag_carla', 'in', 'person');
  assert.equal(await everyoneIn.gate.answered('call_1', 'ag_carla'), undefined, 'nobody besides the lead and the one who just answered');
  assert.equal(off.asked.length + one.asked.length + everyoneIn.asked.length, 0, 'no Luna');
  await everyoneIn.gate.answered('call_1', 'ag_oskar');
  assert.equal(everyoneIn.asked.length, 1, 'an agent that is in already may want to add something');
});

test('the voice leaves the people\'s meeting: no pass after an answer, and one that still runs then brings nobody in', async () => {
  let left = true;
  const g = passSetup({ floor: true, answer: () => TWO_BIDS, amongPeople: () => left });
  assert.equal(await g.gate.answered('call_1', 'ag_oskar'), undefined);
  assert.equal(g.asked.length, 0);
  left = false;
  assert.ok(await g.gate.answered('call_1', 'ag_oskar'), 'while it is in, the pass runs');
  assert.equal(g.bids.length, 1);
  for (const floor of [true, false]) {
    left = false;
    const late = passSetup({ floor, amongPeople: () => left, answer: () => { left = true; return TWO_BIDS; } });
    assert.equal(await late.gate.utterance('call_1', 'Wie laufen Posts und Mails?', 'person-mic'), undefined);
    assert.equal(late.asked.length, 1);
    assert.deepEqual([late.bids, late.hub.roles, late.hub.state('call_1')?.gate?.pending], [[], [], false], `floor: ${floor}`);
  }
});

test('one pass in flight: a waiting pass is dropped behind a newer moment – a sentence only behind a newer sentence', async () => {
  let release: () => void = () => {};
  const first = new Promise<void>((resolve) => { release = resolve; });
  const g = passSetup({ floor: true, answer: async (_input, index) => { if (index === 0) await first; return { live: true, bids: [] }; } });
  const running = g.gate.utterance('call_1', 'Eins', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  const answerDropped = g.gate.answered('call_1', 'ag_oskar'); // waits; a sentence comes behind it
  const sentence = g.gate.utterance('call_1', 'Zwei', 'person-mic');
  const answerKept = g.gate.answered('call_1', 'ag_oskar'); // the newest moment
  release();
  assert.equal(await running, undefined, 'a newer sentence overtook it: its answer has no effect');
  assert.equal(await answerDropped, undefined);
  assert.equal((await sentence)?.by, 'luna', 'an answer pass behind it does not drop a sentence');
  assert.equal((await answerKept)?.by, 'luna');
  assert.deepEqual(g.asked.map((input) => input.answered ?? input.utterance), ['Eins', 'Zwei', 'Oskar']);
});

test('a name said never waits for a model ask: with the pass after an answer unresolved, the named agent is addressed at once', async () => {
  let release: (answer: unknown) => void = () => {};
  const held = new Promise<unknown>((resolve) => { release = resolve; });
  const g = passSetup({ floor: true, answer: () => held });
  const after = g.gate.answered('call_1', 'ag_oskar');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.asked.length, 1, 'Luna is asked and has not answered');
  let named: GateDecision | undefined;
  void g.gate.utterance('call_1', 'Carla, wie läuft Instagram?', 'person-mic').then((decision) => { named = decision; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([named?.by, named?.addressed], ['name', ['ag_carla']], 'addressed while the ask is still in flight');
  assert.equal(g.hub.role('call_1', 'ag_carla'), 'in');
  release({ live: true, bids: [{ agentId: 'Greta', about: 'zu spät' }] });
  assert.equal(await after, undefined);
  assert.deepEqual(g.bids, [], 'the overtaken answer pass reaches no floor');
  assert.equal(g.hub.state('call_1')?.gate?.pending, false);
});

test('a model answer a newer sentence overtook has no effect: no quiet voice, nobody brought in', async () => {
  let release: (answer: unknown) => void = () => {};
  const held = new Promise<unknown>((resolve) => { release = resolve; });
  const g = passSetup({ answer: () => held });
  const older = g.gate.utterance('call_1', 'Wie laufen die Mails?', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  await g.gate.utterance('call_1', 'Carla, wie läuft Instagram?', 'person-mic');
  release({ live: false, bids: [{ agentId: 'Greta', about: 'zwei Mails' }] });
  assert.equal(await older, undefined);
  assert.deepEqual(g.hub.modes.at(-1), { callId: 'call_1', mode: 'live' }, 'the named sentence keeps the voice live');
  assert.equal(g.hub.role('call_1', 'ag_greta'), 'listening');
  assert.equal(g.hub.state('call_1')?.gate?.pending, false);
});

/** A group call through the real hub, Bridge, floor and wired Gate (Ava lead, Ben listening), Luna's answers scripted. */
function realCall(answers: Array<() => unknown | Promise<unknown>>) {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode: 'on' } } }) } as unknown as RuntimeServices['settings'];
  const entry = s.startCall();
  const said: string[] = [];
  const opener = (() => ({ open: () => {}, close: () => {}, say: async ({ input }: { input: string }) => {
    said.push(input);
    const answer = await (answers[said.length - 1] ?? (() => ({ live: true, bids: [] })))();
    return { text: JSON.stringify(answer) };
  } })) as unknown as ChatOpener;
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener });
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const role = (agentId: string) => entry.state.agents.find((agent) => agent.agentId === agentId)?.role;
  return { s, entry, sink, said, role, floor: floorOf(s.services)! };
}

test('real hub: Ben\'s wish waits while Ava speaks and comes in at her answerDone', async (t) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const c = realCall([async () => { await held; return { live: true, bids: [{ agentId: 'Ben', about: 'Laut Mail der 22.' }] }; }]);
  t.after(() => stopGate(c.s.services));
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  c.sink.answerStarted(); // the focus never waits for Luna (H2)
  release();
  await c.s.flush();
  assert.equal(c.said.length, 1);
  assert.deepEqual(c.entry.state.floor?.queue.map((bid) => [bid.agentId, bid.about]), [['ag_ben', 'Laut Mail der 22.']], 'Ben wants to speak');
  assert.equal(c.role('ag_ben'), 'listening', 'no grant while Ava speaks');
  c.sink.said('Am Freitag.', { words: 2 });
  c.sink.answerDone();
  await c.s.flush();
  assert.equal(c.role('ag_ben'), 'in', 'the floor granted him at her answerDone');
  assert.equal(c.entry.state.agents.find((agent) => agent.agentId === 'ag_ben')?.why, 'Laut Mail der 22.');
  assert.equal(c.entry.state.floor?.next?.agentId, 'ag_ben');
  assert.equal(c.said.length, 2, 'the pass at her answerDone ran');
  assert.equal(c.entry.state.gate?.pending, false);
});

test('real hub: a pass at answerDone while agents still listen, and a pass that read less than the ear heard since is dropped', async (t) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const c = realCall([
    () => ({ live: true, bids: [] }),
    async () => { await held; return { live: true, bids: [{ agentId: 'Ben', about: 'Zum Datum' }] }; },
  ]);
  t.after(() => stopGate(c.s.services));
  c.sink.heard('Wann liefern wir?', 'person-mic');
  await c.s.flush();
  c.sink.answerStarted();
  c.sink.said('Am Freitag.', { words: 2 });
  c.sink.answerDone();
  await c.s.flush();
  assert.equal(c.said.length, 2, 'a sentence, then Ava\'s answer');
  assert.match(c.said[1], /Ava has just finished answering/);
  assert.match(c.said[1], /Ava: Am Freitag\./);
  c.s.timers.advance(500);
  c.sink.heard('Nein, warte.', 'person-mic'); // the ear hears more while the answer pass runs
  release();
  await c.s.flush();
  assert.deepEqual(c.entry.state.floor?.queue, [], 'the answer pass read less than the newest final: dropped');
  assert.equal(c.entry.state.floor?.next, undefined);
  assert.equal(c.role('ag_ben'), 'listening');
  assert.equal(c.said.length, 3, 'the newer sentence got its own pass');
});

test('RPC calls.floorTap: Let speak brings a listening agent in next, Not now takes it back; unknown agent, no floor', async (t) => {
  for (const mode of ['on', 'off'] as const) {
    const table = new HandlerTable();
    callsRing(table);
    const f = rpcFixture({ table });
    t.after(f.cleanup);
    const settings = f.services.settings;
    f.services.settings = { ...settings, get: () => ({ ...settings.get(), calls: { floor: { mode } } }) } as typeof settings;
    f.org.add(agent('ag_ava', 'Ava'));
    f.org.add(agent('ag_ben', 'Ben'));
    const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: 'human', lead: 'ag_ava' }).id;
    const log = new FakeCallLog();
    const live = createLive(f.services, log, new ClockTimers(f.clock));
    setLive(f.services, live);
    t.after(() => live.stop());
    log.records.set('call_r', { id: 'call_r', startedAt: 0, participant: 'device:pc', name: 'Laptop', ring: { by: 'ag_ava', answeredAt: 0, until: 45_000 } } as unknown as CallRecord);
    log.start(chat, 'call_r');
    const owner = new TestClient(f.server, OWNER);
    if (mode === 'off') {
      assert.equal((await owner.request('calls.floorTap', { callId: 'call_r', op: 'grant', agentId: 'ag_ben' })).error?.code, 'conflict', 'no floor: no tap');
      continue;
    }
    assert.equal(live.hub.entry('call_r')?.state.agents.find((one) => one.agentId === 'ag_ben')?.role, 'listening');
    const granted = await owner.call<CallLiveState>('calls.floorTap', { callId: 'call_r', op: 'grant', agentId: 'ag_ben' });
    assert.equal(granted.floor?.next?.agentId, 'ag_ben');
    assert.equal(granted.agents.find((one) => one.agentId === 'ag_ben')?.role, 'in', 'brought in as the floor grants – by the gate path');
    const dismissed = await owner.call<CallLiveState>('calls.floorTap', { callId: 'call_r', op: 'dismiss', agentId: 'ag_ben' });
    assert.equal(dismissed.floor?.next, undefined);
    assert.equal(dismissed.agents.find((one) => one.agentId === 'ag_ben')?.role, 'listening', 'Not now on the next one: back to the background, its post is not spoken');
    assert.equal((await owner.request('calls.floorTap', { callId: 'call_r', op: 'grant', agentId: 'ag_nobody' })).error?.code, 'not_found');
    assert.equal((await owner.request('calls.floorTap', { callId: 'call_r', op: 'cut', agentId: 'ag_ben' })).error?.code, 'bad_request');
  }
});
