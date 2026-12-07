// Stop, hold and resume in a live call (runtime/calls/live/stop.ts, DESIGN calls §5.5) on the real dispatcher with a fake
// engine: the spoken Stop cuts the voice, stops the in-call agent's running turn in the chat that turn runs in (a task's
// chat, not the call's), holds it so no wake starts it again, and a resume wakes it 'manual' on the stopped task with what
// was said since; no running turn = the voice only; the hold ends by itself after 10 min with a line; the call's end lifts it.
// Timings are measured (virtual ms on the manual clock, wall ms for the code path) and printed for NOTES-P2.md.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CALL_HOLD_MS } from '../../../src/shared/model/call-live.ts';
import { HOLD_ENDED, STOPPED_RULE } from '../../../src/runtime/calls/live/stop.ts';
import { STOP_PAUSE_MS } from '../../../src/runtime/calls/live/stop-detector.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

/** Ava works on a task in her work chat (not the call's chat); returns the running fake turn and the task. */
async function avaWorks(s: ReturnType<typeof liveSetup>) {
  const task = s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' }); // wakes Ava on it
  await s.flush();
  const run = s.executor.last();
  assert.equal(run.request.agentId, 'ag_ava');
  assert.equal(run.request.taskId, task.id);
  assert.equal(s.dispatcher.activity()[0]?.conversationId, task.id, "the turn runs in the task's thread, not in the call's chat");
  assert.equal(run.done, false);
  return { run, task };
}

test('the spoken Stop: voice cut, the turn stopped where it runs, held, then resumed on its task with what was said', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  s.hub.attachVoice('call_1', session, VOICE);
  const { run, task } = await avaWorks(s);

  const before = session.said.length; // the Digest's status of Ava's work came first
  const wordEnd = s.clock.now();
  const wall = performance.now();
  s.hub.heardPartial(entry, 'Stop', 'person-mic'); // the word just ended
  s.timers.advance(STOP_PAUSE_MS);
  const wallMs = performance.now() - wall;
  assert.ok(entry.state.stop, 'the stop is in the state (the red banner)');
  assert.equal(entry.state.stop.at - wordEnd, STOP_PAUSE_MS, 'stop set 250 ms after the end of the word');
  assert.deepEqual(entry.state.stop.agents, ['ag_ava']);
  assert.equal(entry.state.stop.by, 'word');
  assert.equal(run.done, true, 'the turn was aborted in the same tick');
  assert.equal(session.said[before], 'interrupt', 'first the voice is cut');
  assert.ok(session.said.includes(`redirect: ${STOPPED_RULE}`));
  assert.equal(entry.state.agents.find((agent) => agent.agentId === 'ag_ava')?.held, true);
  console.log(`[timing] spoken stop: word end → stop set ${entry.state.stop.at - wordEnd} ms (pause rule), code path ${wallMs.toFixed(2)} ms wall`);

  await s.flush();
  assert.deepEqual(s.dispatcher.activity(), [], 'nothing runs');
  s.hub.heard(entry, 'Stop.', 'person-mic'); // the stop's own final: no explanation
  s.chats.send({ conversationId: s.work, body: 'also check the docs', authorId: 'human' }); // a line that would wake Ava
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'the hold: no turn of Ava starts');
  assert.equal(entry.afterStop, 0);

  s.hub.heard(entry, 'Nimm lieber den Server', 'person-mic');
  assert.equal(entry.afterStop, 1, 'their explanation');
  s.chats.send({ conversationId: s.call, body: 'Build it on the server instead', authorId: 'human' }); // typed in the call's chat: go on
  await s.flush();
  assert.equal(entry.state.stop, undefined, 'the banner goes');
  const resumedTurn = () => s.executor.calls.find((call) => call.request.taskId === task.id && call !== run);
  for (let i = 0; i < 5 && !resumedTurn(); i++) { s.executor.calls.filter((call) => !call.done).forEach((call) => call.finish()); await s.flush(); } // the lines that waited run first
  const resumed = resumedTurn();
  assert.ok(resumed, 'Ava goes on with the stopped task');
  assert.equal(resumed.request.reason, 'manual');
  const note = resumed.request.notes.map((item) => item.text).join('\n');
  assert.match(note, /^My voice stopped me at \d\d:\d\d:\d\d/);
  assert.match(note, /Build it on the server instead/);
  assert.match(note, /Nimm lieber den Server/, 'the delta since the stop: what was said');
});

test('a Stop with no running turn only quiets the voice', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  s.hub.attachVoice('call_1', session, VOICE);
  s.hub.heard(entry, 'Stop.', 'person-mic');
  await s.flush();
  assert.deepEqual(session.said, ['interrupt']);
  assert.equal(entry.state.stop, undefined);
});

test('the Stop button awaits the end of the turn; the hold ends by itself after 10 min with a line, then the waiting work runs', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  await avaWorks(s);
  const wall = performance.now();
  const stopped = await s.stops.stop(entry, 'button');
  const turnMs = performance.now() - wall;
  assert.deepEqual(stopped, ['ag_ava']);
  console.log(`[timing] Stop button → the fake engine's turn ended: ${turnMs.toFixed(2)} ms wall`);
  assert.ok(turnMs < 1_000, 'within 1 s');

  s.chats.send({ conversationId: s.work, body: 'and the docs', authorId: 'human' });
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'held');
  s.timers.advance(CALL_HOLD_MS - 1);
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'still held at 9:59.999');
  s.timers.advance(1);
  await s.flush();
  assert.equal(entry.state.stop, undefined);
  const line = s.chats.messages(s.call, { limit: 10 }).find((message) => message.body === HOLD_ENDED);
  assert.ok(line, 'the chat hears that the hold ended');
  assert.equal(s.executor.calls.length, 2, 'the waiting line runs now');
});

test("the call's end lifts the hold without a wake", async () => {
  const s = liveSetup();
  const entry = s.startCall();
  await avaWorks(s);
  await s.stops.stop(entry, 'voice');
  s.log.end(s.call, 'call_1');
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'no resume wake');
  s.chats.send({ conversationId: s.work, body: 'and the docs', authorId: 'human' });
  await s.flush();
  assert.equal(s.executor.calls.length, 2, 'no hold any more: the line runs');
  assert.equal(s.live.hub.entry('call_1'), undefined);
});

test('the voice: pass_on stop is the same trigger; a hand-over after the explanation resumes; one before it does not', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  s.hub.attachVoice('call_1', session, VOICE);
  const { task } = await avaWorks(s);
  assert.match(await s.hub.parts!.toolCall(entry, 'pass_on', { mode: 'stop' }), /^Stopped/);
  await s.flush();
  assert.ok(entry.state.stop);
  assert.equal(entry.state.stop.by, 'voice');
  assert.equal(await s.bridge.voiceRead('call_1', 'ag_ava', 'use the server', 'now'), true);
  assert.ok(entry.state.stop, 'a hand-over before any explanation does not resume');
  s.hub.heard(entry, 'Use the server, not the laptop', 'person-mic');
  await s.bridge.voiceRead('call_1', 'ag_ava', 'Build on the server, not the laptop.', 'next');
  await s.flush();
  assert.equal(entry.state.stop, undefined);
  const resumed = s.executor.last();
  assert.equal(resumed.request.taskId, task.id);
  assert.match(resumed.request.notes.map((item) => item.text).join('\n'), /My voice judged their explanation complete and passes on: "Build on the server, not the laptop\."/);
});
