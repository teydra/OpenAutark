// 7.1.18: one device talks in a call (A) while others start to take it over. A voice that still connects has no place in the
// call yet: A is heard, answers and may end until another voice stands, also when two start at once and both fail, in either
// order. The last start wins; what began before it makes room, whichever provider answers first.
// Owns: these assertions only. Never: a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { CALL_ENDED, RING_MS, TAKEN_OVER, callRecord, type CallDevice, type CallRecord } from '../../../src/shared/model/call.ts';
import type { LiveVoiceConfig } from '../../../src/shared/model/call-live.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import type { VoiceEngine, VoiceEngineEvents, VoiceEngineSession } from '../../../src/runtime/calls/realtime/engine.ts';
import { RealtimeCalls } from '../../../src/runtime/calls/realtime/session.ts';
import { socketCandidate, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { VoiceCalls, type VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeSession, liveSetup } from './live-fixture.ts';

const timers: Timers = { set: () => 0, clear: () => undefined };
const PC: CallDevice = { key: 'pc', name: 'Office PC', personId: 'user:1' };
const PHONE: CallDevice = { key: 'dev_phone', name: 'Pixel', personId: 'user:1' };
const TABLET: CallDevice = { key: 'dev_tablet', name: 'Tablet', personId: 'user:1' };
const ACCOUNT = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 } as never;
const settled = async () => { for (let round = 0; round < 5; round++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** One provider session: on its way until the test lets it stand or refuses it. */
interface Line { events: VoiceEngineEvents; closed: boolean; ready(): void; fail(): void }

/** Provider sessions the test opens by hand, in the order they were asked for. `deaf`: one that connects to the end although its start was given up. */
function provider(deaf = false): { engine: VoiceEngine; lines: Line[] } {
  const lines: Line[] = [];
  const engine: VoiceEngine = {
    id: 'fake',
    open: (_config, events, signal) => new Promise<VoiceEngineSession>((resolve, reject) => {
      const line: Line = {
        events, closed: false, fail: () => reject(new Error('The provider refused.')),
        ready: () => resolve({ sendAudio() {}, interrupt() {}, inform() {}, redirect() {}, setQuiet() {}, addText() {}, close: () => { line.closed = true; } }),
      };
      if (!deaf) signal?.addEventListener('abort', () => reject(new Error('given up')), { once: true });
      lines.push(line);
    }),
  };
  return { engine, lines };
}

/** Ava's ring, answered on the PC: A talks. */
async function talking(options: { deaf?: boolean } = {}) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  Object.assign(h.services, {
    accounts: { list: () => [ACCOUNT], get: () => ACCOUNT, apiKey: async () => 'sk-test' },
    catalog: { list: () => [{ provider: 'openai', model: 'gpt-realtime-mini', accounts: [] }] },
    settings: { get: () => ({ profile: { name: 'Gerd' }, routing: { allowPaidFallback: true } }) },
  });
  const services = h.services as RuntimeServices;
  const { engine, lines } = provider(options.deaf);
  const log = new CallLog(() => services);
  const voices = new VoiceCalls({ services: () => services, log, fetch: () => Promise.reject(new Error('no network')), connect: (() => { throw new Error('no socket'); }) as never, socketEngine: () => engine });
  const realtime = new RealtimeCalls({ services: () => services, log, timers, voices: () => voices });
  const ring: CallRecord = { id: 'call_ring', participant: 'agent:ag_ava', name: 'Ava', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ava', why: 'Logo', until: h.clock.now() + RING_MS } };
  const row = h.chats.send({ conversationId: chat.id, body: 'Ava calls: Logo', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ava calls: Logo' }, call: ring } });
  /** A device's start, up to the provider. `line`: its provider session; `done`: how the start ended – its session's id, or why not. */
  const start = async (device: CallDevice, signal?: AbortSignal) => {
    const at = lines.length;
    const done = realtime.open(chat.id, device, signal, 'call_ring').then((opened) => opened.sessionId, (error: Error) => error.message);
    await settled();
    assert.equal(lines.length, at + 1, `${device.name} is at the provider`);
    return { line: lines[at], done, ready: async () => { lines[at].ready(); const id = await done; await settled(); return id; }, fail: async () => { lines[at].fail(); const why = await done; await settled(); return why; } };
  };
  /** What a device's page hears now. */
  const news = async (sessionId: string, device: CallDevice, after = 0) => { const pull = await realtime.pull(sessionId, device.key, after, AbortSignal.abort()); return { types: pull.events.map((event) => event.type), next: pull.next, closed: pull.closed }; };
  const wrote = (text: string) => h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.body === text).length;
  const a = await start(PC);
  const id = await a.ready();
  await news(id, PC); // its page took it up
  return { ...h, chat, log, voices, realtime, lines, start, news, wrote, a: { id, line: a.line }, record: () => callRecord(h.chats.message(row.id)!)! };
}

/** A is the call's voice: what it hears is a line of the chat, its page has the news, and the seam knows it. words end with a full stop: open ones would go on the line before (live/utterance.ts). */
async function assertTalks(h: Awaited<ReturnType<typeof talking>>, words: string) {
  const { next } = await h.news(h.a.id, PC);
  h.a.line.events.heard(words);
  h.a.line.events.answerStarted();
  assert.equal(h.wrote(words), 1, `"${words}" is in the chat`);
  assert.deepEqual(await h.news(h.a.id, PC, next), { types: ['speaking'], next: next + 1, closed: undefined }, 'its page hears that the voice answers');
  assert.deepEqual([h.a.line.closed, h.voices.withVoice(), h.voices.sessionOf('call_ring') !== undefined], [false, ['call_ring'], true]);
  assert.equal(h.record().participant, 'device:pc', 'the call is still on the PC');
}

for (const [name, first, second] of [['the first, then the second', 0, 1], ['the second, then the first', 1, 0]] as const) {
  test(`7.1.18: two devices take the call over at once and both fail – ${name}: the voice that ran talks on`, async () => {
    const h = await talking();
    const takers = [await h.start(PHONE), await h.start(TABLET)];
    await assertTalks(h, 'While both connect.');
    assert.match(await takers[first].fail(), /The provider refused/);
    await assertTalks(h, 'One is left.');
    assert.match(await takers[second].fail(), /The provider refused/);
    await assertTalks(h, 'Both are gone.');
    h.realtime.close(h.a.id, 'pc'); // and the person can still hang up
    assert.deepEqual([h.a.line.closed, h.voices.withVoice(), h.log.here()], [true, [], []]);
  });
}

test('7.1.18: two take-overs that both work: each has the call when it stands, the last one keeps it', async () => {
  const h = await talking();
  const phone = await h.start(PHONE), tablet = await h.start(TABLET);
  const phoneId = await phone.ready();
  assert.deepEqual([h.a.line.closed, phone.line.closed, h.record().participant], [true, false, 'device:dev_phone']);
  assert.equal((await h.news(h.a.id, PC)).closed, TAKEN_OVER);
  phone.line.events.heard('On the phone');
  assert.equal(h.wrote('On the phone'), 1);
  const tabletId = await tablet.ready();
  assert.deepEqual([phone.line.closed, tablet.line.closed, h.record().participant], [true, false, 'device:dev_tablet']);
  assert.equal((await h.news(phoneId, PHONE)).closed, TAKEN_OVER);
  phone.line.events.heard('Too late');
  tablet.line.events.heard('On the tablet');
  assert.deepEqual([h.wrote('Too late'), h.wrote('On the tablet'), (await h.news(tabletId, TABLET)).closed], [0, 1, undefined]);
});

for (const deaf of [false, true]) {
  test(`7.1.18: the later start stands first: the earlier one is over and takes nothing back${deaf ? ' (its provider connects all the same)' : ''}`, async () => {
    const h = await talking({ deaf });
    const phone = await h.start(PHONE), tablet = await h.start(TABLET);
    const tabletId = await tablet.ready();
    assert.equal(await phone.ready(), TAKEN_OVER);
    if (deaf) assert.equal(phone.line.closed, true, 'a session that came too late is closed');
    tablet.line.events.heard('On the tablet');
    assert.deepEqual([h.a.line.closed, tablet.line.closed, h.wrote('On the tablet'), h.record().participant], [true, false, 1, 'device:dev_tablet']);
    assert.equal((await h.news(tabletId, TABLET)).closed, undefined);
    assert.ok(h.voices.sessionOf('call_ring'));
  });
}

test('7.1.18: one device starts twice while another talks: only its second start goes on', async () => {
  const h = await talking({ deaf: true });
  const once = await h.start(PHONE), again = await h.start(PHONE);
  const id = await again.ready();
  assert.equal(await once.ready(), TAKEN_OVER);
  assert.deepEqual([h.a.line.closed, once.line.closed, again.line.closed], [true, true, false], 'one voice, not two');
  again.line.events.heard('Once');
  assert.deepEqual([h.wrote('Once'), (await h.news(id, PHONE)).closed], [1, undefined]);
});

test('7.1.18: a start that is refused does no harm to the same device\'s take-over that still connects', async () => {
  const h = await talking();
  const phone = await h.start(PHONE);
  await assert.rejects(h.realtime.open(h.chat.id, PHONE, AbortSignal.abort(), 'call_ring'), /The device left/);
  await assert.rejects(h.realtime.open(h.chat.id, PHONE), /already runs in this chat/); // a call of its own, beside the one that runs
  const id = await phone.ready();
  phone.line.events.heard('Still my call');
  assert.deepEqual([h.wrote('Still my call'), (await h.news(id, PHONE)).closed, h.record().participant], [1, undefined, 'device:dev_phone']);
});

test('7.1.18: the voice that runs is lost while another device connects: its page hears it at once, and the other voice still comes', async () => {
  const h = await talking();
  const phone = await h.start(PHONE);
  h.a.line.events.closed('socket gone');
  assert.ok((await h.news(h.a.id, PC)).closed, 'the page on the PC knows');
  assert.deepEqual([h.log.here(), h.voices.withVoice()], [['call_ring'], ['call_ring']], 'the call goes on, a voice is on its way');
  const id = await phone.ready();
  phone.line.events.heard('Here I am');
  assert.deepEqual([h.wrote('Here I am'), (await h.news(id, PHONE)).closed, h.record().participant], [1, undefined, 'device:dev_phone']);
});

for (const deaf of [false, true]) {
  test(`7.1.18: the call ends while a second voice connects: neither runs on${deaf ? ' (its provider connects all the same)' : ''}`, async () => {
    const h = await talking({ deaf });
    const phone = await h.start(PHONE);
    h.log.end('call_ring');
    await settled();
    assert.deepEqual([h.a.line.closed, h.voices.withVoice(), (await h.news(h.a.id, PC)).closed], [true, [], CALL_ENDED]);
    assert.equal(await phone.ready(), CALL_ENDED);
    if (deaf) assert.equal(phone.line.closed, true);
    assert.deepEqual([h.voices.withVoice(), h.log.here()], [[], []]);
  });
}

test('7.1.18: the device that takes the call leaves while its voice connects: the voice that ran talks on', async () => {
  const h = await talking({ deaf: true });
  const gone = new AbortController();
  const phone = await h.start(PHONE, gone.signal);
  gone.abort();
  assert.equal(await phone.ready(), 'The device left.');
  assert.equal(phone.line.closed, true);
  await assertTalks(h, 'Still here.');
});

test('7.1.18: a device whose stay is over when its voice stands does not get the call: the voice that ran talks on', async () => {
  const h = await talking();
  const stay = { ...PHONE, stay: 'stay_1' } as CallDevice;
  const phone = await h.start(stay);
  h.log.hangUp('call_ring', PHONE.key, 'stay_1'); // hung up on the phone before its voice came
  assert.match(await phone.ready(), /hung up already/);
  assert.equal(phone.line.closed, true);
  await assertTalks(h, 'Nobody took it.');
});

test('7.1.18: two people answer one ring at once: who stands first has the voice, the other is in the call beside it', async () => {
  const h = await talking();
  h.log.end('call_ring');
  await settled();
  const now = h.clock.now();
  h.chats.send({ conversationId: h.chat.id, body: 'Ava calls', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ava calls' }, call: { id: 'call_two', participant: 'agent:ag_ava', name: 'Ava', startedAt: now, lines: [], ring: { by: 'ag_ava', why: 'Logo', until: now + RING_MS } } } });
  const answer = (device: CallDevice) => h.realtime.open(h.chat.id, device, undefined, 'call_two').then((opened) => opened.sessionId, (error: Error) => error.message);
  const mine = answer(PC);
  await settled();
  const theirs = answer({ key: 'dev_other', name: 'Other', personId: 'user:2' });
  await settled();
  const [first, second] = h.lines.slice(-2);
  first.ready();
  const id = await mine;
  second.ready();
  assert.match(await theirs, /you are in the call/);
  assert.deepEqual([first.closed, second.closed], [false, true]);
  first.events.heard('Mine');
  assert.deepEqual([h.wrote('Mine'), (await h.news(id, PC)).closed, h.log.holder('call_two')], [1, undefined, h.log.who('pc')]);
});

// ------------------------------------------------------------------ on the real hub

const CALL = 'call_1';
const CONFIG: LiveVoiceConfig = { engine: 'gpt-realtime', model: 'gpt-realtime-mini', instructions: 'I am Ava.', context: '', history: [], tools: false };

/** The live parts with a running call that `holder` holds. */
function onHub(deps: Partial<VoiceCallsDeps>, candidates: EngineCandidate[] = []) {
  const s = liveSetup();
  Object.assign(s.services, {
    accounts: { ...s.services.accounts, list: () => [], get: () => ACCOUNT, apiKey: async () => 'sk-test' },
    settings: { ...s.services.settings, get: () => ({ profile: { name: 'Gerd' }, voice: {}, routing: { allowPaidFallback: true } }) },
  });
  const at = { holder: 'device:pc' };
  Object.assign(s.log, { running: () => [{ callId: CALL, conversationId: s.call }], holder: () => at.holder, who: (key: string) => `device:${key}` });
  const voices = new VoiceCalls({ services: () => s.services, log: s.log as unknown as VoiceCallsDeps['log'], fetch: async () => { throw new Error('no network'); }, connect: (() => { throw new Error('no socket'); }) as never, hub: () => s.hub, ...deps });
  voices.candidates = () => candidates;
  const entry = s.startCall(CALL);
  const open = (leg: string) => voices.openSocket({ callId: CALL, conversationId: s.call, leg, agentId: 'ag_ava', candidate: socketCandidate({ account: ACCOUNT, model: CONFIG.model }), config: CONFIG, takes: leg !== 'pc', claim: () => { at.holder = `device:${leg}`; }, onAudio: () => undefined, onInterrupt: () => undefined }, {});
  return { ...s, voices, entry, open };
}

test('7.1.18: the hub keeps the voice that runs while two others connect and fail, and gets the one that stands', async () => {
  const { engine, lines } = provider();
  const s = onHub({ socketEngine: () => engine });
  const a = s.open('pc');
  await settled();
  lines[0].ready();
  await a;
  const session = s.entry.session;
  assert.ok(session);
  const refused = [assert.rejects(s.open('dev_phone')), assert.rejects(s.open('dev_tablet'))];
  await settled();
  lines[0].events.heardPartial('Hello');
  assert.equal(s.entry.state.caption.some((line) => line.text.includes('Hello')), true, 'what it hears shows while they connect');
  lines[1].fail();
  lines[2].fail();
  await Promise.all(refused);
  assert.equal(s.entry.session, session);
  lines[0].events.heardPartial('Hello again');
  assert.equal(s.entry.state.caption.some((line) => line.text.includes('Hello again')), true, 'and after they failed');
  const phone = s.open('dev_phone');
  await settled();
  lines[3].ready();
  assert.equal((await phone).hub, true);
  assert.notEqual(s.entry.session, session);
  s.voices.stop();
});

test('7.1.18: a live voice on one device talks on until the other device\'s voice stands; on its own device it gives way at once', async () => {
  const { engine, lines } = provider();
  const sessions: Array<ReturnType<typeof fakeSession>> = [];
  const live = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
  const s = onHub({
    engine: (candidate) => candidate.offer.id === 'codex-live'
      ? { id: 'codex-live', open: async () => { const session = fakeSession(); sessions.push(session); return { session, answer: 'v=0' }; } }
      : { id: 'gpt-realtime', open: async (_config, sink) => { await engine.open({} as never, sink as never); return { session: fakeSession() }; } },
  }, [live]);
  await s.voices.connect(CALL, 'pc', 'v=0');
  const refused = assert.rejects(s.open('dev_phone'));
  await settled();
  lines[0].fail();
  await refused;
  assert.deepEqual([sessions[0].said.includes('close'), s.entry.hasOwnProperty('voices') && s.entry.voices.size], [false, 1], 'a take-over that failed did it no harm');
  const phone = s.open('dev_phone');
  await settled();
  assert.equal(sessions[0].said.includes('close'), false);
  lines[1].ready();
  await phone;
  assert.deepEqual([sessions[0].said.includes('close'), s.entry.voices.size], [true, 1]);

  const own = onHub({ engine: (candidate) => candidate.offer.id === 'codex-live' ? { id: 'codex-live', open: async () => { const session = fakeSession(); sessions.push(session); return { session, answer: 'v=0' }; } } : { id: 'gpt-realtime', open: () => new Promise(() => undefined) } }, [live]);
  await own.voices.connect(CALL, 'pc', 'v=0');
  void own.open('pc');
  await settled();
  assert.equal(sessions[1].said.includes('close'), true, 'one device never has two voices');
});
