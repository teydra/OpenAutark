// 5.1.22 (24.12.2026): a PC that was removed from the company ends every call it is in and starts none (calls/wiring.ts
// endCallsHere, call-door.ts admit). Before, its voice went on talking – and spending – for a company it is no longer in.
// Through the real RPC table and the real call parts; the voice is one the test holds.
// Owns: these assertions. Never: a provider, or whether a removal is believed (company/removed-pc.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import { LAST_TURN, type LiveVoiceEngine, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { callLogOf, createCalls, endCallsHere, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { engineCandidates, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import type { VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { voiceCallsOf } from '../../../src/runtime/calls/voice/wiring.ts';
import { REMOVED_REASON, clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as voiceRpc } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { agent } from '../chat/harness.ts';
import { company as companyOf } from '../company/pcs.ts';
import { World, settle } from '../company/rig.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';
const PC = { key: 'device:pc', name: 'desk', kind: 'pc' } as never;

/** One PC with a voice of its own that has last words to wait for (`drain`), as a live voice does. */
function setup(t: { after: (fn: () => void) => void }) {
  const table = s1Table();
  calls(table);
  voiceRpc(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_alex', 'Alex'));
  const account = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 };
  const settings = f.services.settings.get();
  Object.assign(f.services, {
    accounts: { list: () => [account], get: () => account, apiKey: async () => 'sk-test' },
    catalog: { list: () => [] },
    settings: { ...f.services.settings, get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }) },
  });
  const s = f.services as RuntimeServices;
  createCalls(s);
  t.after(() => stopCalls(s));
  const heard: string[] = []; // what happens to the voice, in order
  let opening: Promise<void> = Promise.resolve();
  const voices = voiceCallsOf(s)!;
  (voices as unknown as { deps: VoiceCallsDeps }).deps.engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async () => {
    await opening;
    const session = { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, drain: async () => { heard.push('last words'); return true; }, close() { heard.push('closed'); } } as unknown as LiveVoiceSession;
    return { session, answer: OFFER };
  } });
  const offered = engineCandidates({ accounts: [account as never], realtime: 'auto', mayBill: () => true, liveOn: () => 0 }).filter((one) => one.offer.id === 'gpt-live');
  voices.candidates = () => offered;
  const controls: Array<{ type?: string }> = [];
  s.bus.on('calls.voiceControl', (data) => { controls.push((data as { event: { type?: string } }).event); });
  const owner = new TestClient(f.server, OWNER);
  const chat = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const records = () => f.chats.messages(chat.id, { limit: 50 }).map((m) => callRecord(m)).filter((record) => record !== undefined);
  const start = async () => (await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id })).callId;
  /** Another PC of the company holds a call in this chat (its synced row). */
  const elsewhere = () => {
    const far: CallRecord = { id: 'call_far', participant: 'device:dev_phone', name: 'Pixel', pc: 'dev_server', startedAt: s.clock.now(), lines: [] };
    f.chats.send({ conversationId: chat.id, body: 'Call from Pixel', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Pixel' }, call: far } } as never);
  };
  return { f, s, elsewhere, owner, chat, records, voices, heard, controls, start, log: callLogOf(s)!, slow: () => { let go!: () => void; opening = new Promise((resolve) => { go = resolve; }); return go; } };
}

test('5.1.22: a removed PC ends its call: the voice closes at once with the reason, without last words or a last turn', async (t) => {
  const { s, owner, records, voices, heard, controls, start, log } = setup(t);
  const callId = await start();
  await owner.call('calls.voiceOffer', { callId, sdp: OFFER });
  const reasons: Array<string | undefined> = [];
  voices.watch(callId, { closed: (reason) => { reasons.push(reason); } });
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual(heard, ['closed'], 'nothing was asked of it first');
  assert.deepEqual(reasons, [REMOVED_REASON]);
  assert.deepEqual(controls.filter((event) => event.type === LAST_TURN), []);
  assert.deepEqual([log.here(), voices.sessionOf(callId)], [[], undefined]);
  assert.ok(records()[0].endedAt !== undefined, 'the row says it ended');
});

test('5.1.22: a call without a voice ends too, and one whose voice is still opening gets none', async (t) => {
  const { s, owner, records, voices, heard, start, log, slow } = setup(t);
  const quiet = await start();
  endCallsHere(s, REMOVED_REASON);
  assert.ok(records().find((record) => record.id === quiet)!.endedAt !== undefined);

  const callId = await start();
  const go = slow();
  const offer = owner.call('calls.voiceOffer', { callId, sdp: OFFER });
  await settle();
  endCallsHere(s, REMOVED_REASON);
  go();
  await assert.rejects(offer, /The call ended while its voice opened/);
  assert.deepEqual(heard, ['closed'], 'the voice that came after the end is closed');
  assert.deepEqual([log.here(), voices.sessionOf(callId)], [[], undefined]);
});

test('5.1.22: in a call another PC holds only the devices of the removed PC leave; the call is not ended from here', (t) => {
  const { f, s, chat, records, log, elsewhere } = setup(t);
  new DevicesRepo(f.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true } as never);
  Object.assign(s, { devices: { online: () => true } });
  elsewhere();
  log.joinDevice(chat.id, 'call_far', PC);
  assert.deepEqual(log.here(), ['call_far']);
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual(log.here(), []);
  assert.equal(records()[0].endedAt, undefined, 'it goes on over there');
});

test('5.1.22: while the PC is removed no call starts on it and none is joined; once it is in a company again it can', async (t) => {
  const { f, owner, chat, records, start, log, elsewhere } = setup(t);
  new DevicesRepo(f.db).upsert({ id: 'dev_self', name: 'desk', kind: 'pc', role: 'home', fingerprint: 'fp_self', publicKey: 'key-self', addresses: [], caps: {}, status: 'online', self: true } as never);
  setRemovedHere(f.db, { key: 'key-self', at: 1, by: 'key-other' }, 1);
  const removed = /This device was removed from the company, so it can make no calls there/;
  await assert.rejects(start(), removed);
  await assert.rejects(owner.call('calls.realtimeOpen', { conversationId: chat.id }), removed);
  assert.equal(records().length, 0, 'no row of a call');
  elsewhere();
  await assert.rejects(owner.call('calls.start', { conversationId: chat.id, callId: 'call_far' }), removed);
  assert.deepEqual(log.here(), []);
  clearRemovedHere(f.db);
  await owner.call('calls.start', { conversationId: chat.id, callId: 'call_far' });
  assert.deepEqual(log.here(), ['call_far']);
});
test('5.1.22: the removal itself reaches the calls: PC A takes PC B out, and B\'s call ends', async (t) => {
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  b.org.add(agent('ag_ava', 'Ava'));
  const settings = b.s.settings as { get(): object } | undefined;
  Object.assign(b.s, { settings: { ...settings, get: () => ({ ...settings?.get(), profile: { name: 'Bea', timezone: 'UTC' } }) }, secrets: { redact: (text: string) => text } });
  const { log } = createCalls(b.s);
  t.after(() => stopCalls(b.s));
  const chat = b.s.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID } as never);
  const callId = log.start(chat.id, PC);
  assert.deepEqual(log.here(), [callId]);
  a.clock.advance(1000);
  a.dev.company.remove(b.dev.company.selfKey);
  await settle(30);
  assert.deepEqual(log.here(), []);
  assert.ok(log.record(chat.id, callId)?.endedAt !== undefined);
});
