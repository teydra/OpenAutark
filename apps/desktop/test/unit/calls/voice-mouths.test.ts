// M-1 (REVIEW H1, H3; PROBE-A1): several voice sessions in one call. The hub holds them by agent with one ear; a stop
// reaches every one, a post or a status line the one of its agent, and one that ends leaves the others. VoiceCalls opens an
// agent's own mouth beside the shared voice without closing it, and only the shared voice's end hands the device on. A
// one-voice call behaves as before (the rest of test/unit/calls). The mute watchdog renews a WebRTC session that took a
// tell and started no answer within MUTE_MS – through its leg's new offer, with the tell sent again.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SHARED_VOICE, VOICE_ENDED, VOICE_RENEW, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession, type VoiceMouth } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { STOPPED_RULE } from '../../../src/runtime/calls/live/stop.ts';
import type { EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { AUDIO_PORT_LEG, MUTE_MS, MUTE_RENEWS, VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../chat/harness.ts';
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

test('M-1 hub: a status line goes to the voice of its agent', () => {
  const { s, shared, ben } = twoVoices();
  s.bus.emit('agent.activity', { active: [{ agentId: 'ag_ben', runId: 'run_b', startedAt: s.clock.now(), conversationId: 'task_b', note: '' }] });
  assert.ok(ben.said.some((line) => line.startsWith('inform[status:ag_ben]')), 'Ben\'s status to his mouth');
  assert.ok(!shared.said.some((line) => line.startsWith('inform[status:ag_ben]')), 'not to the shared voice');
});

test('M-1 hub: Stop reaches both sessions, and the resume gives each its own rules back', async () => {
  const { s, entry, shared, ben } = twoVoices();
  s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' }); // Ava works
  await s.flush();
  await s.stops.stop(entry, 'button');
  for (const session of [shared, ben]) {
    assert.ok(session.said.includes('interrupt'), 'every mouth is cut');
    assert.ok(session.said.includes(`redirect: ${STOPPED_RULE}`), 'every mouth hears the stop rule');
  }
  s.stops.resume(entry, 'button');
  assert.match(shared.said.at(-1)!, /^redirect: I am the live voice of Ava and Ben \(several agents/);
  assert.match(ben.said.at(-1)!, /^redirect: I am the live voice of Ben in a call with/);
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

/** VoiceCalls on a fake engine and a fake hub that records every attach. */
function voices() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Stan' }, voice: { realtime: 'auto' }, routing: { allowPaidFallback: true } }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => 'sk-test' },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const timers = new ClockTimers(h.clock);
  const opened: Array<{ session: LiveVoiceSession & { said: string[] }; events: LiveVoiceEvents; offer?: string }> = [];
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (_config, events, media) => {
    opened.push({ session: fakeSession(), events, offer: media.offer });
    return { session: opened.at(-1)!.session, answer: `v=0 answer ${opened.length}` };
  } });
  const attached: Array<{ session: LiveVoiceSession; mouth?: VoiceMouth; closed: Array<string | undefined> }> = [];
  const hub = { attachVoice: (_callId: string, session: LiveVoiceSession, _voice: unknown, mouth?: VoiceMouth) => {
    const one = { session, mouth, closed: [] as Array<string | undefined> };
    attached.push(one);
    return { heardPartial: () => undefined, heard: () => undefined, said: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined,
      delegated: () => undefined, toolCall: async () => '', usage: () => undefined, error: () => undefined, closed: (reason?: string) => { one.closed.push(reason); } } as LiveVoiceEvents;
  } };
  const talked: string[] = [];
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine, timers, hub: () => hub as never, talker: (_c, callId) => { talked.push(callId); } });
  const control: Array<Record<string, unknown>> = [];
  h.bus.on('calls.voiceControl' as never, ((data: { event: Record<string, unknown> }) => { control.push(data.event); }) as never);
  const start = async (device = DEVICE) => { const callId = log.start(chat.id, device); await voice.connect(callId, device.key, 'v=0 offer'); return callId; };
  return { h, log, voice, timers, opened, attached, talked, control, start };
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
  assert.deepEqual(v.talked, [], 'no free voice');
  assert.equal(v.log.running().some((one) => one.callId === callId), true);

  await v.voice.connect(callId, DEVICE.key, 'v=0 offer 3', { agentId: 'ag_ben' });
  v.opened[0].events.closed('lost'); // the shared voice drops: today's hand-over, Ben's mouth stays
  assert.ok(v.control.some((event) => event.type === VOICE_ENDED));
  assert.deepEqual(v.talked, [callId]);
  assert.ok(v.voice.sessionOf(callId, 'ag_ben'));
  v.voice.stop();
  assert.ok(v.opened[2].session.said.includes('close'), 'stop closes every voice');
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

test('M-1 watchdog: a voice that answers in time is left alone; a voice that stays mute is renewed at most twice', async () => {
  const v = voices();
  const callId = await v.start();
  const session = v.attached[0].session;
  session.tell('Hello.');
  v.timers.advance(MUTE_MS - 500);
  v.opened[0].events.answerStarted();
  v.timers.advance(MUTE_MS);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), []);

  await v.voice.connect(callId, DEVICE.key, 'v=0 offer', { agentId: 'ag_ben' });
  const ben = v.attached[1].session;
  ben.tell('Say: hi.');
  for (let i = 0; i < MUTE_RENEWS + 1; i++) {
    v.timers.advance(MUTE_MS);
    if (v.control.filter((event) => event.type === VOICE_RENEW).length > i) await v.voice.connect(callId, DEVICE.key, 'v=0 again', { agentId: 'ag_ben', renew: true });
  }
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), Array.from({ length: MUTE_RENEWS }, () => ({ type: VOICE_RENEW, agentId: 'ag_ben' })), 'only the mouth, and at most twice');
  assert.equal(v.opened.at(-1)!.session.said.at(-1), 'tell: Say: hi.');
  assert.ok(v.voice.sessionOf(callId), 'the shared voice was never touched');
  v.voice.stop();
});

test('M-1 watchdog: the Audio Port\'s runtime leg hears the renewal itself; no session is opened ahead of a tell', async () => {
  const v = voices();
  const callId = await v.start({ key: AUDIO_PORT_LEG, name: 'Audio Port' });
  const asked: Array<string | undefined> = [];
  v.voice.onRenew(callId, (agentId) => { asked.push(agentId); });
  v.timers.advance(MUTE_MS * 3);
  assert.deepEqual(asked, [], 'no tell, no watchdog');
  assert.equal(v.opened.length, 1);
  v.attached[0].session.tell('Say: ready.');
  v.timers.advance(MUTE_MS);
  assert.deepEqual(asked, [undefined]);
  assert.deepEqual(v.control.filter((event) => event.type === VOICE_RENEW), [], 'no device event for the port');
  v.voice.stop();
});
