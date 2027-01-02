// Chat membership and admission to a live meeting are separate. Exercise the roster, voice and role paths
// on the same live hub, including roles restored from the call row. No provider, device or real account.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { chatAgents, mayJoin } from '../../../src/runtime/calls/live/calls-chat.ts';
import { joinVoiceAgent, otherAgents, realtimeAgent } from '../../../src/runtime/calls/realtime/setup.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { voiceAgentOf } from '../../../src/runtime/calls/voice/voice-setup.ts';
import { fakeSession, liveSetup, VOICE } from './live-fixture.ts';

const ava = 'ag_ava';
const ben = 'ag_ben';
const callId = 'call_room';

function room(agentIds: string[], restricted = false) {
  const s = liveSetup();
  const chat = s.chats.create({ title: 'Meeting', createdBy: HUMAN_ID, agentIds, settings: restricted ? { meeting: 'restricted' } : { room: true, roomEntry: 'ask' } });
  const role = (id: string) => s.hub.state(callId)?.agents.find((agent) => agent.agentId === id)?.role;
  const grant = (id: string) => grantRoom(s.services, chat.id, callId, 'agent', id);
  return { ...s, id: chat.id, role, grant };
}

test('a restricted meeting opens with no unapproved member, even a caller, a restored speaker or an explicit pick', async () => {
  const s = room([ava, ben], true);
  const now = s.clock.now();
  s.log.records.set(callId, { id: callId, startedAt: now, participant: 'device:pc', name: 'Laptop', lines: [],
    present: [ava], agents: [ben], ring: { by: ava, answeredAt: now, until: now + 45_000, why: 'Review' } });
  s.log.start(s.id, callId);
  const entry = s.hub.entry(callId)!;
  assert.deepEqual([entry.state.lead, s.role(ava), s.role(ben)], ['', 'out', 'out']);
  s.hub.configure(callId, { scope: 'pick', lead: ava, roles: { [ava]: 'in', [ben]: 'listening' } });
  assert.equal(s.hub.speaker(entry), undefined);
  assert.equal(mayJoin(s.services, entry.state, ava, 'agent:ag_ava', 'knocking'), undefined);
  s.hub.setRole(callId, ava, 'knocking', 'agent:ag_ava');
  for (const by of ['gate', 'person', 'agent:ag_ava'] as const) {
    assert.match(mayJoin(s.services, entry.state, ava, by) ?? '', /approval/);
    s.hub.setRole(callId, ava, 'in', by);
    s.hub.setRole(callId, ben, 'listening', by);
  }
  assert.match(await s.hub.parts!.toolCall(entry, 'bring_in', { agent: 'Ava' }), /approval/);
  assert.deepEqual([entry.state.lead, s.role(ava), s.role(ben)], ['', 'knocking', 'out']);
  assert.equal(entry.inEver.size + entry.listened.size, 0);
  assert.deepEqual(s.hub.callsOf(ava), []);
  assert.deepEqual(s.hub.callsOf(ben), []);
  s.grant(ava);
  assert.equal(mayJoin(s.services, entry.state, ava, 'gate'), undefined);
  s.hub.setRole(callId, ava, 'in', 'gate');
  assert.equal(s.hub.speaker(entry), ava);
  assert.equal(s.role(ben), 'out');
});

test('a company room set to ask: neither a knock nor an attempted invitation adds a member; a late member cannot lead or hear', () => {
  const s = room([]);
  s.log.start(s.id, callId);
  const entry = s.hub.entry(callId)!;
  assert.equal(mayJoin(s.services, entry.state, ava, 'agent:ag_ava', 'knocking'), undefined);
  assert.match(mayJoin(s.services, entry.state, ava, 'person') ?? '', /approval/);
  assert.match(mayJoin(s.services, entry.state, ava, 'gate', 'listening') ?? '', /approval/);
  assert.throws(() => joinVoiceAgent(s.services, s.id, ava, callId), /approval/);
  assert.throws(() => voiceAgentOf(s.services, s.id, undefined, callId), /No agent in this chat/);
  assert.deepEqual(chatAgents(s.services, s.id), []);
  s.chats.setMembers(s.id, { add: [ben] }, HUMAN_ID);
  assert.deepEqual([s.role(ben), entry.state.lead, entry.listened.size], ['out', '', 0]);
  s.grant(ava);
  assert.match(mayJoin(s.services, { conversationId: s.id }, ava, 'gate') ?? '', /approval/);
  assert.match(mayJoin(s.services, { conversationId: s.id, callId: 'other' }, ava, 'gate') ?? '', /approval/);
  assert.equal(mayJoin(s.services, entry.state, ava, 'person'), undefined);
  assert.deepEqual([s.role(ava), entry.state.lead], ['listening', ava]);
  assert.equal(s.role(ben), 'out');
});

test('voice selection and attachment use the exact call grant, including an agent’s own mouth', () => {
  const s = room([ava, ben]);
  s.grant(ben);
  s.log.start(s.id, callId);
  assert.deepEqual([s.hub.state(callId)?.lead, s.role(ava), s.role(ben)], ['', 'out', 'out'], 'a grant alone seats nobody');
  assert.throws(() => voiceAgentOf(s.services, s.id, ben, callId), /approval/);
  s.hub.setRole(callId, ben, 'in', 'person');
  assert.throws(() => realtimeAgent(s.services, s.id, ava), /approval/);
  assert.equal(voiceAgentOf(s.services, s.id, ava, callId), ben);
  assert.deepEqual(otherAgents(s.services, s.id, ben, callId), []);
  assert.equal(s.hub.brief(callId, ava), undefined);
  assert.equal(s.hub.brief(callId, undefined, ava), undefined);
  assert.throws(() => s.hub.attachVoice(callId, fakeSession(), { ...VOICE, agentId: ava }), /approval/);
  assert.throws(() => s.hub.attachVoice(callId, fakeSession(), VOICE, { agentId: ava }), /approval/);
  assert.equal(s.hub.hasVoice(callId), false);
  s.hub.attachVoice(callId, fakeSession(), { ...VOICE, agentId: ben });
  assert.equal(s.hub.hasVoice(callId), true);
});

test('the device voice cannot bring in an unapproved company lead or a named agent before opening an engine', async () => {
  const s = room([]);
  const log = new CallLog(() => s.services);
  const id = log.start(s.id, { key: 'pc', name: 'Laptop' });
  const never = (): never => assert.fail('an unapproved voice reached an engine');
  const voices = new VoiceCalls({ services: () => s.services, timers: s.timers, log, fetch: never, connect: never, engine: never });
  try {
    await assert.rejects(voices.connect(id, 'pc', 'offer'), /No agent in this chat/);
    await assert.rejects(voices.connect(id, 'pc', 'offer', { agentId: ava, ear: true }), /approval/);
    assert.deepEqual(chatAgents(s.services, s.id), []);
  } finally {
    voices.stop();
    log.end(id);
  }
});
