// Who a room's voice speaks as (Stanislaus, 2 Jan 2027: a new or reopened room has no agent in it): nobody borrows the company's
// lead any more, a member speaks only once it was brought in, and then the room opens the live voice as that agent.
// Owns: these checks. Never: a real login, a socket or a fetch.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { joinVoiceAgent, realtimeAgent } from '../../../src/runtime/calls/realtime/setup.ts';
import { chatAgents, startsEmpty, systemLead } from '../../../src/runtime/calls/live/calls-chat.ts';
import type { EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { voiceAgentOf } from '../../../src/runtime/calls/voice/voice-setup.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';

const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';
const ANSWER = 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n';
const plan = { id: 'acc_plan', provider: 'codex', label: 'plan', auth: 'cli', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0, home: 'h', planVoice: true } as unknown as Account;

function setup() {
  const h = harness();
  h.org.add(agent('ag_boss', 'Boss'));
  h.org.add(agent('ag_ava', 'Ava', { managerId: 'ag_boss' }));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'auto', vocabulary: [] }, routing: { allowPaidFallback: false } }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => 'sk-test' },
    catalog: { list: () => [] },
  });
  const room = h.chats.create({ title: 'Test room', agentIds: [], createdBy: HUMAN_ID, settings: { room: true } });
  const group = h.chats.create({ title: 'People', agentIds: [], createdBy: HUMAN_ID });
  const services = h.services as unknown as RuntimeServices;
  return { h, room, group, services, log: new CallLog(() => services) };
}

test('a room without an agent has no voice of its own, as any other chat without one; no agent is added', () => {
  const { services, room, group } = setup();
  for (const chat of [room, group]) {
    assert.throws(() => voiceAgentOf(services, chat.id), (error: Error & { code?: string }) => error.code === 'unavailable' && /No agent in this chat/.test(error.message));
    assert.deepEqual(chatAgents(services, chat.id), []);
  }
});

test('a room with a member speaks as nobody until that member is brought in, then as it; a phone call\'s meeting keeps its helper', () => {
  const { h, services, log } = setup();
  const own = h.chats.create({ title: 'Team room', agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava', settings: { room: true } });
  const callId = log.start(own.id, { key: 'pc-1', name: 'PC' });
  assert.throws(() => realtimeAgent(services, own.id, undefined, undefined, callId), (error: Error & { code?: string }) => error.code === 'forbidden');
  log.join(own.id, callId, 'ag_ava');
  assert.equal(realtimeAgent(services, own.id, undefined, undefined, callId), 'ag_ava');
  const phone = h.chats.create({ title: 'Phone call', agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava', settings: { meeting: 'restricted', source: { kind: 'phone', label: 'Phone' } } as never });
  assert.equal(startsEmpty(services, phone.id), false);
});

test('a room with an agent brought in opens the live voice (codex-live) as that agent, not the free voice', async () => {
  const { h, room, services, log } = setup();
  const configs: LiveVoiceConfig[] = [];
  const opened: LiveVoiceSession = { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, close() {} } as unknown as LiveVoiceSession;
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (config) => { configs.push(config); return { session: opened, answer: ANSWER }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: (async () => ({ status: 500, headers: { get: () => null }, text: async () => '' })) as never, connect: fakeConnect().connect, engine });
  const device = { key: 'pc-1', name: 'PC' };
  const callId = log.start(room.id, device);
  await assert.rejects(voice.connect(callId, device.key, OFFER), /No agent in this chat/);
  h.chats.setMembers(room.id, { add: ['ag_ava'] }, HUMAN_ID);
  log.join(room.id, callId, 'ag_ava');
  const result = await voice.connect(callId, device.key, OFFER);
  assert.equal(result.engine, 'codex-live');
  assert.equal(configs.length, 1);
  assert.match(configs[0].instructions, /I am Ava, speaking live/);
  voice.stop();
});

test('an agent the call named becomes a member of the room before its voice reads the lines; one nobody named does not', () => {
  const { room, services, log } = setup();
  const callId = log.start(room.id, { key: 'pc-1', name: 'PC' });
  assert.throws(() => joinVoiceAgent(services, room.id, 'ag_boss', callId), (error: Error & { code?: string }) => error.code === 'forbidden');
  assert.deepEqual(chatAgents(services, room.id), []);
  log.join(room.id, callId, 'ag_boss');
  joinVoiceAgent(services, room.id, 'ag_boss', callId);
  assert.deepEqual(chatAgents(services, room.id).map((agent) => agent.id), ['ag_boss']);
});

test('a chat that is not a room never gets an agent added by its voice', () => {
  const { group, services } = setup();
  joinVoiceAgent(services, group.id, 'ag_boss');
  assert.deepEqual(chatAgents(services, group.id), []);
});

test('no lead at all (every agent archived): no voice, the plain line, nothing crashes', () => {
  const { h, room, services } = setup();
  for (const id of ['ag_boss', 'ag_ava']) h.org.get(id)!.archivedAt = 1;
  assert.equal(systemLead(services), undefined);
  assert.throws(() => realtimeAgent(services, room.id), (error: Error & { code?: string }) => error.code === 'unavailable' && /this chat has none/.test(error.message));
  assert.throws(() => voiceAgentOf(services, room.id), (error: Error & { code?: string }) => error.code === 'unavailable' && /No agent in this chat/.test(error.message));
  assert.deepEqual(chatAgents(services, room.id), []); // nobody was added
});
