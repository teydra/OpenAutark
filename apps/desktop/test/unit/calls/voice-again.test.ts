// A newer live voice model that opens and never answers (7.1.39; a real one did so on 25.12.2026): when the watch of voice-renew.ts
// says so – the person's words count as much as a tell –, when it must not, what the tested model behind it takes over
// (voice-again.ts), and what the next call begins with. GPT-Live here, through the device's new offer; the sockets are in
// voice-wire.test.ts, the watch of a tested model in voice-mouths.test.ts.
// Owns: these assertions only. Never: a real provider.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOICE_RENEW, type AudioSource } from '../../../src/shared/model/call-live.ts';
import { GPT_LIVE_MODEL } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { liveVoice } from '../../../src/runtime/calls/voice/live-voices.ts';
import { LATE_MS, MUTE_MS } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { DEVICE, KEY, NEWER, plan, voices } from './voices-fixture.ts';

type Voices = ReturnType<typeof voices>;
/** A key that lists a newer model beside the tested one. */
const onKey = (listed = [NEWER, GPT_LIVE_MODEL]) => voices(KEY, listed);
const renewals = (v: Voices) => v.control.filter((event) => event.type === VOICE_RENEW).length;
/** What the call that starts now opens with. */
const nextModel = async (v: Voices) => { await v.start(); return v.opened.at(-1)!.model; };

test('a person speaks first and a newer model stays silent: the tested one takes over after 6 s, with their words, and so does the next call', async () => {
  const v = onKey();
  const callId = await v.start();
  const { events } = v.opened[0];
  assert.equal(v.opened[0].model, NEWER);
  events.speechStarted();
  events.heardPartial('Hello, what', 'person-mic');
  events.heard('Hello, what is new?', 'person-mic');
  v.timers.advance(2_500);
  events.heardPartial('Are you', 'person-mic'); // asking again is no new wait
  events.heardPartial('Are you there', 'person-mic');
  v.timers.advance(LATE_MS - 2_500 - 1);
  assert.equal(renewals(v), 0);
  v.timers.advance(1);
  assert.equal(renewals(v), 1, 'six seconds in all, however often they ask');

  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.equal(v.opened[1].model, GPT_LIVE_MODEL);
  assert.deepEqual(v.shown, [GPT_LIVE_MODEL]);
  assert.ok(v.opened[0].session.said.includes('close'));
  const told = v.opened[1].session.said.filter((line) => line.startsWith('tell: '));
  assert.equal(told.length, 1);
  assert.match(told[0], /"Hello, what is new\? Are you there"/, 'the tested one hears what was asked');
  assert.deepEqual(v.attached[0].heard, ['Hello, what is new?', 'Are you there'], 'the turn the swap broke off is a line of the call too');

  v.opened[1].events.answerStarted();
  v.opened[1].events.heard('Thanks.', 'person-mic');
  v.timers.advance(LATE_MS * 3);
  assert.equal(renewals(v), 1, 'the tested one is not watched for the person\'s words');
  v.log.end(callId);
  assert.equal(await nextModel(v), GPT_LIVE_MODEL);
  v.voice.stop();
});

test('a newer model that answers in time stays, and is on trial no longer', async () => {
  for (const name of ['answerStarted', 'said'] as const) {
    const v = onKey();
    const callId = await v.start();
    const { events } = v.opened[0];
    events.heard('What is new?', 'person-mic');
    v.timers.advance(LATE_MS - 1);
    if (name === 'said') events.said('The build is done.', { words: 4 }); else events.answerStarted();
    v.timers.advance(LATE_MS);
    events.heard('And now?', 'person-mic');
    v.timers.advance(LATE_MS * 2);
    assert.equal(renewals(v), 0, name);
    v.log.end(callId);
    assert.equal(await nextModel(v), NEWER, name);
    v.voice.stop();
  }
});

test('handing the words on answers them, but proves no voice: the next words left alone still count', async () => {
  for (const life of ['delegated', 'toolCall'] as const) {
    const v = onKey();
    await v.start();
    const { events } = v.opened[0];
    events.heard('Build the page.', 'person-mic');
    v.timers.advance(1_000);
    if (life === 'delegated') events.delegated('Build the page.', 'now'); else await events.toolCall('agent_status', {});
    v.timers.advance(LATE_MS * 2);
    assert.equal(renewals(v), 0, life);
    events.heard('Hello?', 'person-mic');
    v.timers.advance(LATE_MS);
    assert.equal(renewals(v), 1, life);
    v.voice.stop();
  }
});

test('words written down only after they were handed on wait for nothing', async () => {
  for (const life of ['delegated', 'toolCall'] as const) {
    const v = onKey();
    await v.start();
    const { events } = v.opened[0];
    events.speechStarted();
    if (life === 'delegated') events.delegated('Build the page.', 'now'); else await events.toolCall('agent_status', {});
    v.timers.advance(400);
    events.heard('Build the page.', 'person-mic');
    v.timers.advance(LATE_MS * 3);
    assert.equal(renewals(v), 0, life);
    v.voice.stop();
  }
});

/** What a renewed voice was told, in order. */
const toldTo = (v: Voices, index: number) => v.opened[index].session.said.filter((line) => line.startsWith('tell: '));

test('one more tell is no new wait for a newer model, and the tested one gets them all', async () => {
  const v = onKey();
  const callId = await v.start();
  v.attached[0].session.tell('Say: the build is done.');
  v.timers.advance(2_500);
  v.attached[0].session.tell('Say: the page is online.');
  v.timers.advance(LATE_MS - 2_500 - 1);
  assert.equal(renewals(v), 0);
  v.timers.advance(1);
  assert.equal(renewals(v), 1);
  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.deepEqual(toldTo(v, 1).map((line) => /build is done|page is online/.exec(line)?.[0]), ['build is done', 'page is online']);
  v.voice.stop();
});

test('what a person says while a silent voice is found out and renewed reaches the next one, on a tested model too', async () => {
  for (const listed of [[GPT_LIVE_MODEL], [NEWER, GPT_LIVE_MODEL]]) {
    const v = onKey(listed);
    const callId = await v.start();
    v.attached[0].session.tell('Say: the build is done.');
    v.timers.advance(1_000);
    v.opened[0].events.heard('Are you there?', 'person-mic');
    v.timers.advance(LATE_MS);
    assert.equal(renewals(v), 1, listed[0]);
    v.opened[0].events.heard('Hello?', 'person-mic');
    await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
    const told = toldTo(v, 1);
    assert.equal(told.length, 2, listed[0]);
    assert.match(told[0], /the build is done/);
    assert.match(told[1], /"Are you there\? Hello\?"/);
    v.voice.stop();
  }
});

test('an answer that begins while the device already offers again is cut: the tested model gives it, and is watched itself', async () => {
  const v = onKey();
  const callId = await v.start();
  v.opened[0].events.heard('What is new?', 'person-mic');
  v.timers.advance(LATE_MS);
  assert.equal(renewals(v), 1);
  v.opened[0].events.answerStarted();
  await v.voice.connect(callId, DEVICE.key, 'v=0 renewed', { renew: true });
  assert.equal(v.opened[1].model, GPT_LIVE_MODEL);
  assert.match(toldTo(v, 1).join(), /"What is new\?"/);
  v.timers.advance(MUTE_MS);
  assert.equal(renewals(v), 2, 'the late answer of the first proves nothing about the second');
  v.voice.stop();
});

test('a person who talks long or thinks aloud is waited for', async () => {
  const v = onKey();
  await v.start();
  const { events } = v.opened[0];
  events.heard('Hi.', 'person-mic');
  for (let second = 0; second < 25; second++) { // words come while they speak
    v.timers.advance(1_000);
    events.heardPartial(`So this is what I want${' and more'.repeat(second)}`, 'person-mic');
  }
  events.heard('So this is what I want.', 'person-mic');
  v.timers.advance(1_000);
  events.speechStarted(); // an engine that writes the words only once the sentence is over
  v.timers.advance(25_000);
  events.heard('And one more thing.', 'person-mic');
  v.timers.advance(1_500);
  assert.equal(renewals(v), 0);
  events.answerStarted();
  v.timers.advance(LATE_MS * 2);
  assert.equal(renewals(v), 0);
  v.voice.stop();
});

test('where the voice owes nobody an answer, silence is no fault', async () => {
  const waits = async (v: Voices, say: (v: Voices) => void, options: Parameters<Voices['voice']['connect']>[3] = {}) => {
    const callId = v.log.start(v.chat.id, DEVICE);
    await v.voice.connect(callId, DEVICE.key, 'v=0 offer', options);
    say(v);
    v.timers.advance(LATE_MS * 6);
    const asked = renewals(v);
    v.log.end(callId);
    const { model } = v.opened[0];
    v.voice.stop();
    return { asked, blamed: v.voice.refused.has(KEY.id, model) };
  };
  const words = (v: Voices, source: AudioSource = 'person-mic') => v.opened[0].events.heard('What is new?', source);
  const none = { asked: 0, blamed: false };
  assert.deepEqual(await waits(onKey(), (v) => { v.attached[0].session.setQuiet(true); words(v); }), none, 'it was asked to be quiet');
  assert.deepEqual(await waits(onKey(), (v) => words(v), { source: 'caller:Mia' }), none, 'somebody else on the line');
  assert.deepEqual(await waits(onKey(), (v) => words(v), { seat: { ended: () => undefined, soon: () => undefined, goodbye: () => undefined } }), none, 'a seat in an outside meeting: people talk to each other there');
  assert.deepEqual(await waits(onKey(), (v) => { v.opened[0].events.speechStarted(); v.opened[0].events.heard('…', 'person-mic'); }), none, 'a sound without words');
  assert.deepEqual(await waits(onKey([GPT_LIVE_MODEL]), (v) => words(v)), none, 'the tested model: a tell alone arms its watch');
  assert.deepEqual(await waits(onKey(), (v) => words(v)), { asked: 1, blamed: true }, 'the same words to a newer model do count');
});

test('with an agent\'s own voice beside it, the person may have spoken to that one', async () => {
  const accounts = [KEY];
  const v = voices(accounts, [NEWER, GPT_LIVE_MODEL]);
  const callId = await v.start();
  accounts.push(plan); // the plan's login came later: the shared voice stays on the key
  await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
  v.opened[0].events.heard('Ben, what is new?', 'person-mic');
  v.timers.advance(LATE_MS * 3);
  assert.equal(renewals(v), 0);
  v.voice.stop();
});

test('a person who gives up on a silent newer model gets the tested one when they call again', async () => {
  const hungUpAfter = async (ms: number, words = 'Hello?') => {
    const v = onKey();
    const callId = await v.start();
    if (words) v.opened[0].events.heard(words, 'person-mic');
    v.timers.advance(ms);
    v.log.end(callId);
    const model = await nextModel(v);
    v.voice.stop();
    return model;
  };
  assert.equal(await hungUpAfter(MUTE_MS), GPT_LIVE_MODEL);
  assert.equal(await hungUpAfter(MUTE_MS - 1), NEWER, 'gone before any voice could have answered');
  assert.equal(await hungUpAfter(60_000, ''), NEWER, 'nobody said a word');
  // the device closes its voice first and the call ends after it
  const v = onKey();
  const callId = await v.start();
  v.opened[0].events.heard('Hello?', 'person-mic');
  v.timers.advance(MUTE_MS);
  v.voice.end(callId);
  v.log.end(callId);
  assert.equal(await nextModel(v), GPT_LIVE_MODEL);
  v.voice.stop();
});

test('an agent\'s own voice on the plan never sounds like the shared voice on a key: Cove, Verse and no voice are one there', async () => {
  for (const lead of ['cove', 'verse', undefined]) for (const second of ['cove', 'verse']) {
    const accounts = [KEY];
    const v = voices(accounts, []);
    if (lead) v.h.org.require('ag_ava').voice = { name: lead };
    v.h.org.require('ag_ben').voice = { name: second };
    const callId = await v.start();
    accounts.push(plan);
    await v.voice.connect(callId, DEVICE.key, 'v=0 mouth', { agentId: 'ag_ben' });
    const [shared, own] = v.opened;
    assert.notEqual(liveVoice(own.voice, 'codex'), liveVoice(liveVoice(shared.voice), 'codex'), `${second} beside ${lead}`);
    v.voice.stop();
  }
});
