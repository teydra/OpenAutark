// Re-opening a voice or taking a meeting to another PC must not give a departed agent its seat back.
// Owns: synthetic hub and call-row tests only; no provider, microphone or user account.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { voiceAgent } from '../../../src/runtime/calls/live/roster.ts';
import { joinVoiceAgent, otherAgents, realtimeAgent } from '../../../src/runtime/calls/realtime/setup.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { fakeSession, liveSetup, VOICE } from './live-fixture.ts';

const ava = 'ag_ava', ben = 'ag_ben';

function meeting(ask = false) {
  const s = liveSetup();
  const chat = s.chats.create({ title: 'Meeting', createdBy: HUMAN_ID, agentIds: [ava, ben], lead: ava,
    settings: { room: true, roomEntry: ask ? 'ask' : 'open' } }).id;
  return { ...s, chat };
}

test('even a granted caller must rejoin before a reconnect, a new mouth or a brief can use its identity', () => {
  const s = meeting(true), id = 'call_1';
  for (const agent of [ava, ben]) grantRoom(s.services, s.chat, id, 'agent', agent);
  s.log.start(s.chat, id);
  const entry = s.hub.entry(id)!;
  s.hub.setRole(id, ava, 'in', 'person');
  s.hub.setRole(id, ben, 'in', 'person');
  s.hub.attachVoice(id, fakeSession(), { ...VOICE, agentId: ava });
  const choose = () => realtimeAgent(s.services, s.chat, ava, undefined, id);
  assert.equal(choose(), ava);
  s.hub.setRole(id, ava, 'out', 'agent:ag_ava');
  assert.equal(choose(), ben);
  assert.equal(s.hub.speaker(entry), ben);
  assert.deepEqual(otherAgents(s.services, s.chat, ben, id), []);
  assert.equal(s.hub.brief(id, ava), undefined);
  assert.equal(s.hub.brief(id, undefined, ava), undefined);
  assert.throws(() => joinVoiceAgent(s.services, s.chat, ava, id), /approval/);
  assert.throws(() => s.hub.attachVoice(id, fakeSession(), VOICE, { agentId: ava }), /approval/);
  assert.throws(() => s.hub.attachVoice(id, fakeSession(), { ...VOICE, agentId: ava }), /approval/);
  s.hub.setRole(id, ava, 'knocking', 'agent:ag_ava');
  assert.equal(choose(), ben);
  s.hub.setRole(id, ava, 'listening', 'person');
  assert.equal(choose(), ava);
});

test('a pinned identity and the quiet lead are not speakers after their seat is removed', () => {
  const s = meeting(), id = 'call_1';
  s.log.start(s.chat, id);
  const entry = s.hub.entry(id)!;
  assert.throws(() => s.hub.attachVoice(id, fakeSession(), { ...VOICE, agentId: ava }), /approval/, 'the room opened without it');
  s.hub.setRole(id, ava, 'in', 'person');
  s.hub.setRole(id, ben, 'listening', 'person');
  s.hub.attachVoice(id, fakeSession(), { ...VOICE, agentId: ava });
  assert.equal(voiceAgent(entry), ava);
  s.hub.setRole(id, ava, 'out', 'person');
  assert.equal(voiceAgent(entry), undefined);
  assert.equal(s.hub.speaker(entry), undefined);
  s.hub.setRole(id, ben, 'out', 'agent:ag_ben');
  assert.throws(() => realtimeAgent(s.services, s.chat, ava, undefined, id), /approval/);
  assert.throws(() => realtimeAgent(s.services, s.chat, ava, undefined, 'another-call'), /approval/, 'nor does a new call of the room seat it');
});

for (const seat of ['in', 'listening', 'out'] as const) {
  test('meeting takeover before and after hub open: caller left; other agent ' + seat, () => {
    const s = meeting();
    const log = new CallLog(() => s.services, s.timers);
    try {
      const id = log.start(s.chat, { key: 'pc', name: 'Laptop' });
      s.log.start(s.chat, id);
      s.hub.setRole(id, ava, 'in', 'person');
      s.hub.setRole(id, ben, seat, 'person');
      s.hub.setRole(id, ava, 'out', 'agent:ag_ava');
      s.log.end(s.chat, id, false);
      const row = log.record(s.chat, id)!;
      assert.deepEqual(row.present, seat === 'in' ? [ben] : []);
      assert.deepEqual(row.listening, seat === 'listening' ? [ben] : []);
      const choose = () => realtimeAgent(s.services, s.chat, ava, undefined, id);
      if (seat === 'out') assert.throws(choose, /approval/);
      else assert.equal(choose(), ben);
      s.log.records.set(id, { ...row, agents: [ava], ring: { by: ava, answeredAt: row.startedAt, until: row.startedAt + 5000, why: 'test' } });
      s.log.start(s.chat, id);
      const { state } = s.hub.entry(id)!;
      assert.equal(state.lead, seat === 'out' ? '' : ben);
      assert.equal(state.agents.find((one) => one.agentId === ava)?.role, 'out');
      assert.equal(state.agents.find((one) => one.agentId === ben)?.role, seat);
      if (seat === 'out') assert.throws(choose, /approval/);
      else assert.equal(choose(), ben);
    } finally { log.stop(); }
  });
}
