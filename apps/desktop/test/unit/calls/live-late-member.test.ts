// An agent that comes into a call's chat while the call runs (runtime/calls/live/roster.ts followMembers, start-scope.ts
// lateSeat / leadAfter): a room's voice adds its lead just after the call opened (21.12.2026) – that agent hears the call
// like a member at the start; one that leaves the chat goes out, and is no longer the agent the voice speaks as (roster.ts
// voiceAgent). The voices hear such a change once (never over a stop). And a call without an agent hands nothing to no
// one: '' is never an agent id – not in the roster, a wake or the call's summary.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import { mayJoin } from '../../../src/runtime/calls/live/calls-chat.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;

const roles = (s: Setup, callId: string) => s.hub.entry(callId)!.state.agents.map((agent) => [agent.agentId, agent.role]);

/** A chat without an agent (a room unless `room` is false) and a call running in it, with its call row (the summary goes there). */
function callWithoutAgent(s: Setup, callId: string, room = true) {
  const chat = s.chats.create({ title: 'Test', agentIds: [], createdBy: HUMAN_ID, ...(room ? { settings: { room: true } } : {}) }).id;
  const now = s.clock.now();
  const record = { id: callId, startedAt: now, participant: 'device:phone', name: 'Phone', pc: 'pc', lines: [] } as unknown as CallRecord;
  const row = s.chats.send({ conversationId: chat, body: 'Call', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call: record } });
  s.log.records.set(callId, record);
  s.log.start(chat, callId);
  const summary = () => callRecord(s.chats.message(row.id)!)?.summary;
  return { chat, entry: s.hub.entry(callId)!, summary };
}

/** Every agent id a wake was asked for, from now on. */
function wakesAsked(s: Setup): string[] {
  const asked: string[] = [];
  const wakes = s.services.wakes;
  const wake = wakes.wake.bind(wakes);
  wakes.wake = ((input: Parameters<typeof wake>[0]) => { asked.push(input.agentId); return wake(input); }) as typeof wakes.wake;
  return asked;
}

test('an agent added to a room just after its call started is in the call: it listens and leads, the voice hands work to it', async () => {
  const s = liveSetup();
  const asked = wakesAsked(s);
  const { chat, entry, summary } = callWithoutAgent(s, 'call_r');
  assert.deepEqual(roles(s, 'call_r'), []);
  assert.equal(entry.state.lead, '', 'nobody leads yet');
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_r', session, VOICE); // a shared voice that names no agent of its own, as a phone's

  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID, { quiet: true }); // as the voice's connect adds the room's lead
  assert.deepEqual(roles(s, 'call_r'), [['ag_ava', 'listening']], 'seated as a member at the start: in a room every agent listens');
  assert.equal(entry.state.lead, 'ag_ava', 'and the call has its lead');
  await s.flush();
  assert.ok(session.said.some((line) => line.startsWith('redirect: ')), 'the voice hears who is there now');

  sink.heard('Kannst du das Release bauen?', 'person-mic');
  sink.delegated('Bau das Release', 'next');
  await s.flush();
  const turn = s.executor.calls.find((call) => call.request.agentId === 'ag_ava');
  assert.ok(turn, 'the hand-over wakes the agent that came in');
  assert.match(turn.request.notes.map((item) => item.text).join('\n'), /Bau das Release/);
  assert.deepEqual(roles(s, 'call_r'), [['ag_ava', 'in']]);
  assert.deepEqual(asked.filter((id) => !id), [], 'no wake for no one');

  s.log.end(chat, 'call_r');
  await s.flush();
  assert.deepEqual(summary()?.in, ['Ava']);
});

test('a call without any agent hands nothing to no one: no \'\' in the roster, a wake or the summary', async () => {
  const s = liveSetup();
  const asked = wakesAsked(s);
  const { chat, entry, summary } = callWithoutAgent(s, 'call_e');
  const sink = s.hub.attachVoice('call_e', fakeSession(), VOICE);
  sink.heard('Hallo?', 'person-mic');
  sink.answerStarted();
  sink.said('Hallo, ich höre.', { words: 3 });
  sink.answerDone();
  sink.delegated('Bau das Release', 'next'); // the hand-over of 21.12.2026: it woke '' and wrote in: [''] to the summary
  await s.flush();
  assert.deepEqual(roles(s, 'call_e'), [], 'no agent \'\' in the roster');
  assert.deepEqual(asked, [], 'no wake for no one');
  assert.equal(await s.hub.parts!.toolCall(entry, 'pass_on', { mode: 'now', note: 'Bau das Release' }), 'Nothing passed on: no agent is in this call yet.');
  await s.flush();
  assert.equal(s.hub.speaker(entry), undefined);
  assert.deepEqual(roles(s, 'call_e'), []);
  assert.deepEqual(asked, []);
  assert.equal(s.executor.calls.length, 0);
  assert.ok(!s.chats.messages(chat, { limit: 20 }).some((message) => message.authorKind === 'agent'), 'no row by an agent nobody is');
  s.log.end(chat, 'call_e');
  await s.flush();
  assert.deepEqual(summary()?.in, []);
  assert.deepEqual(summary()?.listened, []);
});

test('a call of people only: the first agent added comes in and leads, the next listens; one that leaves goes out and the lead passes on', () => {
  const s = liveSetup();
  const { chat, entry } = callWithoutAgent(s, 'call_g', false);
  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID);
  assert.deepEqual(roles(s, 'call_g'), [['ag_ava', 'in']]);
  assert.equal(entry.state.lead, 'ag_ava');
  s.chats.setMembers(chat, { add: ['ag_ben'] }, HUMAN_ID);
  assert.deepEqual(roles(s, 'call_g'), [['ag_ava', 'in'], ['ag_ben', 'listening']]);
  s.chats.setMembers(chat, { remove: ['ag_ava'] }, HUMAN_ID);
  assert.deepEqual(roles(s, 'call_g'), [['ag_ava', 'out'], ['ag_ben', 'in']], 'the lead left: the one still there comes in, as it would have at the start');
  assert.equal(entry.state.lead, 'ag_ben');
  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID);
  assert.deepEqual(roles(s, 'call_g'), [['ag_ava', 'listening'], ['ag_ben', 'in']], 'back in the chat: back in the call');
});

test('a call that started with agents: a newcomer listens, a member that leaves goes out; the lead stays', () => {
  const s = liveSetup();
  s.org.add({ ...s.org.require('ag_ben'), id: 'ag_cid', name: 'Cid' });
  const entry = s.startCall();
  s.chats.setMembers(s.call, { add: ['ag_cid'] }, HUMAN_ID);
  assert.deepEqual(entry.state.agents.map((agent) => [agent.name, agent.role]), [['Ava', 'in'], ['Ben', 'listening'], ['Cid', 'listening']]);
  s.chats.setMembers(s.call, { remove: ['ag_ben'] }, HUMAN_ID);
  assert.deepEqual(entry.state.agents.map((agent) => [agent.name, agent.role]), [['Ava', 'in'], ['Ben', 'out'], ['Cid', 'listening']]);
  assert.equal(entry.state.lead, 'ag_ava');
});

/** The whole briefs a voice got (live-wiring.ts roles: one redirect per voice). */
const briefsOf = (session: ReturnType<typeof fakeSession>) => session.said.filter((line) => line.startsWith('redirect: '));
const selfOf = (s: Setup, callId: string, as?: string) => s.hub.brief(callId, undefined, as)?.find((section) => section.name === 'self')?.text;

test('the voice\'s own agent leaves the chat: the voice speaks for the new lead, a hand-over never brings the one that left back in', async () => {
  const s = liveSetup();
  const asked = wakesAsked(s);
  const entry = s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), { ...VOICE, agentId: 'ag_ava' }); // a device's own realtime session: the voice is Ava
  assert.equal(s.hub.speaker(entry), 'ag_ava');
  assert.equal(selfOf(s, 'call_1'), selfOf(s, 'call_1', 'ag_ava'));

  s.chats.setMembers(s.call, { remove: ['ag_ava'] }, HUMAN_ID);
  await s.flush();
  assert.deepEqual(roles(s, 'call_1'), [['ag_ava', 'out'], ['ag_ben', 'in']]);
  assert.equal(entry.state.lead, 'ag_ben');
  assert.equal(s.hub.speaker(entry), 'ag_ben', 'the voice speaks for the lead now');
  assert.equal(selfOf(s, 'call_1'), selfOf(s, 'call_1', 'ag_ben'), 'its brief\'s "I" is the lead, not the one that left');
  assert.notEqual(selfOf(s, 'call_1'), selfOf(s, 'call_1', 'ag_ava'));

  sink.heard('Bau das Release', 'person-mic');
  sink.delegated('Bau das Release', 'next');
  await s.flush();
  assert.ok(s.executor.calls.some((call) => call.request.agentId === 'ag_ben'), 'the hand-over goes to the lead');
  assert.ok(!asked.includes('ag_ava'), 'no wake of the agent that left');
  assert.deepEqual(roles(s, 'call_1'), [['ag_ava', 'out'], ['ag_ben', 'in']], 'and it stays out');
});

test('the last agent leaves a room\'s call: nobody leads, the voice speaks for no one and hands nothing to anyone', async () => {
  const s = liveSetup();
  const asked = wakesAsked(s);
  const { chat, entry } = callWithoutAgent(s, 'call_l');
  const sink = s.hub.attachVoice('call_l', fakeSession(), { ...VOICE, agentId: 'ag_ava' });
  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID, { quiet: true });
  assert.equal(entry.state.lead, 'ag_ava');
  s.chats.setMembers(chat, { remove: ['ag_ava'] }, HUMAN_ID, { quiet: true });
  await s.flush();
  assert.equal(entry.state.lead, '', 'nobody leads');
  assert.deepEqual(roles(s, 'call_l'), [['ag_ava', 'out']]);
  assert.equal(s.hub.speaker(entry), undefined);
  assert.ok(selfOf(s, 'call_l') !== undefined, 'the voice still has its brief');
  sink.heard('Bau das Release', 'person-mic');
  sink.delegated('Bau das Release', 'next');
  await s.flush();
  assert.deepEqual(asked, [], 'no wake for anyone');
  assert.equal(s.executor.calls.length, 0);
  assert.deepEqual(roles(s, 'call_l'), [['ag_ava', 'out']]);
});

test('a pick call lets nobody else in: an agent added to its chat meanwhile stays out', () => {
  const s = liveSetup();
  s.org.add({ ...s.org.require('ag_ben'), id: 'ag_cid', name: 'Cid' });
  const entry = s.startCall();
  s.hub.configure('call_1', { scope: 'pick', lead: 'ag_ava', roles: { ag_ava: 'in', ag_ben: 'out' } });
  s.chats.setMembers(s.call, { add: ['ag_cid'] }, HUMAN_ID);
  assert.deepEqual(entry.state.agents.map((agent) => [agent.name, agent.role]), [['Ava', 'in'], ['Ben', 'out'], ['Cid', 'out']]);
  assert.equal(entry.state.lead, 'ag_ava');
});

test('the lead leaves a room\'s call: the next one leads and keeps listening, as every member of a room does', () => {
  const s = liveSetup();
  const { chat, entry } = callWithoutAgent(s, 'call_m');
  s.chats.setMembers(chat, { add: ['ag_ava', 'ag_ben'] }, HUMAN_ID, { quiet: true });
  assert.deepEqual(roles(s, 'call_m'), [['ag_ava', 'listening'], ['ag_ben', 'listening']]);
  assert.equal(entry.state.lead, 'ag_ava');
  s.chats.setMembers(chat, { remove: ['ag_ava'] }, HUMAN_ID, { quiet: true });
  assert.deepEqual(roles(s, 'call_m'), [['ag_ava', 'out'], ['ag_ben', 'listening']]);
  assert.equal(entry.state.lead, 'ag_ben');
});

test('the reason of a seat the chat changed shows on screen: by "chat", not the call\'s start', () => {
  const s = liveSetup();
  const { chat, entry } = callWithoutAgent(s, 'call_w', false);
  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID);
  assert.deepEqual(entry.state.agents.map((agent) => [agent.by, agent.why]), [['chat', 'joined the chat during the call']]);
});

test('a member change during a stop sends no brief over the stop\'s rule; the resume briefs every voice with it', async () => {
  const s = liveSetup();
  s.org.add({ ...s.org.require('ag_ben'), id: 'ag_cid', name: 'Cid' });
  const entry = s.startCall();
  const session = fakeSession();
  s.hub.attachVoice('call_1', session, VOICE);
  s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' }); // Ava works: the stop holds her
  await s.flush();
  await s.stops.stop(entry, 'button');
  assert.ok(entry.state.stop, 'stopped');
  session.said.length = 0;
  s.chats.setMembers(s.call, { add: ['ag_cid'] }, HUMAN_ID);
  await s.flush();
  assert.deepEqual(roles(s, 'call_1'), [['ag_ava', 'in'], ['ag_ben', 'listening'], ['ag_cid', 'listening']]);
  assert.deepEqual(briefsOf(session), [], 'the stop\'s rule stands');
  s.stops.resume(entry, 'button');
  assert.equal(briefsOf(session).length, 1, 'the resume briefs the voice again');
  await s.flush();
  assert.equal(briefsOf(session).length, 1, 'and nothing after it');
});

test('an agent brought in from outside a room joins its chat and comes in with one brief to the voice, not two', async () => {
  const s = liveSetup();
  s.org.add({ ...s.org.require('ag_ben'), id: 'ag_cid', name: 'Cid' });
  const { chat, entry } = callWithoutAgent(s, 'call_o');
  const session = fakeSession();
  s.hub.attachVoice('call_o', session, VOICE);
  s.chats.setMembers(chat, { add: ['ag_ava'] }, HUMAN_ID, { quiet: true });
  await s.flush();
  session.said.length = 0;
  // as calls.role and call.invite do: mayJoin adds it to the room, then the caller sets it in
  assert.equal(mayJoin(s.services, entry.state, 'ag_cid', 'person'), undefined);
  s.hub.setRole('call_o', 'ag_cid', 'in', 'person', 'you asked');
  await s.flush();
  assert.deepEqual(roles(s, 'call_o'), [['ag_ava', 'listening'], ['ag_cid', 'in']]);
  assert.equal(briefsOf(session).length, 1, 'one whole brief');
  assert.match(briefsOf(session)[0], /Cid/);
  // the person adds one in the chat itself: the roster's own brief, once
  s.chats.setMembers(chat, { add: ['ag_ben'] }, HUMAN_ID, { quiet: true });
  await s.flush();
  assert.equal(briefsOf(session).length, 2);
});
