// 5.1.22 (24.12.2026): a PC that was removed from the company ends every call it is in and starts none (calls/end-here.ts
// endCallsHere, call-door.ts admit). Before, its voice went on talking – and spending – for a company it is no longer in.
// The phone calls it answers end and stop with it (phone-wiring.ts endPhoneCall, admitNow).
// Through the real RPC table, the real call parts and the real phone port; the voice is one the test holds.
// Owns: these assertions. Never: a provider, or whether a removal is believed (company/removed-pc.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { CALL_ENDED, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import { LAST_TURN, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import { meetingLink, type MeetingAsk, type MeetingTell } from '../../../src/shared/model/outside-meeting.ts';
import { streamPath, voicePath } from '../../../src/shared/model/phone-answer.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { bindWorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { admitNow, phonePortState } from '../../../src/runtime/calls/phone-wiring.ts';
import { LocalIngress } from '../../../src/runtime/calls/phone/local-ingress.ts';
import { expectedSignature } from '../../../src/runtime/calls/phone/twilio-signature.ts';
import { UNAVAILABLE } from '../../../src/runtime/calls/phone/twiml.ts';
import { endCallsHere } from '../../../src/runtime/calls/end-here.ts';
import { callLogOf, createCalls, finishRecordings, realtimeOf, recordingsOf, ringsOf, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { outsideSeatsOf } from '../../../src/runtime/calls/outside/wiring.ts';
import { TRANSPORT, engineCandidates, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import type { VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { voiceCallsOf } from '../../../src/runtime/calls/voice/wiring.ts';
import { NO_CALLS_HERE, REMOVED_REASON, clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as voiceRpc } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { agent } from '../chat/harness.ts';
import { phoneNumbers } from './forwarded-fixture.ts';
import { company as companyOf } from '../company/pcs.ts';
import { World, settle } from '../company/rig.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const OFFER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n';
const PC = { key: 'device:pc', name: 'desk', kind: 'pc' } as never;
const LINE = { answer: true, handling: 'agent', agentId: 'ag_alex', language: 'en', provider: 'twilio', routeId: 'R'.repeat(22), publicUrl: 'https://phone.example.org', accountSid: `AC${'0'.repeat(31)}1`, receivingNumber: '+12025550100', authTokenRef: 'secret://sec_twilio' } as const;
const TOKEN = 'test-auth-token-not-real';

/**
 * One PC with voices of its own, each as the real ones are: a live voice (WebRTC) has last words to wait for (`drain`), a device's
 * realtime session (a socket, realtime/open-socket.ts) has none and closes once, however often it is told.
 */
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
    settings: { ...f.services.settings, get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true }, calls: { ...settings.calls, phone: LINE } }) },
    secrets: { list: () => [{ id: 'sec_twilio' }], use: async () => TOKEN, redact: (text: string) => text },
  });
  const s = f.services as RuntimeServices;
  const asked: MeetingAsk[] = []; // what the window of an outside meeting is told; there everyone waits at the door
  Object.assign(s, { host: { ...s.host, meeting: async (ask: MeetingAsk): Promise<MeetingTell> => { asked.push(ask); return ask.do === 'look' ? { phase: 'waiting' } : {}; } } });
  createCalls(s);
  t.after(() => stopCalls(s));
  const heard: string[] = []; // what happens to the voice, in order
  const sinks: LiveVoiceEvents[] = []; // where each voice that opened reports to
  let opening: Promise<void> = Promise.resolve();
  let spoken: Promise<boolean> = Promise.resolve(true); // its last words are in
  const voices = voiceCallsOf(s)!;
  (voices as unknown as { deps: VoiceCallsDeps }).deps.engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (_config, events) => {
    await opening;
    sinks.push(events);
    const transport = TRANSPORT[candidate.offer.id];
    let open = true;
    const own = transport === 'socket' ? { close() { if (open) heard.push('closed'); open = false; } } : { drain: async () => { heard.push('last words'); return spoken; }, close() { heard.push('closed'); } };
    const session = { transport, interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, ...own } as unknown as LiveVoiceSession;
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
  /** This PC has its device row, as every PC of a company does; a ring notes whose it is. */
  const known = () => {
    new DevicesRepo(f.db).upsert({ id: 'dev_self', name: 'desk', kind: 'pc', role: 'home', fingerprint: 'fp_self', publicKey: 'key-self', addresses: [], caps: {}, status: 'online', self: true } as never);
  };
  /** The company took this PC out: its mark stands. */
  const remove = () => {
    known();
    setRemovedHere(f.db, { key: 'key-self', at: 1, by: 'key-other' }, 1);
  };
  return { f, s, asked, elsewhere, known, remove, owner, chat, records, voices, heard, sinks, controls, start, log: callLogOf(s)!, slow: () => { let go!: (refused?: Error) => void; opening = new Promise((resolve, reject) => { go = (refused) => { if (refused) reject(refused); else resolve(); }; }); return go; }, speaking: () => { let done!: () => void; spoken = new Promise((resolve) => { done = () => resolve(true); }); return done; } };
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

test('5.1.22: a call hung up just before the removal: its voice, still waiting for its last words, is cut too', async (t) => {
  const { s, owner, voices, heard, start, log, speaking } = setup(t);
  const callId = await start();
  await owner.call('calls.voiceOffer', { callId, sdp: OFFER });
  const done = speaking();
  log.end(callId);
  assert.deepEqual([log.here(), new Set(heard), voices.sessionOf(callId) !== undefined], [[], new Set(['last words']), true], 'the call is over, its voice is not');
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual([heard.at(-1), voices.sessionOf(callId)], ['closed', undefined]);
  done();
  await settle();
  assert.equal(heard.filter((what) => what === 'closed').length, 1, 'once');
});

test('5.1.22: a seat still at the door of an outside meeting goes', async (t) => {
  const { s, asked, chat, remove } = setup(t);
  const seats = outsideSeatsOf(s)!;
  const joined = seats.join({ agentId: 'ag_alex', name: 'Alex (AI)', meeting: meetingLink('https://meet.google.com/abc-defg-hij')!, chat: () => chat.id, later: () => undefined });
  for (let i = 0; i < 200 && seats.state('ag_alex')?.phase !== 'waiting'; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(seats.state('ag_alex')?.phase, 'waiting');
  remove();
  endCallsHere(s, REMOVED_REASON);
  await settle();
  assert.deepEqual([asked.at(-1)?.do, seats.state('ag_alex')], ['close', undefined], 'its window closes');
  assert.match((await joined).text, /this device was removed from the company/i);
});

test('5.1.22: a seat that waits for the one before it to leave opens no meeting after the removal', async (t) => {
  const { s, asked, chat, remove } = setup(t);
  const seats = outsideSeatsOf(s)!;
  const ask = { agentId: 'ag_alex', name: 'Alex (AI)', meeting: meetingLink('https://meet.google.com/abc-defg-hij')!, chat: () => chat.id, later: () => undefined };
  const first = seats.join(ask);
  for (let i = 0; i < 200 && seats.state('ag_alex')?.phase !== 'waiting'; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  const left = seats.leave('ag_alex');
  const next = seats.join(ask);
  remove();
  await assert.rejects(next, new RegExp(NO_CALLS_HERE));
  await Promise.all([first, left]);
  assert.equal(asked.filter((one) => one.do === 'open').length, 1);
});

test('5.1.22: a call that rings on the removed PC stops ringing', async (t) => {
  const { s, chat, records, known, remove } = setup(t);
  known();
  await ringsOf(s)!.ring({ conversationId: chat.id, agentId: 'ag_alex', why: 'Logo' });
  assert.deepEqual(ringsOf(s)!.live().map((live) => live.state), ['ringing']);
  remove();
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual(ringsOf(s)!.live(), []);
  assert.ok(records()[0].endedAt !== undefined);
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

test('2.1.255: a call hung up while its voice opens leaves no line that no voice is available; a voice that is refused still does', async (t) => {
  const { f, owner, chat, records, heard, start, slow } = setup(t);
  const lines = () => f.chats.messages(chat.id, { limit: 50 }).filter((message) => /no voice available/.test(message.body)).length;
  const opening = async () => {
    const callId = await start();
    const go = slow();
    const offer = owner.call('calls.voiceOffer', { callId, sdp: OFFER });
    await settle();
    return { callId, go, offer };
  };
  const first = await opening();
  await owner.call('calls.end', { callId: first.callId });
  first.go();
  await assert.rejects(first.offer, /The call ended while its voice opened/);
  const record = records().find((one) => one.id === first.callId)!;
  assert.deepEqual([record.endedAt !== undefined, record.voiceFailures, heard, lines()], [true, undefined, ['closed'], 0], 'nobody waits for this voice any more, and no engine failed');
  // the device whose leg broke with it reports a miss: the log keeps it, the chat gets no line
  await owner.call('calls.voiceMiss', { conversationId: chat.id, callId: first.callId, engine: 'gpt-live', why: 'The call ended while its voice opened.' });
  assert.equal(lines(), 0);

  const second = await opening();
  second.go(new Error('refused by the provider'));
  await assert.rejects(second.offer, /refused by the provider|No live voice engine/);
  assert.deepEqual([records().find((one) => one.id === second.callId)!.voiceFailures?.map((one) => one.why), lines()], [['refused by the provider'], 1], 'this call runs on without a voice, and says so');
});

/** The person's laptop talks in a call; their phone takes it over, and the phone's voice still opens (`go` lets it). */
async function takingOver(t: { after: (fn: () => void) => void }) {
  const at = setup(t);
  Object.assign(at.s, { catalog: { list: () => [{ provider: 'openai', model: 'gpt-realtime-mini', accounts: [] }] } });
  const realtime = realtimeOf(at.s);
  const laptop = await realtime.open(at.chat.id, { key: 'pc', name: 'Office PC', personId: 'user:1' });
  const pulled = realtime.pull(laptop.sessionId, 'pc');
  const [callId] = at.log.here();
  const go = at.slow();
  const phone = assert.rejects(realtime.open(at.chat.id, { key: 'dev_phone', name: 'Pixel', personId: 'user:1' }, undefined, callId));
  await settle();
  assert.deepEqual([at.log.here(), at.heard, at.voices.withVoice(), at.voices.sessionOf(callId) !== undefined], [[callId], [], [callId], true], 'the laptop still talks, the phone\'s voice is on its way');
  return { ...at, realtime, laptop, pulled, callId, go, phone };
}

test('5.1.22: a removal while another device takes the call over ends both voices, and the first one does not come back', async (t) => {
  const { s, voices, heard, realtime, laptop, pulled, go, phone } = await takingOver(t);
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual(heard, ['closed'], 'the voice that talks closes at once');
  assert.equal((await pulled).closed, REMOVED_REASON);
  assert.throws(() => realtime.send(laptop.sessionId, 'pc', 'AAAA'), /The realtime session ended/);
  go();
  await phone;
  assert.deepEqual([voices.withVoice(), heard], [[], ['closed', 'closed']], 'the phone\'s voice came too late and closed too');
});

test('a take-over the provider refuses leaves the call to the voice that ran: it still talks and still reports', async (t) => {
  const { f, chat, voices, heard, sinks, log, pulled, callId, go, phone } = await takingOver(t);
  go(new Error('The provider refused.'));
  await phone;
  assert.deepEqual([heard, log.here(), voices.sessionOf(callId) !== undefined], [[], [callId], true]);
  sinks[0].heard('Still here', 'person-mic'); // a line of the chat
  sinks[0].answerStarted(); // news for the laptop
  assert.equal(f.chats.messages(chat.id, { limit: 50 }).filter((message) => message.body === 'Still here').length, 1);
  const news = await pulled;
  assert.deepEqual([news.events.map((event) => event.type), news.closed], [['speaking'], undefined]);
});

test('a take-over the provider refuses does not bring back a voice that ended meanwhile (paid use went off)', async (t) => {
  const { s, voices, heard, log, pulled, callId, go, phone } = await takingOver(t);
  const settings = s.settings.get();
  Object.assign(s.settings, { get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: false } }) });
  s.bus.emit('settings.updated', s.settings.get());
  assert.deepEqual(heard, ['closed']);
  go(new Error('The provider refused.'));
  await phone;
  assert.deepEqual([heard, log.here(), voices.withVoice()], [['closed'], [callId], []], 'the call goes on without a voice');
  assert.ok((await pulled).closed);
});

/** The real engines from now on, up to the provider's door: the login's key is on its way until `go`. `out`: what then goes to a provider. */
function keyLookup({ s, voices }: Pick<ReturnType<typeof setup>, 's' | 'voices'>) {
  const out: string[] = [];
  let reads = 0;
  let go!: () => void;
  const held = new Promise<void>((resolve) => { go = resolve; });
  const gone = (url: unknown) => { out.push(String(url)); throw new Error('no network'); };
  Object.assign((voices as unknown as { deps: VoiceCallsDeps }).deps, { engine: undefined, fetch: async (url: unknown) => gone(url), connect: gone });
  Object.assign(s.accounts, { apiKey: async () => { reads++; await held; return 'sk-test'; } });
  return { out, go, reads: () => reads };
}

test('5.1.22: a voice whose login is still being read when the PC is removed reaches no provider, and nothing says it failed – also when the PC is back at once', async (t) => {
  for (const back of [false, true]) {
    const at = setup(t);
    const callId = await at.start();
    const { out, go, reads } = keyLookup(at);
    const offer = at.owner.call('calls.voiceOffer', { callId, sdp: OFFER });
    await settle();
    assert.equal(reads(), 1);
    at.remove();
    endCallsHere(at.s, REMOVED_REASON);
    if (back) clearRemovedHere(at.f.db);
    const lines = at.f.chats.messages(at.chat.id, { limit: 50 }).length;
    go();
    await assert.rejects(offer);
    await settle();
    assert.deepEqual([out, at.records()[0].voiceFailures, at.f.chats.messages(at.chat.id, { limit: 50 }).length - lines], [[], undefined, 0], `back: ${back}`);
  }
});

test('5.1.22: a voice that is being renewed, and one a device opens for itself, reach no provider after the removal either', async (t) => {
  const mute = setup(t);
  const callId = await mute.start();
  await mute.owner.call('calls.voiceOffer', { callId, sdp: OFFER });
  const own = setup(t);
  Object.assign(own.s, { catalog: { list: () => [{ provider: 'openai', model: 'gpt-realtime-mini', accounts: [] }] } });
  for (const [at, open] of [
    [mute, () => mute.owner.call('calls.voiceOffer', { callId, sdp: OFFER, renew: true })],
    [own, () => realtimeOf(own.s).open(own.chat.id, { key: 'pc', name: 'Office PC', personId: 'user:1' })],
  ] as const) {
    const { out, go, reads } = keyLookup(at);
    const opened = open();
    await settle();
    assert.equal(reads(), 1);
    at.remove();
    endCallsHere(at.s, REMOVED_REASON);
    go();
    await assert.rejects(opened as Promise<unknown>);
    assert.deepEqual(out, []);
  }
});

test('a call hung up while another device takes it over: the voice that ran ends with it instead of coming back', async (t) => {
  const { voices, heard, log, pulled, callId, go, phone } = await takingOver(t);
  log.end(callId);
  go();
  await phone;
  await settle();
  assert.deepEqual([voices.withVoice(), heard], [[], ['closed', 'closed']]);
  assert.equal((await pulled).closed, CALL_ENDED);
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
  const { f, owner, chat, records, start, log, elsewhere, remove } = setup(t);
  remove();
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

test('5.1.22: a voice that fails to close keeps no call open, neither its own nor the next one', async (t) => {
  const { f, s, records, voices, start, log } = setup(t);
  const other = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID, title: 'Second' });
  const first = await start();
  const second = log.start(other.id, PC);
  assert.deepEqual(new Set(log.here()), new Set([first, second]));
  voices.end = () => { throw new Error('the socket is gone'); };
  endCallsHere(s, REMOVED_REASON);
  assert.deepEqual(log.here(), []);
  assert.ok(records()[0].endedAt !== undefined && log.record(other.id, second)?.endedAt !== undefined);
});

/** Twilio at the PC's phone port: it asks for the call and opens its stream; the voice's service is asked and does not answer yet. */
async function phoneLine(t: { after: (fn: () => void) => void }, s: RuntimeServices) {
  s.numbers = phoneNumbers(s.bus, s.org.require('ag_alex'));
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => (String(url).startsWith('http://127.0.0.1:') ? real(url, init) : (asked.push(String(url)), new Promise(() => undefined)))) as typeof fetch;
  t.after(() => { globalThis.fetch = real; });
  const port = async () => (await phonePortState(s))!;
  const at = `127.0.0.1:${(await port()).port}`;
  const sid = (n: number) => `CA${String(n).repeat(32)}`;
  const dial = async (n: number): Promise<string> => {
    const params: Array<[string, string]> = [['AccountSid', LINE.accountSid], ['CallSid', sid(n)], ['From', '+12025550123'], ['To', LINE.receivingNumber]];
    const path = voicePath(LINE.routeId);
    return (await fetch(`http://${at}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': expectedSignature(TOKEN, `${LINE.publicUrl}${path}`, params) }, body: new URLSearchParams(params).toString() })).text();
  };
  const stream = async (n: number, twiml: string) => {
    const path = streamPath(LINE.routeId, /\/stream\/([A-Za-z0-9_-]+)"/.exec(twiml)![1]);
    const ws = new WebSocket(`ws://${at}${path}`, { headers: { 'X-Twilio-Signature': expectedSignature(TOKEN, `wss://phone.example.org${path}`, []) } });
    t.after(() => ws.terminate());
    const closed = new Promise<void>((resolve) => { ws.once('close', () => resolve()); });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    return { closed, begin: () => ws.send(JSON.stringify({ event: 'start', streamSid: 'MZ1', start: { callSid: sid(n), accountSid: LINE.accountSid, streamSid: 'MZ1', mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 } } })) };
  };
  const until = async (seen: () => boolean) => { for (let i = 0; i < 200 && !seen(); i++) await new Promise((resolve) => setTimeout(resolve, 25)); assert.ok(seen(), 'it came'); };
  return { asked, port, dial, stream, until };
}

test('5.1.22: a phone call the PC answers ends with its removal, and the next caller hears that nobody can answer', { timeout: 20_000 }, async (t) => {
  const { s, remove } = setup(t);
  const { asked, port, dial, stream, until } = await phoneLine(t, s);
  assert.deepEqual(admitNow(s), { ok: true, agentId: 'ag_alex' });
  const line = await stream(1, await dial(1));
  line.begin();
  await until(() => asked.length === 1);
  assert.equal((await port()).busy, true);
  remove();
  endCallsHere(s, REMOVED_REASON);
  await line.closed;
  await settle();
  const after = await port();
  assert.deepEqual([after.busy, after.stats.lastCall?.reason], [false, REMOVED_REASON]);
  assert.ok((await dial(2)).includes(UNAVAILABLE.en));
  assert.deepEqual([(await port()).stats.refused, asked.length], [{ removed: 1 }, 1], 'no second voice');
});

test('5.1.22: a phone call let in just before the removal gets no voice', { timeout: 20_000 }, async (t) => {
  const { s, remove } = setup(t);
  const { asked, port, dial, stream } = await phoneLine(t, s);
  const line = await stream(1, await dial(1));
  remove();
  endCallsHere(s, REMOVED_REASON);
  line.begin();
  await line.closed;
  const after = await port();
  assert.deepEqual([asked, after.busy, after.stats.lastCall], [[], false, undefined]);
});

test('5.1.22: a phone call whose login is still being read when the PC is removed reaches no provider', { timeout: 20_000 }, async (t) => {
  const at = setup(t);
  const { asked, dial, stream, until } = await phoneLine(t, at.s);
  const { go, reads } = keyLookup(at);
  const line = await stream(1, await dial(1));
  line.begin();
  await until(() => reads() === 1);
  at.remove();
  endCallsHere(at.s, REMOVED_REASON);
  go();
  await line.closed;
  await settle();
  assert.deepEqual(asked, []);
});

test('5.1.22: a recording stops with the removal; its sound stays on this PC, unheard and unposted, until the PC is in the company again', async (t) => {
  const { f, s, chat, log, remove } = setup(t);
  const heard: string[] = [];
  Object.assign(s, { stt: { hearFile: async (fileId: string) => { heard.push(fileId); return { text: 'See you' }; } } });
  const pc = { key: 'pc', name: 'office', signs: true as const };
  const recorder = recordingsOf(s)!;
  const { id } = await recorder.start(chat.id, log.start(chat.id, pc), pc);
  const sound = Uint8Array.of(26, 69, 223, 163);
  await recorder.audio(id, 'pc', sound);
  await recorder.speech(id, 'pc', { turn: 1, name: 'Anna', at: 0, data: new Uint8Array(3200).fill(7), done: false });
  const folder = path.join(s.paths.data, 'recordings');
  const kept = () => readdirSync(path.join(folder, id)).filter((name) => name !== 'log.jsonl').map((name) => [name, readFileSync(path.join(folder, id, name)).length]).sort();
  const files = kept();
  assert.equal(files.length, 2, 'the sound of all and Anna\'s turn');
  const posted = () => f.chats.messages(chat.id, { limit: 50 }).filter((message) => message.meta.recording);
  remove();
  endCallsHere(s, REMOVED_REASON);
  await recorder.settled();
  await settle();
  assert.equal(await finishRecordings(s), 0, 'nor at a start while it is removed');
  await recordingsOf(s)!.settled();
  assert.deepEqual([heard, posted().length, kept()], [[], 0, files]);
  clearRemovedHere(f.db);
  assert.equal(await finishRecordings(s), 1);
  await recordingsOf(s)!.settled();
  assert.deepEqual([heard.length, posted().length, existsSync(path.join(folder, id))], [1, 1, false], 'then it comes into its chat');
});

test('5.1.22: a phone port that is still opening when the calls stop closes again', async (t) => {
  const listen = LocalIngress.prototype.listen;
  const opened: Array<{ ingress: LocalIngress; ready: Promise<void> }> = [];
  LocalIngress.prototype.listen = function (port) { const ready = listen.call(this, port); opened.push({ ingress: this, ready }); return ready; };
  t.after(() => { LocalIngress.prototype.listen = listen; });
  const { s } = setup(t);
  stopCalls(s);
  await opened[0].ready;
  await settle();
  assert.deepEqual(opened.map((one) => one.ingress.port), [undefined]);
});

/** PC A takes PC B out while B is in a call. */
async function takenOut(t: { after: (fn: () => void) => void }, before: (b: Awaited<ReturnType<typeof companyOf>>['b']) => void = () => {}) {
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  b.org.add(agent('ag_ava', 'Ava'));
  const settings = b.s.settings as { get(): object } | undefined;
  Object.assign(b.s, { settings: { ...settings, get: () => ({ ...settings?.get(), profile: { name: 'Bea', timezone: 'UTC' } }) }, secrets: { redact: (text: string) => text } });
  const { log } = createCalls(b.s);
  t.after(() => stopCalls(b.s));
  const chat = b.s.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID } as never);
  const callId = log.start(chat.id, PC);
  assert.deepEqual([log.here(), b.dev.mesh.online(a.dev.identity.deviceId)], [[callId], true]);
  before(b);
  a.clock.advance(1000);
  a.dev.company.remove(b.dev.company.selfKey);
  await settle(30);
  return { here: log.here(), ended: log.record(chat.id, callId)?.endedAt !== undefined, linked: b.dev.mesh.online(a.dev.identity.deviceId) };
}

test('5.1.22: the removal itself reaches the calls: PC A takes PC B out, and B\'s call ends', async (t) => {
  assert.deepEqual(await takenOut(t), { here: [], ended: true, linked: false });
});

test('5.1.22: agents that fail to stop keep neither the call nor the link of the removed PC open', async (t) => {
  let tried = 0;
  const out = await takenOut(t, (b) => bindWorkStop(b.s, { endCalls() { tried++; throw new Error('the dispatcher is gone'); } } as never));
  assert.deepEqual([out, tried], [{ here: [], ended: true, linked: false }, 1]);
});
