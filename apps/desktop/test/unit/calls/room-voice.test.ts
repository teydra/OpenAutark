// Every room gets the live voice (workspace calls/GLOBAL-CALLS.md, Sara 0.3.53): a room without any agent in its chat
// (the company room, a room of people) used to refuse the voice with "No agent in this chat can speak in a call" and fell to
// the free voice. Now the company's lead speaks for it; any other chat without an agent still has none.
// Owns: these checks. Never: a real login, a socket or a fetch.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { realtimeAgent } from '../../../src/runtime/calls/realtime/setup.ts';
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

test('a room without an agent is spoken by the company\'s lead; another chat without an agent still has none', () => {
  const { services, room, group } = setup();
  assert.equal(realtimeAgent(services, room.id), 'ag_boss');
  assert.equal(voiceAgentOf(services, room.id), 'ag_boss');
  assert.throws(() => voiceAgentOf(services, group.id), (error: Error & { code?: string }) => error.code === 'unavailable' && /No agent in this chat/.test(error.message));
});

test('a room with an agent still speaks as that agent, not as the company\'s lead', () => {
  const { h, services } = setup();
  const own = h.chats.create({ title: 'Team room', agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava', settings: { room: true } });
  assert.equal(realtimeAgent(services, own.id), 'ag_ava');
});

test('a call in a room without an agent opens the live voice (codex-live), not the free voice', async () => {
  const { room, services, log } = setup();
  const configs: LiveVoiceConfig[] = [];
  const opened: LiveVoiceSession = { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, close() {} } as unknown as LiveVoiceSession;
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (config) => { configs.push(config); return { session: opened, answer: ANSWER }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: (async () => ({ status: 500, headers: { get: () => null }, text: async () => '' })) as never, connect: fakeConnect().connect, engine });
  const device = { key: 'pc-1', name: 'PC' };
  const callId = log.start(room.id, device);
  const result = await voice.connect(callId, device.key, OFFER);
  assert.equal(result.engine, 'codex-live');
  assert.equal(configs.length, 1);
  assert.match(configs[0].instructions, /I am Boss, speaking live/);
  voice.stop();
});
