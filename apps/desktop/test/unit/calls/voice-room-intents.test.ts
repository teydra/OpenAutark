// Meeting controls in the live voice: the two spoken actions (voice-context.ts) and where they go (hang-up.ts).
// Owns: these assertions. Never: real audio, a real room or a worker.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voiceBrief } from '../../../src/runtime/calls/live/voice-context.ts';
import { HangUps, PLAYED_MS } from '../../../src/runtime/calls/voice/hang-up.ts';
import { FRESH, type Held } from '../../../src/runtime/calls/voice/voice-held.ts';
import { ManualClock } from '../fakes.ts';
import { ClockTimers, liveSetup } from './live-fixture.ts';

const LEAVE = 'I’m leaving this meeting now.';
const REQUEST = 'I’m asking the host to end this meeting for everyone.';

function voice(room = true) {
  const clock = new ManualClock();
  const timers = new ClockTimers(clock);
  const held = { callId: 'call_1', ...FRESH() } as unknown as Held;
  const actions: string[] = [];
  const ups = new HangUps({
    timers, now: () => clock.now(), isRoom: () => room,
    go: (_held, said, intent, who) => { assert.equal(said, true); actions.push([intent, who].join(':')); },
  });
  const reply = (line: string, who = 'ava') => {
    ups.event(held, 'answerStarted');
    ups.event(held, 'said', line, who);
    ups.event(held, 'answerDone');
  };
  return { timers, held, actions, ups, reply };
}

test('the instructions of both kinds of meeting give only actions the voice can really take', () => {
  for (const settings of [{ room: true }, { meeting: 'restricted' }] as const) {
    const s = liveSetup();
    const direct = s.startCall();
    const chat = s.chats.create({ title: 'Meeting', agentIds: ['ag_ava', 'ag_ben'], createdBy: 'human', settings });
    const meeting = { ...direct, state: { ...direct.state, conversationId: chat.id } };
    const rules = voiceBrief(s.hub, meeting).find((section) => section.name === 'rules')!.text;
    assert.match(rules, /no hand_over.*own words/);
    assert.match(rules, /Can you hang up\?.*without saying either action/);
    assert.match(rules, /only I leave.*room stays open/);
    assert.match(rules, /creator or CEO.*present and confirm separately/);
    assert.doesNotMatch(rules, /one-on-one/);
    assert.doesNotMatch(voiceBrief(s.hub, direct).find((section) => section.name === 'rules')!.text, /End for everyone/);
    for (const [line, action] of [
      [LEAVE, 'leave'], ['Ich verlasse jetzt das Meeting.', 'leave'],
      [REQUEST, 'end'], ['Ich bitte den Gastgeber, das Meeting für alle zu beenden.', 'end'],
    ] as const) {
      assert.ok(rules.includes(line), line);
      const v = voice();
      v.reply(line);
      v.timers.advance(PLAYED_MS);
      assert.deepEqual(v.actions, [action + ':ava'], line);
    }
  }
});

test('capability questions, quotes, conditions, requests heard or handed over and partial output are never controls', () => {
  const v = voice();
  for (const event of ['heardPartial', 'heard', 'delegated', 'answerDelta'] as const) {
    for (const text of [LEAVE, REQUEST]) {
      v.ups.event(v.held, event, text);
      v.timers.advance(60_000);
      assert.deepEqual(v.actions, [], event);
    }
  }
  v.ups.event(v.held, 'heard', 'Can you hang up without ending the room?');
  for (const line of [
    'Yes, I can leave the meeting on my own.', 'I can ask the host to end this meeting for everyone.',
    'Should I leave the room now?', 'I’m leaving this meeting now?', 'He said “' + LEAVE + '”',
    'If you like, ' + REQUEST, 'I’m not asking the host to end this meeting for everyone.',
    '“' + REQUEST + '”', 'I’m asking the host to end this meeting for everyone?',
    'Ich bitte den Gastgeber, das Meeting für alle zu beenden, wenn du willst.',
    'End the meeting for everyone!', 'I’m ending the meeting for everyone.', 'I am the host. I confirm.',
  ]) {
    v.reply(line);
    v.timers.advance(60_000);
    assert.deepEqual(v.actions, [], line);
  }
});

test('only the agent who chose to leave goes, after playback, even if a shared voice changes speaker', () => {
  const v = voice();
  v.ups.event(v.held, 'heard', 'Please go ahead and hang up, just you. I want to stay here.');
  v.reply("Okay, I'll leave the room now.");
  v.timers.advance(PLAYED_MS - 1);
  assert.deepEqual(v.actions, []);
  v.reply('Bye!', 'ben');
  v.timers.advance(PLAYED_MS);
  assert.deepEqual(v.actions, ['leave:ava']);

  const same = voice();
  same.reply('I’m leaving this');
  same.reply('meeting now.');
  same.timers.advance(PLAYED_MS);
  assert.deepEqual(same.actions, ['leave:ava']);

  const split = voice();
  split.reply("I'm hanging");
  split.reply('up now.', 'ben');
  split.timers.advance(60_000);
  assert.deepEqual(split.actions, [], 'never assemble an action across speakers');
});

test('the room can keep talking during an explicit Leave without keeping the speaker in it', () => {
  const v = voice();
  v.ups.event(v.held, 'answerStarted');
  v.ups.event(v.held, 'speechStarted');
  v.ups.sound(v.held, 48_000);
  v.ups.event(v.held, 'said', LEAVE, 'ava');
  v.ups.event(v.held, 'answerDone');
  v.timers.advance(PLAYED_MS + 999);
  v.ups.loud(v.held);
  v.ups.event(v.held, 'heardPartial', 'Ben, what');
  v.ups.event(v.held, 'heard', 'Ben, what is next?');
  assert.deepEqual(v.actions, []);
  v.timers.advance(1);
  assert.deepEqual(v.actions, ['leave:ava']);
});

test('asking the host cancels a pending self-exit by the same speaker', () => {
  const v = voice();
  v.reply(LEAVE);
  v.reply("I'll ask the host to end the meeting for everybody.", 'ava');
  assert.deepEqual(v.actions, ['end:ava']);
  v.timers.advance(60_000);
  assert.deepEqual(v.actions, ['end:ava']);
  v.held.closed = true;
  v.reply(REQUEST);
  assert.deepEqual(v.actions, ['end:ava']);
});

test('closing the shared voice during playback prevents both pending exits', () => {
  const v = voice();
  v.reply(LEAVE, 'ava');
  v.reply(LEAVE, 'ben');
  v.held.closed = true;
  v.timers.advance(60_000);
  assert.deepEqual(v.actions, []);
});

test('a phone call is not a room: no meeting actions, a direct hang-up still works', () => {
  for (const action of ["I'm hanging up now.", 'I’ll leave this call now.', 'Ich lege jetzt auf.']) {
    const v = voice(false);
    v.reply(REQUEST);
    v.reply(LEAVE);
    v.timers.advance(60_000);
    assert.deepEqual(v.actions, []);
    v.reply(action);
    v.timers.advance(PLAYED_MS);
    assert.deepEqual(v.actions, ['leave:ava']);
  }
});
