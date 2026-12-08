// 3.1.100 (07.12.2026: the ChatGPT voice was switched on, the call ran on the free voice and nothing said why): a call never
// falls to the free voice in silence. The runtime says which live voice the person expects (calls.engines `expected`,
// engine-choice.ts expectedLive); liveEngine (ui/chat/call/realtime-call.ts) says whether this page runs it or why not;
// calls.voiceMiss (VoiceCalls.note) puts the one fallback line into the call and the reason into the log.
// Owns: these assertions only. Never: a real microphone, peer connection or provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VoiceEngineId, VoiceEngineOffer } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { engineCandidates, expectedLive, fallbackLine, type ChoiceInput } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { stopVoice, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { liveEngine } from '../../../src/ui/chat/call/realtime-call.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const plan = { id: 'acc_plan', provider: 'codex', auth: 'cli', home: '/logins/plan', state: 'ok', enabled: true, priority: 0, planVoice: true } as unknown as Account;
const input = (extra: Partial<ChoiceInput> = {}): ChoiceInput => ({ accounts: [plan], realtime: 'off', mayBill: () => true, liveOn: () => 0, ...extra });
const offerOf = (offers: VoiceEngineOffer[], id: VoiceEngineId) => offers.find((offer) => offer.id === id)!;

test('the offers say which voices the person never switched on; one fallback line, with its reason when known', () => {
  const on = engineCandidates(input()).map((candidate) => candidate.offer);
  assert.equal(offerOf(on, 'codex-live').off, undefined);
  assert.equal(offerOf(on, 'gpt-live').off, true, 'realtime voice is off');
  assert.equal(offerOf(on, 'gpt-realtime').off, true);
  const noPlan = engineCandidates(input({ accounts: [{ ...plan, planVoice: undefined } as Account] })).map((candidate) => candidate.offer);
  assert.equal(offerOf(noPlan, 'codex-live').off, true, 'no plan turned on for calls');
  const held = engineCandidates(input({ held: () => 'limit until 10 Dec 08:38' })).map((candidate) => candidate.offer);
  assert.equal(offerOf(held, 'codex-live').off, undefined, 'a plan at its limit is switched on – it only cannot run now');
  assert.equal(fallbackLine('codex-live', 'talker', 'limit until 10 Dec 08:38.'), 'ChatGPT Live didn\'t connect: limit until 10 Dec 08:38 – using the free voice.');
  assert.equal(fallbackLine('codex-live', 'gpt-live'), 'ChatGPT Live didn\'t connect – using GPT-Live.');
});

test('expectedLive: the live voice the person expects – picked, Auto\'s live pick, or the first one switched on', () => {
  const on = engineCandidates(input());
  assert.equal(expectedLive(on), 'codex-live', 'Auto picks it');
  const held = engineCandidates(input({ held: () => 'limit until 10 Dec 08:38' }));
  assert.equal(expectedLive(held, 'auto'), 'codex-live', 'switched on but at its limit: still expected (its why is said)');
  const never = engineCandidates(input({ accounts: [] }));
  assert.equal(expectedLive(never, 'auto'), undefined, 'nothing switched on: the free voice is the voice, no line');
  assert.equal(expectedLive(never, 'codex-live'), 'codex-live', 'picked by name while its switch is off: its why says which switch');
  assert.equal(expectedLive(on, 'talker'), undefined, 'the person picked the free voice');
  assert.equal(expectedLive(on, 'gpt-realtime'), undefined, 'a socket voice is not this device\'s media leg');
});

function engines(offers: VoiceEngineOffer[], expected?: VoiceEngineId, auto: VoiceEngineId = 'talker') {
  return (async () => ({ engines: offers, auto, ...(expected ? { expected } : {}) })) as never;
}

function withMedia(on: boolean, t: { after(fn: () => void): void }): void {
  const g = globalThis as Record<string, unknown>;
  const before = { rtc: g.RTCPeerConnection, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  g.RTCPeerConnection = on ? class {} : undefined;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: on ? { mediaDevices: { getUserMedia: () => undefined } } : {} });
  t.after(() => { g.RTCPeerConnection = before.rtc; if (before.nav) Object.defineProperty(globalThis, 'navigator', before.nav); });
}

test('liveEngine: the expected live voice runs here, or it says which one could not and why', async (t) => {
  withMedia(true, t);
  const offers = engineCandidates(input()).map((candidate) => candidate.offer);
  assert.deepEqual(await liveEngine('c1', engines(offers, 'codex-live', 'codex-live')), { engine: 'codex-live' });
  const held = engineCandidates(input({ held: () => 'limit until 10 Dec 08:38' })).map((candidate) => candidate.offer);
  assert.deepEqual(await liveEngine('c1', engines(held, 'codex-live')), { miss: { engine: 'codex-live', why: 'limit until 10 Dec 08:38' } });
  assert.equal(await liveEngine('c1', engines(offers)), null, 'nothing expected: no line');
  assert.deepEqual(await liveEngine('c1', (async () => ({ engines: offers, auto: 'codex-live' })) as never), { engine: 'codex-live' }, 'an older PC without `expected`: Auto\'s live pick');
  assert.equal(await liveEngine('c1', (async () => { throw new Error('unknown method'); }) as never), null, 'a PC without live voice');
});

test('liveEngine: a page that cannot carry WebRTC says so instead of a silent free voice', async (t) => {
  withMedia(false, t);
  const offers = engineCandidates(input()).map((candidate) => candidate.offer);
  const live = await liveEngine('c1', engines(offers, 'codex-live', 'codex-live'));
  assert.ok(live && 'miss' in live);
  assert.equal(live.miss.engine, 'codex-live');
  assert.match(live.miss.why, /no WebRTC or no microphone/);
});

test('calls.voiceMiss: the one fallback line in the chat (with its callId) and the reason in the log', async (t) => {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const lines: Array<{ conversationId: string; status: Record<string, unknown> }> = [];
  const logged: Array<{ msg: string; data: Record<string, unknown> }> = [];
  const services = f.services as unknown as Record<string, unknown>;
  services.chats = { ...(services.chats as object), status: (conversationId: string, status: Record<string, unknown>) => { lines.push({ conversationId, status }); } };
  services.log = { ...(services.log as object), info: (msg: string, data: Record<string, unknown>) => { logged.push({ msg, data }); } };
  wireVoice(f.services, { log: { onEnd: () => () => undefined, onStart: () => () => undefined } } as never);
  t.after(() => stopVoice(f.services));
  const owner = new TestClient(f.server, OWNER);
  const answer = await owner.call('calls.voiceMiss', { conversationId: 'c1', callId: 'call_1', engine: 'codex-live', why: 'The live voice did not connect.' });
  // no plan is on in this runtime: the runtime's own reason is said; the device's words go to the log, not the line
  const line = 'ChatGPT Live didn\'t connect: turn on "Live voice with my ChatGPT plan" on your ChatGPT account – using the free voice.';
  assert.deepEqual(answer, { line });
  assert.deepEqual(lines, [{ conversationId: 'c1', status: { type: 'note', text: line, details: { callId: 'call_1' } } }]);
  const entry = logged.find((one) => one.msg === 'call live voice missed');
  assert.equal(entry?.data.engine, 'codex-live');
  assert.equal(entry?.data.callId, 'call_1');
  assert.equal(entry?.data.why, 'The live voice did not connect.');
  await assert.rejects(owner.call('calls.voiceMiss', { conversationId: 'c1', engine: 'auto', why: 'x' }), /engine/);
  await assert.rejects(owner.call('calls.voiceMiss', { conversationId: 'c1', engine: 'codex-live', why: 'x'.repeat(301) }), /why/);
});
