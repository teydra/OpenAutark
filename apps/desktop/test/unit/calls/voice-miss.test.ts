// 3.1.100 (07.12.2026: the ChatGPT voice was switched on, the call ran on the free voice and nothing said why): a call never
// falls to the free voice in silence. liveEngine (ui/chat/call/realtime-call.ts) names the live voice the person switched on
// and why it cannot run here; calls.voiceMiss (runtime/rpc/handlers/calls-voice.ts) puts the one line into the call and the
// log; the engine offers say which voices the person never switched on (off), so nobody hears of those.
// Owns: these assertions only. Never: a real microphone, peer connection or provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VoiceEngineId, VoiceEngineOffer } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { engineCandidates, missLine, type ChoiceInput } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { liveEngine } from '../../../src/ui/chat/call/realtime-call.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const plan = { id: 'acc_plan', provider: 'codex', auth: 'cli', home: '/logins/plan', state: 'ok', enabled: true, priority: 0, planVoice: true } as unknown as Account;
const input = (extra: Partial<ChoiceInput> = {}): ChoiceInput => ({ accounts: [plan], realtime: 'off', mayBill: () => true, liveOn: () => 0, ...extra });
const offerOf = (offers: VoiceEngineOffer[], id: VoiceEngineId) => offers.find((offer) => offer.id === id)!;

test('the offers say which voices the person never switched on', () => {
  const on = engineCandidates(input()).map((candidate) => candidate.offer);
  assert.equal(offerOf(on, 'codex-live').off, undefined);
  assert.equal(offerOf(on, 'gpt-live').off, true, 'realtime voice is off');
  assert.equal(offerOf(on, 'gpt-realtime').off, true);
  const noPlan = engineCandidates(input({ accounts: [{ ...plan, planVoice: undefined } as Account] })).map((candidate) => candidate.offer);
  assert.equal(offerOf(noPlan, 'codex-live').off, true, 'no plan turned on for calls');
  const held = engineCandidates(input({ held: () => 'limit until 10 Dec 08:38' })).map((candidate) => candidate.offer);
  assert.equal(offerOf(held, 'codex-live').off, undefined, 'a plan at its limit is switched on – it only cannot run now');
  assert.equal(missLine('codex-live', 'limit until 10 Dec 08:38.'), 'ChatGPT Live could not start: limit until 10 Dec 08:38. The free voice speaks instead.');
});

function engines(offers: VoiceEngineOffer[], auto: VoiceEngineId) {
  const calls: string[] = [];
  const call = (async (method: string) => { calls.push(method); return { engines: offers, auto }; }) as never;
  return { call, calls };
}

function withMedia(on: boolean, t: { after(fn: () => void): void }): void {
  const g = globalThis as Record<string, unknown>;
  const before = { rtc: g.RTCPeerConnection, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  g.RTCPeerConnection = on ? class {} : undefined;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: on ? { mediaDevices: { getUserMedia: () => undefined } } : {} });
  t.after(() => { g.RTCPeerConnection = before.rtc; if (before.nav) Object.defineProperty(globalThis, 'navigator', before.nav); });
}

test('liveEngine: the live voice runs here, or it says which one could not and why', async (t) => {
  const offers = engineCandidates(input()).map((candidate) => candidate.offer);
  withMedia(true, t);
  assert.deepEqual(await liveEngine('c1', 'codex-live', engines(offers, 'codex-live').call), { engine: 'codex-live' });
  assert.deepEqual(await liveEngine('c1', undefined, engines(offers, 'codex-live').call), { engine: 'codex-live' }, 'Auto');

  const held = engineCandidates(input({ held: () => 'limit until 10 Dec 08:38' })).map((candidate) => candidate.offer);
  assert.deepEqual(await liveEngine('c1', 'codex-live', engines(held, 'talker').call), { miss: { engine: 'codex-live', why: 'limit until 10 Dec 08:38' } });
  assert.deepEqual(await liveEngine('c1', 'auto', engines(held, 'talker').call), { miss: { engine: 'codex-live', why: 'limit until 10 Dec 08:38' } });

  const never = engineCandidates(input({ accounts: [] })).map((candidate) => candidate.offer);
  assert.equal(await liveEngine('c1', 'auto', engines(never, 'talker').call), null, 'nothing switched on: the free voice is the voice, no line');
  const named = await liveEngine('c1', 'codex-live', engines(never, 'talker').call);
  assert.ok(named && 'miss' in named, 'ChatGPT picked by name while its plan switch is off: the call says which switch');
  assert.match(named.miss.why, /Live voice with my ChatGPT plan/);
  const picked = engines(offers, 'talker');
  assert.equal(await liveEngine('c1', 'talker', picked.call), null, 'the person picked the free voice');
  assert.deepEqual(picked.calls, [], 'and the runtime is not even asked');
  const failing = (async () => { throw new Error('unknown method'); }) as never;
  assert.equal(await liveEngine('c1', 'auto', failing), null, 'an older PC without live voice');
});

test('liveEngine: a page that cannot carry WebRTC says so instead of a silent free voice', async (t) => {
  withMedia(false, t);
  const offers = engineCandidates(input()).map((candidate) => candidate.offer);
  const live = await liveEngine('c1', 'codex-live', engines(offers, 'codex-live').call);
  assert.ok(live && 'miss' in live);
  assert.equal(live.miss.engine, 'codex-live');
  assert.match(live.miss.why, /no WebRTC or no microphone/);
});

test('calls.voiceMiss: one line in the chat (a call line with its callId) and the reason in the log', async (t) => {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const lines: Array<{ conversationId: string; status: Record<string, unknown>; by: Record<string, unknown> }> = [];
  const logged: Array<{ msg: string; data: Record<string, unknown> }> = [];
  const services = f.services as unknown as Record<string, unknown>;
  services.chats = { ...(services.chats as object), status: (conversationId: string, status: Record<string, unknown>, by: Record<string, unknown>) => { lines.push({ conversationId, status, by }); } };
  services.log = { ...(services.log as object), info: (msg: string, data: Record<string, unknown>) => { logged.push({ msg, data }); } };
  const owner = new TestClient(f.server, OWNER);
  const answer = await owner.call('calls.voiceMiss', { conversationId: 'c1', callId: 'call_1', engine: 'codex-live', why: 'The live voice did not connect.' });
  const line = 'ChatGPT Live could not start: The live voice did not connect. The free voice speaks instead.';
  assert.deepEqual(answer, { line });
  assert.deepEqual(lines.map((one) => [one.conversationId, one.status]), [['c1', { type: 'note', text: line, details: { callId: 'call_1' } }]]);
  const entry = logged.find((one) => one.msg === 'call live voice missed');
  assert.equal(entry?.data.engine, 'codex-live');
  assert.equal(entry?.data.callId, 'call_1');
  await assert.rejects(owner.call('calls.voiceMiss', { conversationId: 'c1', engine: 'auto', why: 'x' }), /engine/);
  await assert.rejects(owner.call('calls.voiceMiss', { conversationId: 'c1', engine: 'codex-live', why: 'x'.repeat(301) }), /why/);
});
