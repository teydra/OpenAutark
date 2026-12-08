// Calling "everyone" (Calls rebuilt, DESIGN 07.12.2026 §2.3, §5.6; src/runtime/rpc/handlers/calls.ts calls.start with
// scope, runtime/calls/live/start-scope.ts, calls-chat.ts, gate-wiring.ts) through the real RPC, call rows, talker and
// Gate wiring, with a hub in memory:
//   (a) a system call with 12 agents starts with only the lead in and 11 listening; a sentence brings in at most the two
//       agents Luna picks, even when Luna names four – one Luna ask per sentence, one Luna conversation per call;
//   (d) the 11 background agents cost nothing: no wake, no turn, no voice session – the call has one voice (the lead's).
// Also: the call lives in the standing "Calls" chat, created once and reused; an agent becomes a member when it turns in;
// a pick of agents outside the chat lives there too, with nobody listening (no Gate); an answered ring starts with the
// ringing agent and the agents of its ring in.
// Owns: these assertions only. Never: a real model, a real voice engine or P2's hub.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import type { CallLiveState } from '../../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { CALLS_CHAT_TITLE, isCallsChat } from '../../../../src/runtime/calls/live/calls-chat.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { useCallHub } from '../../../../src/runtime/calls/live/hub-of.ts';
import { ringRoles } from '../../../../src/runtime/calls/live/start-scope.ts';
import { createCalls, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../../src/runtime/rpc/handlers/calls.ts';
import { register as callsRing } from '../../../../src/runtime/rpc/handlers/calls-ring.ts';
import { agent } from '../../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table, settle } from '../../rpc/s1-helpers.ts';
import { fakeVoice } from '../voice-fake.ts';
import { FakeHub } from './fake-hub.ts';

const NAMES = ['Markus', 'Oskar', 'Carla', 'Greta', 'Hugo', 'Lina', 'Ben', 'Mia', 'Ida', 'Tobias', 'Theo', 'Ava'];
const id = (name: string) => `ag_${name.toLowerCase()}`;

function setup(t: { after(fn: () => void): void }, luna: (input: string, index: number) => string = () => '{"live":true,"bids":[]}') {
  const table = s1Table();
  calls(table);
  callsRing(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  for (const [index, name] of NAMES.entries()) f.org.add(agent(id(name), name, index === 0 ? { template: 'manager', role: 'Personal manager' } : { managerId: id('Markus'), role: `${name}'s area` }));
  const hub = new FakeHub(() => f.clock.now());
  for (const name of NAMES) hub.names.set(id(name), name);
  useCallHub(f.services, hub);
  const voice = fakeVoice(() => '');
  const parts = createCalls(f.services as RuntimeServices, { voice: voice.opener });
  t.after(() => stopCalls(f.services));
  // the hub opens a call's state with the row (P2: lead in, the chat's other agents listening)
  parts.log.onStart((conversationId, callId) => {
    const members = f.chats.members(conversationId).filter((member) => member.kind === 'agent' && member.leftAt === undefined).map((member) => member.memberId);
    hub.open({ callId, conversationId, lead: members[0], agents: members.map((one) => ({ id: one, name: f.org.get(one)?.name ?? one })) });
  });
  const lunaFake = fakeVoice(luna);
  stopGate(f.services);
  wireGate(f.services, parts, { opener: lunaFake.opener });
  const owner = new TestClient(f.server, OWNER);
  return { ...f, hub, voice, luna: lunaFake, parts, owner };
}

const until = async (check: () => boolean) => { for (let i = 0; i < 50 && !check(); i += 1) await settle(); };

test('proof (a)+(d): "Call everyone" with 12 agents – the lead in, 11 listening; a sentence brings in at most Luna\'s two; the background costs nothing', async (t) => {
  const f = setup(t, (_input, index) => index === 0 ? '{"live":true,"bids":[{"agentId":"Carla","about":"posts and mails"},{"agentId":"Greta","about":""},{"agentId":"Hugo","about":""},{"agentId":"Lina","about":""}]}' : '{"live":true,"bids":[]}');
  const home = f.chats.create({ agentIds: [id('Oskar')], createdBy: HUMAN_ID });
  const started = await f.owner.call<{ callId: string; live?: CallLiveState }>('calls.start', { conversationId: home.id, scope: { kind: 'system' } });
  const live = started.live!;
  assert.ok(live, 'the live state comes back with the start');
  assert.notEqual(live.conversationId, home.id, 'a system call lives in the standing chat');
  assert.equal(f.chats.get(live.conversationId)?.title, CALLS_CHAT_TITLE);
  assert.equal(isCallsChat(f.services, live.conversationId), true);
  assert.deepEqual([live.scope, live.lead], ['system', id('Markus')], 'the personal manager leads as switchboard');
  assert.deepEqual(live.agents.filter((one) => one.role === 'in').map((one) => one.agentId), [id('Markus')]);
  assert.equal(live.agents.filter((one) => one.role === 'listening').length, 11);

  f.hub.say(started.callId, 'Wie stehen unsere Posts und die Mails?');
  await until(() => f.hub.inAgents(started.callId).length > 1);
  const after = f.hub.state(started.callId)!;
  assert.deepEqual(after.agents.filter((one) => one.by === 'gate').map((one) => one.agentId), [id('Carla'), id('Greta')], 'Luna named four, two come in');
  assert.deepEqual(f.hub.inAgents(started.callId).sort(), [id('Carla'), id('Markus'), id('Greta')].sort());
  assert.equal(after.agents.filter((one) => one.role === 'listening').length, 9);
  assert.equal(f.luna.inputs.length, 1, 'one Luna ask for the sentence');
  assert.deepEqual(f.luna.opens.map((open) => open.purpose), ['call gate'], 'one Luna conversation for the call');

  f.hub.say(started.callId, 'Gut, danke.');
  await until(() => f.luna.inputs.length === 2);
  await settle();
  assert.equal(f.luna.inputs.length, 2, 'one more sentence, one more ask – not one per agent');

  // (d) the background costs nothing
  const listening = f.hub.state(started.callId)!.agents.filter((one) => one.role === 'listening').map((one) => one.agentId);
  assert.equal(listening.length, 9);
  const woken = f.wakeRows().map((row) => row.agent_id);
  assert.deepEqual(woken.filter((agentId) => listening.includes(agentId)), [], 'no wake for a listening agent');
  assert.deepEqual(f.urgent.filter((one) => listening.includes(one.agentId)), [], 'no urgent turn for a listening agent');
  assert.deepEqual(f.hub.sessions, [], 'no voice session per agent');
  assert.equal(f.voice.opens.length, 1, 'one voice for the call – the lead\'s');
  const members = f.chats.members(live.conversationId).filter((member) => member.kind === 'agent' && member.leftAt === undefined).map((member) => member.memberId).sort();
  assert.deepEqual(members, [id('Carla'), id('Markus'), id('Greta')].sort(), 'in agents became members of the Calls chat; listening ones did not');

  // the standing chat is reused
  await f.owner.call('calls.end', { callId: started.callId });
  const again = await f.owner.call<{ callId: string; live?: CallLiveState }>('calls.start', { conversationId: home.id, scope: { kind: 'system' } });
  assert.equal(again.live?.conversationId, live.conversationId, 'the same Calls chat');
  assert.equal(f.chats.list().filter((chat) => chat.title === CALLS_CHAT_TITLE).length, 1);
});

test('a pick call: picked agents in (the first leads), nobody listening, no Gate; in this chat when all are members, else in "Calls"', async (t) => {
  const f = setup(t);
  const home = f.chats.create({ agentIds: [id('Oskar'), id('Carla'), id('Greta')], createdBy: HUMAN_ID, lead: id('Oskar') });
  const here = await f.owner.call<{ callId: string; live?: CallLiveState }>('calls.start', { conversationId: home.id, scope: { kind: 'pick', members: [id('Carla'), id('Greta')] } });
  assert.equal(here.live?.conversationId, home.id);
  assert.deepEqual([here.live?.scope, here.live?.lead], ['pick', id('Carla')]);
  assert.deepEqual(f.hub.inAgents(here.callId), [id('Carla'), id('Greta')]);
  assert.equal(f.hub.role(here.callId, id('Oskar')), 'out', 'the chat\'s other agent is not part of a pick call');
  f.hub.say(here.callId, 'Was meint ihr?');
  await settle();
  assert.equal(f.luna.inputs.length, 0, 'no listening agents: no Gate');
  await f.owner.call('calls.end', { callId: here.callId });

  const beyond = await f.owner.call<{ callId: string; live?: CallLiveState }>('calls.start', { conversationId: home.id, scope: { kind: 'pick', members: [id('Hugo')] } });
  assert.notEqual(beyond.live?.conversationId, home.id);
  assert.equal(isCallsChat(f.services, beyond.live!.conversationId), true, 'Hugo is not in this chat: the call lives in "Calls"');
  assert.deepEqual(f.hub.inAgents(beyond.callId), [id('Hugo')]);
  await assert.rejects(f.owner.call('calls.start', { conversationId: home.id, scope: { kind: 'pick', members: [] } }), /members/);
});

test('an answered ring starts with the ringing agent and its ring\'s agents in', () => {
  assert.deepEqual(ringRoles({ ring: { by: 'ag_ava', why: 'x', until: 1, also: ['ag_ben'] }, agents: ['ag_ava', 'ag_mia'] }), { lead: 'ag_ava', roles: { ag_ava: 'in', ag_ben: 'in', ag_mia: 'in' } });
  assert.equal(ringRoles({ agents: ['ag_ava'] }), undefined, 'not a ring');
});
