// The floor decides who speaks, through the free voice (12.12.2026, after Sara's run on 0.3.54: 0 of 3 picks and 6 of 10
// bids made the agent speak; several named got one answer; agents spoke with no bid): the real hub, floor, gate and
// talker on a team call of three, with a scripted voice that tags whoever it likes and a scripted Luna.
// Owns: these assertions only. Never: a real model, a device.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CallTalker } from '../../../../src/runtime/calls/talker.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { createLive, setLive } from '../../../../src/runtime/calls/live/live-wiring.ts';
import { namedAgents } from '../../../../src/runtime/calls/live/names.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { register as callsVoice } from '../../../../src/runtime/rpc/handlers/calls-voice.ts';
import { HandlerTable } from '../../../../src/runtime/rpc/table.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallRecord } from '../../../../src/shared/model/call.ts';
import { agent } from '../../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../../rpc/s1-helpers.ts';
import { ClockTimers, FakeCallLog, liveSetup } from '../live-fixture.ts';
import { fakeVoice } from '../voice-fake.ts';

const AVA = 'ag_ava';
const BEN = 'ag_ben';
const CARA = 'ag_cara';
type Luna = (input: string) => { live: boolean; bids: Array<{ agentId: string; about: string }> };
const NOBODY: Luna = () => ({ live: true, bids: [] });
const caraBids: Luna = (input) => ({ live: true, bids: input.includes('The person now says') ? [{ agentId: 'Cara', about: 'the date in the mail' }] : [] });
const settled = async () => { for (let round = 0; round < 8; round++) await new Promise<void>((resolve) => setTimeout(resolve, 3)); };

/** A call of Ava (lead), Ben and Cara. The voice always tags Ben, whoever it was asked to speak as. */
function room(t: { after(fn: () => void): void }, luna: Luna = NOBODY, words = 'Am Freitag.') {
  const s = liveSetup();
  s.live.stop();
  s.org.add(agent(CARA, 'Cara'));
  Object.assign(s.services, {
    secrets: { redact: (text: string) => text },
    settings: { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode: 'on' } }, voice: {} }) },
  });
  const chat = s.chats.create({ agentIds: [AVA, BEN, CARA], createdBy: 'human', title: 'Round', lead: AVA }).id;
  const log = new FakeCallLog();
  const timers = new ClockTimers(s.clock);
  const voice = fakeVoice(() => `<as name="Ben">${words}`);
  const talker = new CallTalker({ services: () => s.services, voice: voice.opener, calls: Object.assign(log, { join: () => {} }) });
  const live = createLive(s.services, log, timers, () => false, undefined, talker);
  setLive(s.services, live);
  const asked: string[] = [];
  const opener = (() => ({ open: () => {}, close: () => {}, say: async ({ input }: { input: string }) => { asked.push(input); return { text: JSON.stringify(luna(input)) }; } })) as unknown as ChatOpener;
  wireGate(s.services as RuntimeServices, { log } as unknown as CallParts, { opener });
  t.after(() => { stopGate(s.services); talker.stop(); live.stop(); });
  log.records.set('call_1', { id: 'call_1', startedAt: s.clock.now(), participant: 'device:pc', name: 'PC', pc: 'pc', ring: { by: AVA, answeredAt: s.clock.now(), until: s.clock.now() + 45_000 }, agents: [AVA] } as unknown as CallRecord);
  log.start(chat, 'call_1');
  const say = async (body: string) => {
    s.clock.set(s.clock.now() + 1_000);
    talker.heard(s.chats.send({ conversationId: chat, body, authorId: 'human', authorKind: 'human', silent: true, speech: { source: 'endpoint', live: true }, meta: { call: { id: 'call_1', participant: 'device:pc', name: 'PC' } } }));
    await settled();
  };
  const spoken = () => s.chats.messages(chat, { limit: 50 }).filter((message) => message.meta.call?.voice === 'talker').map((message) => message.authorId);
  /** Time passes: what the device had to read is read, what waits has its moment. */
  const pass = async (ms: number) => { timers.advance(ms); await settled(); };
  const fullTurns = (agentId: string) => s.executor.calls.filter((call) => call.request.agentId === agentId).length;
  const floor = () => live.hub.entry('call_1')!.state.floor!;
  return { say, spoken, pass, fullTurns, floor, voice, asked, live };
}

test('a name picks: exactly that agent speaks, whatever the voice tags', async (t) => {
  const r = room(t);
  await r.say('Cara, wann liefern wir?');
  await r.pass(60_000);
  assert.deepEqual(r.spoken(), [CARA]);
  assert.match(r.voice.inputs[0], /Cara speaks now/);
});

test('an agent speaks only by pick, bid or name: a line for nobody is the lead\'s', async (t) => {
  const r = room(t);
  await r.say('Wer macht das eigentlich?');
  await r.pass(60_000);
  assert.deepEqual(r.spoken(), [AVA]);
});

test('a bid makes the bidder speak once the one before is heard – one answer, no full turn beside it', async (t) => {
  const r = room(t, caraBids);
  await r.say('Wann liefern wir?');
  assert.deepEqual(r.spoken(), [AVA], 'Cara waits while Ava is read');
  assert.deepEqual(r.floor().queue.map((bid) => bid.agentId), [CARA]);
  await r.pass(4_000);
  assert.deepEqual(r.spoken(), [AVA, CARA]);
  assert.match(r.voice.inputs[1], /Cara asked to speak – to add: the date in the mail/);
  await r.pass(60_000);
  assert.deepEqual(r.spoken(), [AVA, CARA], 'once for one bid');
  assert.equal(r.fullTurns(CARA), 0, 'the free voice says it: a woken turn would say it twice');
});

test('all named agents answer one after another, each once, in the order said', async (t) => {
  const r = room(t);
  await r.say('Ben und Cara, was meint ihr beide?');
  assert.deepEqual(r.spoken(), [BEN]);
  await r.pass(4_000);
  assert.deepEqual(r.spoken(), [BEN, CARA]);
  assert.match(r.voice.inputs[1], /the person asked for Cara by name/);
  await r.pass(60_000);
  assert.deepEqual(r.spoken(), [BEN, CARA]);
});

test('a waiting bid does not die while another is still speaking', async (t) => {
  const r = room(t, caraBids, Array.from({ length: 60 }, () => 'ja').join(' '));
  await r.say('Wann liefern wir?');
  await r.pass(25_000); // longer than a bid lives on a free floor
  assert.deepEqual(r.floor().queue.map((bid) => bid.agentId), [CARA], 'still waiting');
  await r.pass(15_000);
  assert.deepEqual(r.spoken(), [AVA, CARA]);
});

test('the person speaks on: the waiting bid is put to Luna again – kept it speaks, left out it goes', async (t) => {
  for (const keep of [true, false]) {
    const bidsFor = (input: string) => input.includes('The person now says: "Wann liefern') || (keep && input.includes('The person now says: "Und der Preis?"'));
    const r = room(t, (input) => ({ live: true, bids: bidsFor(input) ? [{ agentId: 'Cara', about: 'the date' }] : [] }), Array.from({ length: 30 }, () => 'ja').join(' '));
    await r.say('Wann liefern wir?');
    await r.say('Und der Preis?');
    const second = r.asked.find((input) => input.includes('The person now says: "Und der Preis?"'))!;
    assert.match(second, /Waiting to speak since before this sentence: ag_cara \(the date\)/);
    await r.pass(60_000);
    await r.pass(60_000);
    assert.deepEqual(r.spoken(), keep ? [AVA, AVA, CARA] : [AVA, AVA]);
    assert.deepEqual(r.floor().queue, []);
  }
});

test('names as speech-to-text writes them', () => {
  const team = [{ id: 'ag_clara', name: 'Clara' }, { id: 'ag_boris', name: 'Boris' }, { id: 'ag_dora', name: 'Dora' }];
  assert.deepEqual(namedAgents('Klara, was meinst du?', team), ['ag_clara']);
  assert.deepEqual(namedAgents('Burris und Klara, was denkt ihr?', team), ['ag_boris', 'ag_clara']);
  assert.deepEqual(namedAgents('Das Büro ist klar, klaro, Klasse, das klappt, die Daten sind bereits da, der Bonus auch.', team), []);
});

test('the device says it has read the line: the next one does not wait for the estimate', async (t) => {
  const table = new HandlerTable();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const settings = f.services.settings;
  f.services.settings = { ...settings, get: () => ({ ...settings.get(), calls: { floor: { mode: 'on' } } }) } as typeof settings;
  f.org.add(agent(AVA, 'Ava'));
  f.org.add(agent(BEN, 'Ben'));
  const chat = f.chats.create({ agentIds: [AVA, BEN], createdBy: 'human', lead: AVA }).id;
  const log = new FakeCallLog();
  const live = createLive(f.services, log, new ClockTimers(f.clock), () => false);
  setLive(f.services, live);
  t.after(() => live.stop());
  log.records.set('call_r', { id: 'call_r', startedAt: 0, participant: 'device:pc', name: 'PC', ring: { by: AVA, answeredAt: 0, until: 45_000 } } as unknown as CallRecord);
  log.start(chat, 'call_r');
  const speaking = () => live.hub.entry('call_r')!.state.agents.find((one) => one.speaking)?.agentId;
  live.hub.floor!.voiceStarts('call_r', AVA, 45_000);
  live.hub.floor!.voiceSaid('call_r', AVA, 'msg_line', 20);
  assert.equal(speaking(), AVA);
  const owner = new TestClient(f.server, OWNER);
  const read = (messageId: string) => owner.call('calls.voiceEvents', { callId: 'call_r', events: [{ type: 'autark.read_out', messageId }] });
  await read('msg_other');
  assert.equal(speaking(), AVA, 'another line');
  await read('msg_line');
  assert.equal(speaking(), undefined);
});
