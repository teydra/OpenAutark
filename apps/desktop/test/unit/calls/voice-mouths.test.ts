// M-1 (REVIEW H1, H3; PROBE-A1): several voice sessions in one call. The hub holds them by agent with one ear; a
// post or a status line reaches the one of its agent, and one that ends leaves the others. VoiceCalls opens an
// agent's own mouth beside the shared voice without closing it, and only the shared voice's end hands the device on. A
// one-voice call behaves as before (the rest of test/unit/calls). The mute watchdog renews a shared WebRTC session that took
// a tell and started no answer within MUTE_MS – through its leg's new offer, with the tell sent again; a mouth it closes.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ARRIVAL, MOUTH, OUTPUT_CUT, SHARED_VOICE,VOICE_ENDED, VOICE_RENEW,type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession, type VoiceMouth } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, callRowId, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { stopVoice, voiceCallsOf, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import type { EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { LIVE_VOICES, liveVoice } from '../../../src/runtime/calls/voice/live-voices.ts';
import { REFUSED_MS } from '../../../src/runtime/calls/realtime/newest.ts';
import { MUTE_MS, MUTE_RENEWS, RENEW_MS, VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { GPT_LIVE_MODEL, type LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { AUDIO_PORT_LEG } from '../../../src/shared/model/call.ts';
import { mouthVoice } from '../../../src/runtime/calls/voice/voice-setup.ts';
import { agent, harness } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { fakeConnect } from './fake-socket.ts';
import { ClockTimers, VOICE, fakeSession, liveSetup } from './live-fixture.ts';

// ------------------------------------------------------------------ the hub

/** A call with Ava (lead, shared voice) and Ben (his own mouth). */
function twoVoices() {
  const s = liveSetup();
  const entry = s.startCall();
  s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  const shared = fakeSession();
  const ben = fakeSession();
  const sharedSink = s.hub.attachVoice('call_1', shared, VOICE);
  const benSink = s.hub.attachVoice('call_1', ben, VOICE, { agentId: 'ag_ben' });
  return { s, entry, shared, ben, sharedSink, benSink };
}

test('M-1 hub: two sessions in one call – the shared voice is the ear, a post and a line belong to the voice of its agent', async () => {
  const { s, entry, shared, ben, sharedSink, benSink } = twoVoices();
  assert.deepEqual([...entry.voices.keys()], [SHARED_VOICE, 'ag_ben']);
  assert.equal(entry.ear, SHARED_VOICE);
  assert.equal(entry.session, shared, 'the ear\'s session');

  s.chats.send({ conversationId: s.call, body: 'The build is green.', authorId: 'ag_ben', authorKind: 'agent', deliver: false });
  s.chats.send({ conversationId: s.call, body: 'The site is up.', authorId: 'ag_ava', authorKind: 'agent', deliver: false });
  await s.flush();
  assert.ok(ben.said.some((line) => line.startsWith('tell:') && line.includes('The build is green.')), 'Ben\'s post goes to his own mouth');
  assert.ok(!ben.said.some((line) => line.includes('The site is up.')));
  assert.ok(shared.said.some((line) => line.startsWith('tell:') && line.includes('The site is up.')), 'Ava\'s post to the shared voice');
  assert.ok(!shared.said.some((line) => line.includes('The build is green.')));

  benSink.said('I checked the logs.', { words: 4 });
  sharedSink.said('Hello Ben.', { words: 2 });
  const voiceLines = entry.lines.filter((line) => line.who === 'voice').map((line) => `${line.agentId}: ${line.text}`);
  assert.deepEqual(voiceLines, ['ag_ben: I checked the logs.', 'ag_ava: Hello Ben.'], 'a mouth speaks as its agent, the shared voice as the speaker');

  benSink.answerStarted();
  assert.equal(entry.state.agents.find((one) => one.agentId === 'ag_ben')?.speaking, true);
  assert.equal(entry.state.agents.find((one) => one.agentId === 'ag_ava')?.speaking, undefined);

  // one ear per call (H3): what Ben's mouth hears is no line; the shared voice's is
  benSink.heard('Nimm den Server', 'person-mic');
  sharedSink.heard('Nimm den Server', 'person-mic');
  assert.equal(entry.lines.filter((line) => line.who === 'person').length, 1);
});

test('hub, 7.1.39: a renewal with another model – the call shows it and its lines name it; everything else stays', () => {
  const { s, entry, sharedSink } = twoVoices();
  sharedSink.said('Hello Ben.', { words: 2 });
  const before = entry.state.voice!;
  s.hub.setVoiceModel('call_1', 'gpt-live-tested');
  assert.deepEqual(entry.state.voice, { ...before, model: 'gpt-live-tested' });
  s.hub.setVoiceModel('call_none', 'gpt-live-tested'); // a call that is over: nothing
  sharedSink.said('And hello again.', { words: 3 });
  const models = s.chats.messages(s.call, { limit: 10 }).map((message) => (message.meta as { model?: string } | undefined)?.model);
  assert.deepEqual(models.filter(Boolean), [before.model, 'gpt-live-tested']);
});

test('M-1 hub: a status line goes to the voice of its agent', () => {
  const { s, shared, ben } = twoVoices();
  s.bus.emit('agent.activity', { active: [{ agentId: 'ag_ben', runId: 'run_b', startedAt: s.clock.now(), conversationId: 'task_b', note: '' }] });
  assert.ok(ben.said.some((line) => line.startsWith('inform[status:ag_ben]')), 'Ben\'s status to his mouth');
  assert.ok(!shared.said.some((line) => line.startsWith('inform[status:ag_ben]')), 'not to the shared voice');
});

test('M-1 hub: one session that ends leaves the other – its agent falls back to the shared voice', async () => {
  const { s, entry, shared, ben, benSink, sharedSink } = twoVoices();
  benSink.closed();
  assert.deepEqual([...entry.voices.keys()], [SHARED_VOICE]);
  assert.equal(entry.session, shared);
  s.chats.send({ conversationId: s.call, body: 'Tests pass.', authorId: 'ag_ben', authorKind: 'agent', deliver: false });
  await s.flush();
  assert.ok(shared.said.some((line) => line.includes('Tests pass.')), 'Ben\'s post now goes to the shared voice');
  assert.ok(!ben.said.some((line) => line.includes('Tests pass.')));
  sharedSink.closed();
  assert.equal(entry.voices.size, 0);
  assert.equal(entry.session, undefined);
});

test('M-1 hub: a session replaced under its key – the old one\'s end leaves the new one', () => {
  const s = liveSetup();
  const entry = s.startCall();
  const old = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const next = fakeSession();
  s.hub.attachVoice('call_1', next, VOICE); // a reconnect
  old.closed();
  assert.equal(entry.session, next);
});

// ------------------------------------------------------------------ VoiceCalls

const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
const DEVICE = { key: 'pc-1', name: 'PC' };
const KEY = { id: 'acc_key', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as Account;
const NEWER = 'gpt-live-9';

/** VoiceCalls on a fake engine and a fake hub that records every attach; `account`: the one login there is, `listed`: the models it lists; `fetch`: the real engines on that network instead. */
function voices(account: Account = plan, listed: string[] = [], fetch?: LiveFetch) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Stan' }, voice: { realtime: 'auto' }, routing: { allowPaidFallback: true } }) },
    accounts: { list: () => [account], get: () => account, apiKey: async () => 'sk-test' },
    catalog: { list: () => listed.map((model) => ({ provider: account.provider, model, accounts: [] })) },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const timers = new ClockTimers(h.clock);
  const shown: string[] = []; // the models the hub was told after the attach
  const opened: Array<{ session: LiveVoiceSession & { said: string[] }; events: LiveVoiceEvents; offer?: string; voice?: string; model: string }> = [];
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (config, events, media) => {
    opened.push({ session: fakeSession(), events, offer: media.offer, voice: config.voice, model: candidate.model });
    return { session: opened.at(-1)!.session, answer: `v=0 answer ${opened.length}`, model: candidate.model };
  } });
  const attached: Array<{ session: LiveVoiceSession; mouth?: VoiceMouth; closed: Array<string | undefined> }> = [];
  const hub = { setVoiceModel: (_callId: string, model: string) => { shown.push(model); }, attachVoice: (_callId: string, session: LiveVoiceSession, _voice: unknown, mouth?: VoiceMouth) => {
    const one = { session, mouth, closed: [] as Array<string | undefined> };
    attached.push(one);
    return { heardPartial: () => undefined, heard: () => undefined, said: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined,
      delegated: () => undefined, toolCall: async () => '', usage: () => undefined, error: () => undefined, closed: (reason?: string) => { one.closed.push(reason); } } as LiveVoiceEvents;
  } };
  const voice: VoiceCalls = new VoiceCalls({ services: () => services, log, fetch: fetch ?? (async () => { throw new Error('no network'); }), connect: fakeConnect().connect, engine: fetch ? undefined : engine, timers, hub: () => hub as never });
  const control: Array<Record<string, unknown>> = [];
  h.bus.on('calls.voiceControl' as never, ((data: { event: Record<string, unknown> }) => { control.push(data.event); }) as never);
  const start = async (device = DEVICE) => { const callId = log.start(chat.id, device); await voice.connect(callId, device.key, 'v=0 offer'); return callId; };
  return { h, log, voice, timers, opened, attached, shown, control, start, chat };
}

test('M-1 VoiceCalls: a mouth opens beside the shared voice without closing it; its end ends only itself', async () => {
  const v = voices();
  const callId = await v.start();
  await v.voice.connect(callId, DEVICE.key, 'v=0 offer 2', { agentId: 'ag_ben' });
  assert.equal(v.opened.length, 2);
  assert.ok(!v.opened[0].session.said.includes('close'), 'the shared voice stays open');
  assert.deepEqual(v.attached.map((one) => one.mouth?.agentId), [undefined, 'ag_ben']);
  assert.ok(v.voice.sessionOf(callId));
  assert.ok(v.voice.sessionOf(callId, 'ag_ben'));

  v.opened[1].events.closed('lost'); // Ben's mouth drops
  assert.equal(v.voice.sessionOf(callId, 'ag_ben'), undefined);
  assert.ok(v.voice.sessionOf(callId), 'the shared voice goes on');
  assert.deepEqual(v.attached[1].closed, ['lost']);
  assert.deepEqual(v.attached[0].closed, []);
  assert.ok(!v.control.some((event) => event.type === VOICE_ENDED), 'the leg goes on');
  assert.equal(v.log.running().some((one) => one.callId === callId), true);

  await v.voice.connect(callId, DEVICE.key, 'v=0 offer 3', { agentId: 'ag_ben' });
  v.control.length = 0;
  v.opened[0].events.closed('lost'); // the shared voice drops: its mouths end too (F3)
  assert.ok(v.control.some((event) => event.type === VOICE_ENDED));
  assert.equal(v.voice.sessionOf(callId, 'ag_ben'), undefined);
  assert.deepEqual(v.control.filter((event) => event.type === MOUTH), [{ type: MOUTH, agentId: 'ag_ben', open: false }]);
  assert.ok(v.opened[2].session.said.includes('close'));
  // an offer of the device that was still on its way: no shared voice to stand beside, no mouth
  await assert.rejects(v.voice.connect(callId, DEVICE.key, 'v=0 late', { agentId: 'ag_ben' }));
  assert.equal(v.opened.length, 3);
  v.voice.stop();
});

test('M-1 VoiceCalls: one-voice call unchanged – a new leg replaces every voice, the call\'s end closes them all', async () => {
  const v = voices();
  const callId = await v.start();
  await v.voice.connect(callId, DEVICE.key, 'v=0 offer', { agentId: 'ag_ben' });
  await v.voice.connect(callId, DEVICE.key, 'v=0 reconnect'); // a reconnect of the leg
  assert.ok(v.opened[0].session.said.includes('close'));
  assert.ok(v.opened[1].session.said.includes('close'), 'a new leg replaces the mouths too');
  assert.equal(v.voice.sessionOf(callId, 'ag_ben'), undefined);
  v.log.end(callId);
  assert.ok(v.opened[2].session.said.includes('close'));
  assert.equal(v.voice.sessionOf(callId), undefined);
});

test('F3 connect: a mouth needs the plan voice and a free slot; the shared voice is not touched', async () => {
  const keyed = { ...plan, id: 'acc_key', provider: 'openai', auth: 'api_key', planVoice: undefined } as Account;
  const api = voices(keyed); // the shared voice runs on the API key; a mouth would bill its open time
  const apiCall = await api.start();
  await assert.rejects(api.voice.connect(apiCall, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' }));
  assert.equal(api.opened.length, 1);
  assert.ok(!api.opened[0].session.said.includes('close'));
  api.voice.stop();

  const v = voices();
  const callId = await v.start();
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
  await assert.rejects(v.voice.connect(callId, DEVICE.key, 'v=0 mouth 2', { agentId: 'ag_cleo' }));
  assert.equal(v.opened.length, 2);
  assert.ok(!v.opened.some((one) => one.session.said.includes('close')));
  v.voice.stop();
});

test('F3: a mouth\'s device hears every end it did not ask for; a cut is the shared voice\'s only', async () => {
  const v = voices();
  const callId = await v.start();
  const cuts: boolean[] = [];
  v.voice.onCut(callId, (on) => { cuts.push(on); });
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth again', { agentId: 'ag_ben' });
  assert.deepEqual(v.control, [], 'its own new offer replaced it: no close for the peer that is being opened');

  v.voice.cut(callId, true);
  assert.deepEqual(v.control, [{ type: OUTPUT_CUT, on: true }], 'it names no mouth');
  assert.deepEqual(cuts, [true]);

  v.control.length = 0; // the hub closes it for a newer grant: its engine's session reports the end
  const mouth = v.opened[2];
  mouth.session.close = () => { mouth.session.said.push('close'); mouth.events.closed(); };
  v.attached[2].session.close();
  assert.deepEqual(v.control, [{ type: MOUTH, agentId: 'ag_ben', open: false }]);
  assert.equal(v.voice.sessionOf(callId, 'ag_ben'), undefined);

  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth 3', { agentId: 'ag_ben' });
  v.control.length = 0;
  v.log.end(callId); // the call's end closes all of them
  assert.ok(v.opened[0].session.said.includes('close') && v.opened[3].session.said.includes('close'));
  assert.deepEqual(v.control, [{ type: MOUTH, agentId: 'ag_ben', open: false }]);
});

test('the shared WebRTC voice answers as the agent who rang, even when someone else leads the chat', async () => {
  const v = voices();
  v.h.org.require('ag_ava').voice = { name: 'cedar' };
  v.h.org.require('ag_ben').voice = { name: 'verse' };
  const id = v.log.start(v.chat.id, DEVICE);
  const s = v.h.services as unknown as RuntimeServices;
  const now = s.clock.now();
  assert.ok(writeCallRow(s, callRowId(s, v.chat.id, id)!, (row) => ({
    ...row, ring: { by: 'ag_ben', why: 'Review', until: now + 30_000, answeredAt: now },
  })));
  await v.voice.connect(id, DEVICE.key, 'v=0 offer');
  assert.equal(v.opened[0].voice, 'verse');
  v.voice.stop();
});

test('a configured second voice cannot sound like the shared voice on the ChatGPT plan', async () => {
  for (const [lead, second] of [['cedar', 'cedar'], ['alloy', 'marin'], ['cove', 'verse'], ['cedar', 'verse']]) {
    const v = voices();
    v.h.org.require('ag_ava').voice = { name: lead };
    v.h.org.require('ag_ben').voice = { name: second };
    const callId = await v.start();
    await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
    const [shared, own] = v.opened.map((o) => liveVoice(o.voice, 'codex'));
    assert.notEqual(own, shared, lead + ' and ' + second);
    if (lead === 'cedar' && second === 'verse') assert.equal(own, liveVoice(second, 'codex'));
    v.voice.stop();
  }
});

test('F3 own voice: a mouth sounds unlike the shared voice, the same each time; the agent\'s own voice wins', async () => {
  const v = voices();
  const callId = await v.start();
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth again', { agentId: 'ag_ben' });
  const shared = liveVoice(v.opened[0].voice, 'codex');
  assert.ok(LIVE_VOICES.includes(v.opened[1].voice!));
  assert.notEqual(v.opened[1].voice, shared);
  assert.equal(v.opened[2].voice, v.opened[1].voice);
  for (const id of ['ag_ben', 'ag_ava', 'ag_cleo', 'x', 'y', 'z']) for (const route of ['codex', 'public'] as const) {
    for (const taken of LIVE_VOICES.map((name) => liveVoice(name, route))) assert.notEqual(liveVoice(mouthVoice(undefined, id, taken, route), route), taken, `${id} beside ${taken} on ${route}`);
  }
  assert.equal(mouthVoice('Verse', 'ag_ben', 'marin'), 'verse');
  assert.notEqual(liveVoice(mouthVoice('marin', 'ag_ben', 'marin')), 'marin', 'the shared voice\'s own is no mouth voice');
  assert.equal(mouthVoice('nobody', 'ag_ben', shared, 'codex'), v.opened[1].voice, 'a voice Live does not know: as if unset');
  v.voice.stop();
});

test('M-1 watchdog: a tell with no answer in 3 s renews the session through its leg; the tell goes again, the hub keeps its session', async () => {
  const v = voices();
  const callId = await v.start();
  const session = v.attached[0].session;
  session.redirect('I am Ava, quiet rules.');
  session.inform('Status of Ava: building', 'status:ag_ava');
  session.tell('Say: the build is done.');
  v.timers.advance(MUTE_MS - 1);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), []);
  v.timers.advance(1);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), [{ type: VOICE_RENEW }], 'the device leg is asked to offer again');

  const answer = await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.equal(answer.sdp, 'v=0 answer 2');
  assert.equal(v.opened[1].offer, 'v=0 renewed');
  assert.ok(v.opened[0].session.said.includes('close'), 'the mute one closes – it would bill its open time');
  assert.deepEqual(v.opened[1].session.said, ['redirect: I am Ava, quiet rules.', 'inform[status:ag_ava]: Status of Ava: building', 'tell: Say: the build is done.']);
  assert.equal(v.attached.length, 1, 'the hub keeps the same session object');
  session.tell('And the tests too.');
  assert.equal(v.opened[1].session.said.at(-1), 'tell: And the tests too.', 'it forwards to the new one');
  v.opened[0].events.closed('gone'); // the old one's late end goes nowhere
  assert.ok(v.voice.sessionOf(callId));

  v.opened[1].events.answerStarted(); // it speaks: not mute
  v.timers.advance(MUTE_MS * 2);
  assert.equal(v.control.filter((event) => event.type === VOICE_RENEW).length, 1, 'no second renewal');
  v.voice.stop();
});

/** OpenAI's session creation: every model opens; `asked` in order. */
function liveApi() {
  const asked: string[] = [];
  const fetch: LiveFetch = async (_url, init) => {
    if (init.body) asked.push(String(JSON.parse(init.body).session.model));
    return { status: 201, headers: { get: () => null }, text: async () => JSON.stringify({ session: { id: `sess_${asked.length}` }, transport: { sdp: 'v=0 answer' } }) };
  };
  return { asked, fetch };
}

test('watchdog, 7.1.39: a newer GPT-Live model that opens and never answers – the renewal takes the tested one, and so does the next call', async () => {
  const api = liveApi();
  const v = voices(KEY, [NEWER, GPT_LIVE_MODEL], api.fetch);
  const callId = await v.start();
  assert.deepEqual(api.asked, [NEWER]);
  v.attached[0].session.tell('Say: the build is done.');
  v.timers.advance(MUTE_MS);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), [{ type: VOICE_RENEW }]);
  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.deepEqual(api.asked, [NEWER, GPT_LIVE_MODEL], 'not the silent one again');
  assert.deepEqual(v.shown, [GPT_LIVE_MODEL], 'the call shows the model that speaks now');
  assert.equal(v.attached.length, 1, 'and keeps its session');
  v.log.end(callId);
  v.log.end(await v.start());
  assert.deepEqual(api.asked.slice(2), [GPT_LIVE_MODEL], 'the next call does not begin with three silent seconds');
  v.h.clock.advance(REFUSED_MS);
  await v.start();
  assert.deepEqual(api.asked.slice(3), [NEWER], 'after the hour it gets its chance again');
  v.voice.stop();
});

test('arrival, 7.1.39: a device without sound renews on the same newer model – the model did speak', async () => {
  const v = voices(KEY, [NEWER, GPT_LIVE_MODEL]);
  const callId = await v.start();
  v.voice.relayed(callId, DEVICE.key, [{ type: ARRIVAL }]);
  v.opened[0].events.answerStarted();
  v.timers.advance(3_000);
  v.opened[0].events.said('The build went through and the page is online.', { words: 9 });
  v.timers.advance(2_000);
  v.voice.relayed(callId, DEVICE.key, [{ type: ARRIVAL, ms: 60_000 }]);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), [{ type: VOICE_RENEW }]);
  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.deepEqual(v.opened.map((one) => one.model), [NEWER, NEWER]);
  assert.deepEqual(v.shown, []);
  v.voice.stop();
});

test('M-1 watchdog: a voice that answers in time is left alone; a shared voice that stays mute is renewed at most twice', async () => {
  const quick = voices();
  await quick.start();
  quick.attached[0].session.tell('Hello.');
  quick.timers.advance(MUTE_MS - 500);
  quick.opened[0].events.answerStarted();
  quick.timers.advance(MUTE_MS);
  assert.deepEqual(quick.control.filter((event) => event.type === VOICE_RENEW), []);
  quick.voice.stop();

  const v = voices();
  const callId = await v.start();
  v.attached[0].session.tell('Say: hi.');
  for (let i = 0; i < MUTE_RENEWS + 1; i++) {
    v.timers.advance(MUTE_MS);
    if (v.control.filter((event) => event.type === VOICE_RENEW).length > i) await v.voice.connect(callId, DEVICE.key, 'v=0 again', { renew: true });
  }
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), Array.from({ length: MUTE_RENEWS }, () => ({ type: VOICE_RENEW })), 'at most twice');
  assert.ok(v.opened.at(-1)!.session.said.includes('tell: Say: hi.'));
  v.voice.stop();
});

test('F3 watchdog: a mouth that stays mute is closed and its device told, never renewed', async () => {
  const v = voices();
  const callId = await v.start();
  await v.voice.connect(callId, DEVICE.key, 'v=0 offer', { agentId: 'ag_ben' });
  v.attached[1].session.tell('Say: hi.');
  v.timers.advance(MUTE_MS);
  assert.equal(v.voice.sessionOf(callId, 'ag_ben'), undefined);
  assert.ok(v.opened[1].session.said.includes('close'));
  assert.deepEqual(v.control, [{ type: MOUTH, agentId: 'ag_ben', open: false }]);
  assert.ok(v.voice.sessionOf(callId), 'the shared voice was never touched');
  v.voice.stop();
});

test('M-1 watchdog: the Audio Port\'s runtime leg hears the renewal itself; no session is opened ahead of a tell', async () => {
  const v = voices();
  const callId = await v.start({ key: AUDIO_PORT_LEG, name: 'Audio Port' });
  let asked = 0;
  v.voice.onRenew(callId, () => { asked++; });
  v.timers.advance(MUTE_MS * 3);
  assert.equal(asked, 0, 'no tell, no watchdog');
  assert.equal(v.opened.length, 1);
  v.attached[0].session.tell('Say: ready.');
  v.timers.advance(MUTE_MS);
  assert.equal(asked, 1);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), [], 'no device event for the port');
  v.voice.stop();
});

test('arrival: an answer whose sound never reached the device – the voice renews through its leg and says it again', async () => {
  const v = voices();
  const callId = await v.start();
  const asked = () => v.control.splice(0).map((event) => event.type);
  const answer = (at: number, text: string, heardChars?: number) => {
    v.opened[at].events.answerStarted();
    v.timers.advance(3_000);
    v.opened[at].events.said(text, { words: 9, ...(heardChars === undefined ? {} : { heardChars }) });
    v.timers.advance(2_000);
  };
  const reply = (ms: number) => v.voice.relayed(callId, DEVICE.key, [{ type: ARRIVAL, ms }]);
  answer(0, 'An older page never offered to say what arrived.');
  assert.deepEqual(asked(), []);
  v.voice.relayed(callId, DEVICE.key, [{ type: ARRIVAL }]);
  answer(0, 'The build went through and the page is online.');
  assert.deepEqual(asked(), [ARRIVAL]);
  reply(2_500);
  answer(0, 'Yes, still here.');
  answer(0, 'This one was cut in the middle by the person.', 12);
  assert.deepEqual(asked(), [], 'it was heard; short and cut answers are not asked about');
  reply(60_000);
  assert.deepEqual(asked(), [], 'a word nobody asked for changes nothing');

  answer(0, 'The meeting with the printer is at nine tomorrow.');
  assert.deepEqual(asked(), [ARRIVAL]);
  reply(20_000);
  assert.deepEqual(asked(), [VOICE_RENEW]);
  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.ok(v.opened[0].session.said.includes('close'));
  assert.match(v.opened[1].session.said.at(-1)!, /^tell: My sound did not come out[\s\S]*The meeting with the printer is at nine tomorrow\./);

  answer(1, 'My sound was gone: the printer meeting is at nine.');
  reply(500);
  for (let i = 0; i < MUTE_RENEWS; i++) { // what arrived again counts as healed: the renewals start over
    asked();
    answer(1 + i, 'Now nothing arrives at the person any more.');
    reply(90_000);
    assert.deepEqual(asked(), [ARRIVAL, VOICE_RENEW]);
    await v.voice.connect(callId, DEVICE.key, 'v=0 again', { renew: true });
  }
  answer(1 + MUTE_RENEWS, 'And nothing arrives on the third one either.');
  asked();
  reply(90_000);
  assert.deepEqual(asked(), [VOICE_ENDED], 'then the call goes on without this voice');
  v.voice.stop();
});

test('calls.voiceEvents: what a device says about one mouth reaches that voice, never the shared one (agentId)', async (t) => {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  wireVoice(f.services, { log: { onEnd: () => () => undefined, onStart: () => () => undefined } } as never);
  t.after(() => stopVoice(f.services));
  const got: unknown[] = [];
  voiceCallsOf(f.services)!.relayed = (callId, _leg, events, agentId) => { got.push({ callId, events, agentId }); };
  await new TestClient(f.server, OWNER).call('calls.voiceEvents', { callId: 'call_1', agentId: 'ag_ben', events: [{ type: 'session.closed' }] });
  assert.deepEqual(got, [{ callId: 'call_1', events: [{ type: 'session.closed' }], agentId: 'ag_ben' }]);
});

test('calls.voiceOffer: a real multi-line SDP offer reaches the voice (a single-line check made every live voice fall back)', async (t) => {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  wireVoice(f.services, { log: { onEnd: () => () => undefined, onStart: () => () => undefined } } as never);
  t.after(() => stopVoice(f.services));
  const offers: string[] = [];
  voiceCallsOf(f.services)!.connect = async (_callId, _leg, offer) => { offers.push(offer); return { sdp: 'v=0\r\no=- answer\r\n', engine: 'openai' as never }; };
  const sdp = 'v=0\r\no=- 46117 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
  const answer = await new TestClient(f.server, OWNER).call('calls.voiceOffer', { callId: 'call_1', sdp });
  assert.deepEqual(offers, [sdp], 'the offer arrives whole, line breaks included');
  assert.deepEqual(answer, { sdp: 'v=0\r\no=- answer\r\n' });
});

