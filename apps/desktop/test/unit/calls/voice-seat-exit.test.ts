// The speaker of the answer leaves, not its shared audio line. Real VoiceCalls, live hub and manual playback clock.
// Owns: exits, re-entry and stale answers on that line. Never: a real provider, device or call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHARED_VOICE, type LiveVoiceEngine, type LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { PLAYED_MS } from '../../../src/runtime/calls/voice/hang-up.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { fakeConnect } from './fake-socket.ts';
import { fakeSession, liveSetup } from './live-fixture.ts';
import { plan } from './voices-fixture.ts';

const id = 'call_1', ava = 'ag_ava', ben = 'ag_ben', leg = 'pc-1';
const leave = "I'm leaving this meeting now.";

async function two(room = true) {
  const s = liveSetup();
  Object.assign(s.services, {
    settings: { get: () => ({ profile: { name: 'Test' }, voice: { realtime: 'off', vocabulary: [] }, calls: {} }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  if (room) s.db.run(`UPDATE conversations SET settings = json_set(settings, '$.room', json('true')) WHERE id = ?`, [s.call]);
  const ended: string[] = [];
  let running = true;
  Object.assign(s.log, {
    running: () => running ? [{ callId: id, conversationId: s.call }] : [],
    holder: () => leg, who: (key: string) => key, end: (callId: string) => { ended.push(callId); },
  });
  const events: LiveVoiceEvents[] = [], sessions: ReturnType<typeof fakeSession>[] = [];
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, sink) => {
    events.push(sink);
    const session = fakeSession();
    sessions.push(session);
    session.close = () => sink.closed();
    return { session, answer: 'v=0 answer' };
  } });
  const voice = new VoiceCalls({
    services: () => s.services as unknown as RuntimeServices, log: s.log as unknown as CallLog,
    fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine, hub: () => s.hub, timers: s.timers,
  });
  const entry = s.startCall(id);
  s.hub.setRole(id, ben, 'in', 'person');
  await voice.connect(id, leg, 'v=0 offer');
  const mouth = async () => { await voice.connect(id, leg, 'v=0 mouth', { agentId: ben }); return events.at(-1)!; };
  const roles = () => Object.fromEntries(entry.state.agents.map((a) => [a.agentId, a.role]));
  const pass = () => s.timers.advance(PLAYED_MS + 10);
  return { ...s, voice, entry, ended, shared: events[0]!, context: sessions[0]!.said, mouth, roles, pass, loseCall: () => { running = false; } };
}

function answer(events: LiveVoiceEvents, text: string) {
  events.answerStarted();
  events.said(text, { words: 5 });
  events.answerDone();
}

test('the agent that spoke leaves after playback, even when the lead changes before its last word', async () => {
  const w = await two();
  const shared = w.voice.sessionOf(id), people = w.entry.state.people;
  w.hub.configure(id, { scope: 'chat', lead: ben });
  w.shared.answerStarted();
  w.hub.configure(id, { scope: 'chat', lead: ava });
  w.shared.said(leave, { words: 5 });
  w.shared.answerDone();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'out' });
  assert.equal(w.voice.sessionOf(id), shared);
  assert.deepEqual(w.entry.state.people, people);
  assert.deepEqual(w.ended, []);
  assert.equal(w.executor.calls.length, 0);
  w.hub.setRole(id, ben, 'in', 'person');
  answer(w.shared, leave);
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
  assert.equal(w.hub.speaker(w.entry), ben);
  answer(w.shared, leave);
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'out' });
  assert.equal(w.voice.sessionOf(id), undefined, 'last voice only');
  assert.deepEqual(w.ended, []);
});

test('two shared speakers leave on their own playback deadlines', async () => {
  const w = await two();
  answer(w.shared, leave);
  w.timers.advance(PLAYED_MS - 100);
  w.hub.configure(id, { scope: 'chat', lead: ben });
  answer(w.shared, leave);
  w.timers.advance(100);
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
  assert.ok(w.voice.sessionOf(id));
  w.timers.advance(PLAYED_MS - 100);
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'out' });
  assert.equal(w.voice.sessionOf(id), undefined);
  assert.deepEqual(w.ended, []);
});

test('asking the host on a shared voice leaves the other speaker’s pending goodbye intact', async () => {
  const w = await two();
  answer(w.shared, leave);
  w.hub.configure(id, { scope: 'chat', lead: ben });
  answer(w.shared, "I'm asking the host to end this meeting for everyone.");
  assert.ok(w.context.some((line) => line.startsWith('inform: No new request reached the host.')));
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
  assert.ok(w.voice.sessionOf(id));
  assert.deepEqual(w.ended, []);
});

test('rejoining during two goodbyes cancels only the old seat’s exit', async () => {
  const w = await two();
  answer(w.shared, leave);
  w.hub.configure(id, { scope: 'chat', lead: ben });
  answer(w.shared, leave);
  w.hub.setRole(id, ava, 'out', 'person');
  w.hub.setRole(id, ava, 'in', 'person');
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'out' });
  assert.ok(w.voice.sessionOf(id));
  assert.deepEqual(w.ended, []);
});

test('a goodbye cannot evict the same agent on a new visit, even within one clock tick', async () => {
  const w = await two();
  const shared = w.voice.sessionOf(id);
  const rejoin = () => {
    w.hub.setRole(id, ava, 'out', `agent:${ava}`);
    w.hub.configure(id, { scope: 'chat', lead: ava });
    assert.equal(w.hub.speaker(w.entry), ava);
  };
  for (const followUp of [false, true]) {
    answer(w.shared, leave);
    rejoin();
    if (followUp) answer(w.shared, 'Bye!'); // does not renew the old decision
    w.pass();
    assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
    assert.equal(w.voice.sessionOf(id), shared);
    assert.deepEqual(w.ended, []);
  }
  answer(w.shared, leave); // a new decision on the new seat still works
  w.hub.setRole(id, ben, 'out', `agent:${ben}`);
  w.hub.setRole(id, ben, 'in', 'person'); // not the speaker
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
});

test('a shared answer or unfinished sentence from before re-entry cannot leave the new seat', async () => {
  const w = await two();
  w.shared.answerStarted();
  w.hub.setRole(id, ava, 'out', 'person');
  w.hub.setRole(id, ava, 'in', 'person');
  w.shared.said(leave, { words: 5 });
  w.shared.answerDone();
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });

  answer(w.shared, "I'm leaving this");
  w.hub.setRole(id, ava, 'out', 'person');
  w.hub.setRole(id, ava, 'listening', 'gate');
  w.hub.setRole(id, ava, 'in', 'person');
  answer(w.shared, 'meeting now.');
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  assert.deepEqual(w.ended, []);
});

test('a guest leaving the shared voice returns it to the room’s listening lead', async () => {
  const w = await two();
  w.hub.setRole(id, ava, 'listening', 'gate');
  assert.equal(w.hub.speaker(w.entry), ben);
  answer(w.shared, leave);
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'listening', ag_ben: 'out' });
  assert.equal(w.hub.speaker(w.entry), ava);
  assert.ok(w.voice.sessionOf(id));
  assert.deepEqual(w.ended, []);
});

test('one person with two active agents is not a two-party call', async () => {
  const w = await two(false);
  answer(w.shared, "I'm hanging up now.");
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
  assert.deepEqual(w.ended, []);
  assert.ok(w.voice.sessionOf(id));
});

test('the shared ear and the other mouth keep running after the lead leaves', async () => {
  const w = await two();
  const mouth = await w.mouth(), before = w.voice.sessionOf(id, ben);
  answer(w.shared, leave);
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'out', ag_ben: 'in' });
  assert.equal(w.voice.sessionOf(id, ben), before);
  assert.equal(w.entry.ear, SHARED_VOICE);
  assert.equal(w.hub.speaker(w.entry), ben);
  answer(mouth, 'I can still speak.');
  assert.equal(w.entry.lines.filter((line) => line.who === 'voice').at(-1)?.agentId, ben);
  answer(mouth, leave);
  w.pass();
  assert.equal(w.entry.ear, undefined, 'no ear stays behind after the last speaker leaves');
  assert.deepEqual(w.ended, []);
});

test('a shared answer refused while a mouth speaks has no control; that mouth may leave itself', async () => {
  const w = await two();
  const mouth = await w.mouth();
  mouth.answerStarted();
  answer(w.shared, leave);
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  mouth.said(leave, { words: 5 });
  mouth.answerDone();
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'out' });
  assert.equal(w.voice.sessionOf(id, ben), undefined);
  assert.ok(w.voice.sessionOf(id));
  assert.equal(w.entry.ear, SHARED_VOICE);
});

test('a tool exit closes its mouth and discards queued and unsaid words instead of giving them to the shared voice', async () => {
  const w = await two();
  await w.mouth();
  w.hub.mouths.say(w.entry, ben, 'mouth only');
  w.shared.answerStarted();
  w.hub.mouths.say(w.entry, ben, 'held only');
  w.hub.setRole(id, ben, 'out', `agent:${ben}`);
  w.shared.answerDone();
  w.hub.mouths.free(w.entry);
  assert.equal(w.voice.sessionOf(id, ben), undefined);
  assert.ok(w.voice.sessionOf(id));
  assert.equal(w.context.some((line) => /tell: (?:mouth|held) only/u.test(line)), false);
});

test('without an authenticated host an end request cannot become a goodbye, a handover or an end', async () => {
  const w = await two();
  answer(w.shared, "I'm asking the host to end this meeting for everyone.");
  w.pass();
  assert.ok(w.context.some((line) => line.startsWith('inform: No new request reached the host.')));
  assert.equal(w.entry.lines.some((line) => line.text.includes('No new request')), false);
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  assert.equal(w.executor.calls.length, 0);
  assert.deepEqual(w.ended, []);
  assert.ok(w.voice.sessionOf(id));
});

test('a lost call during playback cannot acknowledge an exit by changing the roster', async () => {
  const w = await two();
  answer(w.shared, leave);
  w.loseCall();
  w.pass();
  assert.deepEqual(w.roles(), { ag_ava: 'in', ag_ben: 'in' });
  assert.deepEqual(w.ended, []);
});
