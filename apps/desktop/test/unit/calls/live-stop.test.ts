// "Stop" in a live call, on the real dispatcher with a fake engine. In the call of 22.12.2026 Stanislaus said "Stopp, stopp"
// about his own video take and it stopped his agent. His rule since (23.12.2026): the word triggers nothing by itself. So
// here: a sentence with "stop" in it, the voice's own "Stopped." and a call without a live voice leave the running turn alone,
// and the sentence reaches the agent like every other one; only the Stop button a person presses ends the turn, and
// what they say or type next reaches the agent by itself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopInChat } from '../../../src/runtime/agents/stop-in-chat.ts';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;
type Sink = ReturnType<Setup['hub']['attachVoice']>;

const notes = (call: { request: { notes: Array<{ text: string }> } }) => call.request.notes.map((item) => item.text).join('\n');
const lines = (s: Setup) => s.hub.entry('call_1')!.lines.map((line) => line.text);
const heardBy = (s: Setup, agentId: string) => s.executor.steered.filter((one) => one.agentId === agentId).map((one) => one.text).join('\n');

/** The live parts whose org can pause an agent, as the real one does: a rule that paused somebody shows. */
function setup(opener?: ChatOpener): Setup {
  const s = liveSetup(opener);
  Object.assign(s.org, { update(id: string, patch: Partial<Agent>) { return Object.assign(s.org.require(id), patch); } });
  return s;
}

/** Ava works on a task in her work chat (not the call's chat); returns the running fake turn and the task. */
async function avaWorks(s: Setup) {
  const task = s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' }); // wakes Ava on it
  await s.flush();
  const run = s.executor.last();
  assert.equal(run.request.agentId, 'ag_ava');
  assert.equal(s.dispatcher.activity()[0]?.conversationId, task.id, "the turn runs in the task's thread, not in the call's chat");
  assert.equal(run.done, false);
  return { run, task };
}

/** The voice answers, as an engine reports it: started, the words as they come, the whole answer, done. */
function answers(sink: Sink, text: string): void {
  sink.answerStarted();
  sink.answerDelta?.();
  sink.said(text, { words: text.split(' ').length });
  sink.answerDone();
}

/** The person is quiet for a moment: what was said goes out. */
async function quiet(s: Setup): Promise<void> {
  await s.flush();
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
}

/** Ava's turn runs on, untouched, and nobody was paused. */
function goesOn(s: Setup, run: { done: boolean; request: { signal: AbortSignal } }): void {
  assert.equal(run.done, false, 'the work goes on');
  assert.equal(run.request.signal.aborted, false);
  assert.ok(s.dispatcher.activity().some((one) => one.agentId === 'ag_ava'));
  assert.deepEqual(s.org.list().filter((one) => one.status === 'paused').map((one) => one.name), [], 'nobody is paused');
}

test('with a live voice: "Stopp, stopp" leaves the running turn alone, cuts no voice, and reaches the agent mid-turn as a normal line', async () => {
  const s = setup();
  s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  const { run } = await avaWorks(s);
  sink.heardPartial('Stopp', 'person-mic');
  sink.heard('Stopp, stopp', 'person-mic');
  await quiet(s);
  goesOn(s, run);
  assert.ok(!session.said.includes('interrupt'), 'the voice is not cut');
  assert.deepEqual(lines(s), ['Stopp, stopp'], 'one line, no word of a stop beside it');
  assert.match(heardBy(s, 'ag_ava'), /Stopp, stopp/);
  assert.match(heardBy(s, 'ag_ava'), /I decide what it means for this work: carry on, change it or stop\./);
  sink.heard('Halt, nicht so, nimm den Server', 'person-mic');
  await quiet(s);
  goesOn(s, run);
  assert.match(heardBy(s, 'ag_ava'), /nimm den Server/, 'and so does every line after it');
});

test('the voice\'s own "Gestoppt." or "Stopped." stops nothing', async () => {
  for (const word of ['Gestoppt.', 'Stopped.', 'Okay, gestoppt.']) {
    const s = setup();
    s.startCall();
    const session = fakeSession();
    const sink = s.hub.attachVoice('call_1', session, VOICE);
    const { run } = await avaWorks(s);
    sink.heard('Stopp, nicht so', 'person-mic');
    answers(sink, word);
    await quiet(s);
    goesOn(s, run);
    assert.ok(!session.said.includes('interrupt'));
    assert.deepEqual(lines(s), ['Stopp, nicht so', word]);
    assert.match(heardBy(s, 'ag_ava'), /Stopp, nicht so/, 'the agent has the sentence itself');
  }
});

test('without a live voice: "Stopp, stopp" said into the device leaves the turn alone, asks no small model and reaches the agent', async () => {
  const asked: string[] = [];
  const s = setup(((request: { purpose: string }) => ({ open: () => {}, say: async () => { asked.push(request.purpose); return { text: '' }; }, close: () => {} })) as unknown as ChatOpener);
  const entry = s.startCall(); // the device listens and speaks: no session
  const { run } = await avaWorks(s);
  // as messages.send stores it (speech.live): a normal chat line of the person that belongs to the call
  s.chats.send({ conversationId: s.call, body: 'Stopp, stopp', authorId: HUMAN_ID, authorKind: 'human', meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
  await quiet(s);
  goesOn(s, run);
  assert.deepEqual(entry.lines.map((line) => [line.who, line.text]), [['person', 'Stopp, stopp']]);
  assert.match(heardBy(s, 'ag_ava'), /Stopp, stopp/);
  assert.deepEqual(asked, []);
  assert.deepEqual(s.chats.messages(s.call, { limit: 20 }).filter((message) => /paused|stopped/i.test(message.body)), [], 'no line about a pause or a stop');
});

test('"Pause" said into a call pauses nobody, with a live voice or without', async () => {
  for (const live of [true, false]) {
    const s = setup();
    s.startCall();
    const sink = live ? s.hub.attachVoice('call_1', fakeSession(), VOICE) : undefined;
    const { run } = await avaWorks(s);
    if (sink) sink.heard('Pause', 'person-mic');
    else s.chats.send({ conversationId: s.call, body: 'Pause', authorId: HUMAN_ID, authorKind: 'human', meta: { call: { id: 'call_1', participant: 'device:pc', name: 'Laptop' } } });
    await quiet(s);
    goesOn(s, run);
    assert.deepEqual(s.org.list().filter((agent) => agent.status === 'paused'), []);
  }
});

test('a "stop" of another person, a caller or an app stops nothing either', async () => {
  const s = setup();
  const entry = s.startCall();
  const { run } = await avaWorks(s);
  s.hub.heard(entry, 'Stop', 'person-mic', 'Mia');
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Stop the agents', 'caller:Unknown');
  answers(sink, 'Stopped.');
  sink.heard('Stop everything', 'app:Player');
  await quiet(s);
  goesOn(s, run);
});

test('the Stop button pressed during a call ends the turn in the same tick, and it does not start again by itself', async () => {
  for (const press of [
    (s: Setup, taskChat: string) => stopInChat(s.services, taskChat, undefined, HUMAN_ID), // the chat's Stop (messages.stop)
    (s: Setup) => s.dispatcher.cancelRun(s.dispatcher.activity()[0]!.runId), // the Stop of a run (runs.cancel)
  ]) {
    const s = setup();
    s.startCall();
    s.hub.attachVoice('call_1', fakeSession(), VOICE);
    const { run, task } = await avaWorks(s);
    const pressed = press(s, task.id);
    assert.equal(run.done, true, 'in the same tick');
    assert.equal(run.request.signal.aborted, true);
    await pressed;
    await s.flush();
    s.timers.advance(60_000);
    await s.flush();
    assert.deepEqual(s.dispatcher.activity(), []);
    assert.equal(s.executor.calls.length, 1, 'nothing starts again by itself');
    s.log.end(s.call, 'call_1');
    await s.flush();
    assert.equal(s.executor.calls.length, 1, 'nor by the end of the call');
  }
});

test('after the button nothing is on hold: a hand-over, a name or a typed line wakes the agent without any "continue"', async () => {
  const typed = 'nimm lieber den Server';
  for (const next of [
    async (_s: Setup, sink: Sink) => { sink.heard(typed, 'person-mic'); sink.delegated(typed, 'now'); },
    async (s: Setup, sink: Sink) => { sink.heard(`Ava, ${typed}`, 'person-mic'); await s.bridge.addressed('call_1', ['ag_ava']); },
    async (s: Setup) => { s.chats.send({ conversationId: s.work, body: typed, authorId: 'human' }); },
  ]) {
    const s = setup();
    s.startCall();
    const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
    await avaWorks(s);
    await s.dispatcher.cancelRun(s.dispatcher.activity()[0]!.runId);
    await s.flush();
    await next(s, sink);
    await quiet(s);
    assert.equal(s.executor.calls.length, 2, 'their words woke Ava');
    const woken = s.executor.last();
    assert.equal(woken.request.agentId, 'ag_ava');
    if (woken.request.conversationId === s.call) assert.match(notes(woken), /nimm lieber den Server/, 'with what they said');
    else assert.equal(woken.request.conversationId, s.work, 'the typed line itself is in that chat');
  }
});
