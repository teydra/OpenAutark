// The stop in a live call (runtime/calls/live/stop.ts, spoken-stop.ts) on the real dispatcher with a fake engine. In the call of
// 22.12.2026 Stanislaus said "Stopp, stopp" about his own video take; a word match stopped his agent, and a red panel asked him to
// say or tap "Continue". So here: the word "Stopp" alone stops nothing; the voice (or, without one, a small model) that heard the
// sentence says whether the work was meant; a meant stop ends the running turn in the same tick; and the person's next sentence
// reaches the agent by itself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;
type Sink = ReturnType<Setup['hub']['attachVoice']>;

const notes = (call: { request: { notes: Array<{ text: string }> } }) => call.request.notes.map((item) => item.text).join('\n');
const lines = (s: Setup) => s.hub.entry('call_1')!.lines.map((line) => line.text);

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
  sink.answerStarted?.();
  sink.answerDelta?.(text);
  sink.said(text, { words: text.split(' ').length });
  sink.answerDone?.();
}

/** The person says one sentence and is quiet for a moment. `answered`: it is transcribed late, the n-th last begun answer took it up already. */
async function says(s: Setup, sink: Sink, text: string, answered?: number): Promise<void> {
  sink.heard(text, 'person-mic', answered);
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
}

/** The small model of a call without a voice: `answer` decides each question. */
function judge(answer: (input: string) => boolean) {
  const asked: string[] = [];
  const opener = ((request: { purpose: string }) => ({
    open: () => {},
    say: async (line: { input: string }) => {
      if (request.purpose !== 'call stop') return { text: '' };
      asked.push(line.input);
      const structured = { stop: answer(line.input) };
      return { structured, text: JSON.stringify(structured) };
    },
    close: () => {},
  })) as unknown as ChatOpener;
  return { asked, opener };
}

test('"Stopp, stopp" about something else leaves the work running: the voice answers it, the agent just hears the line', async () => {
  const s = liveSetup();
  s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  const { run } = await avaWorks(s);
  sink.heardPartial('Stopp, stopp', 'person-mic');
  await says(s, sink, 'Stopp, stopp, ich habe mich versprochen, ich nehme das Video noch mal auf');
  answers(sink, 'Klar, nimm dir Zeit.');
  await s.flush();
  assert.equal(run.done, false, 'the work goes on');
  assert.ok(!session.said.includes('interrupt'), 'the voice is not cut');
  assert.ok(!lines(s).some((text) => /stopped Ava's work/.test(text)));
  assert.match(s.executor.steered.at(-1)!.text + s.executor.steered[0].text, /ich habe mich versprochen/, 'the running turn heard the sentence');
});

test('a meant stop: the voice says "Gestoppt.", and with that word the turn ends where it runs', async () => {
  const s = liveSetup();
  s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  const { run } = await avaWorks(s);
  sink.heard('Stopp, nicht so', 'person-mic');
  sink.answerStarted();
  sink.answerDelta!('Gestoppt');
  assert.equal(run.done, false, 'half a word could still become another sentence');
  const wall = performance.now();
  sink.answerDelta!('Gestoppt.');
  const wallMs = performance.now() - wall;
  assert.equal(run.done, true, 'stopped in the same tick, while the voice still speaks');
  assert.ok(wallMs < 200, `the code path takes ${wallMs.toFixed(1)} ms`);
  assert.ok(!session.said.includes('interrupt'), 'its own "Gestoppt." is heard to the end');
  sink.said('Gestoppt.', { words: 1 });
  sink.answerDone();
  await s.flush();
  s.timers.advance(60_000);
  await s.flush();
  assert.deepEqual(s.dispatcher.activity(), [], 'nothing starts again by itself');
  assert.equal(s.executor.calls.length, 1);
  const told = lines(s).filter((text) => /stopped Ava's work/.test(text));
  assert.equal(told.length, 1, 'one stop, one line');
  assert.match(told[0], /What was running may be half done/);
});

test('after a stop the next sentence reaches the agent without any "continue", with what was stopped', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const { task } = await avaWorks(s);
  sink.heard('Stopp', 'person-mic');
  answers(sink, 'Gestoppt.');
  await s.flush();
  assert.equal(s.executor.calls.length, 1);
  await says(s, sink, 'Nimm lieber den Server');
  assert.equal(s.executor.calls.length, 2, 'their words woke Ava');
  const next = s.executor.last();
  assert.equal(next.request.agentId, 'ag_ava');
  assert.equal(next.request.conversationId, s.call, 'she answers where they talk');
  assert.match(notes(next), /Nimm lieber den Server/);
  assert.match(notes(next), new RegExp(`stopped .* work at .*task "Build the release" ${task.id.replace(/\./g, '\\.')} – paused until it is opened again`));
});

test('the stop sentence is transcribed after the voice said "Gestoppt.", whole or its rest: a line of the call that wakes nobody', async () => {
  for (const before of ['', 'Stopp,']) {
    const s = liveSetup();
    s.startCall();
    const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
    const { run } = await avaWorks(s);
    if (before) sink.heard(before, 'person-mic');
    answers(sink, 'Gestoppt.');
    await s.flush();
    assert.equal(run.done, true);
    await says(s, sink, before ? 'hör auf damit' : 'Stopp, hör auf damit', 1);
    s.timers.advance(60_000);
    await s.flush();
    assert.equal(s.executor.calls.length, 1, 'the stop sentence itself wakes nobody');
    assert.ok(lines(s).some((text) => /hör auf damit/.test(text)), 'it stays in the call');
    await says(s, sink, 'Nimm lieber den Server');
    assert.equal(s.executor.calls.length, 2, 'the next one wakes her');
    assert.match(notes(s.executor.last()), /hör auf damit[\s\S]*Nimm lieber den Server/, 'and she reads both');
  }
});

test('a next sentence that is itself transcribed late wakes her: an answer after the stop had taken it up, not the stop', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  await avaWorks(s);
  answers(sink, 'Gestoppt.');
  answers(sink, 'Mach ich.');
  await says(s, sink, 'Stopp, hör auf damit', 2);
  s.timers.advance(60_000);
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'two answers back is the stop');
  await says(s, sink, 'Nimm lieber den Server', 1);
  assert.equal(s.executor.calls.length, 2);
});

test('the next words overtake the late rest of the stop, in the same moment: they wake her', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  await avaWorks(s);
  sink.heard('Stopp,', 'person-mic');
  answers(sink, 'Gestoppt.');
  sink.heard('Nimm lieber den Server', 'person-mic');
  await says(s, sink, 'hör auf damit', 1);
  assert.equal(s.executor.calls.length, 2);
  assert.match(notes(s.executor.last()), /Nimm lieber den Server/);
});

test('"Stopp" said twice stops once: the second one, answered again, wakes nobody the first one stopped', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  await avaWorks(s);
  sink.heard('Stopp', 'person-mic');
  answers(sink, 'Gestoppt.');
  await s.flush(); // her turn has ended: the second one finds nothing running
  sink.heard('Stopp, hab ich gesagt', 'person-mic');
  answers(sink, 'Gestoppt.');
  s.timers.advance(60_000);
  await s.flush();
  assert.equal(s.executor.calls.length, 1);
  await says(s, sink, 'Nimm lieber den Server');
  assert.equal(s.executor.calls.length, 2);
});

test("work stopped in the call's own chat goes on as its task, also when they speak before the stopped turn has ended", async () => {
  const s = liveSetup();
  const task = s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' });
  await s.flush();
  s.log.records.set('call_1', { id: 'call_1', startedAt: s.clock.now(), participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: s.clock.now(), until: s.clock.now() + 45_000 } } as never);
  s.log.start(threadOf(s.services, task.id).id, 'call_1'); // they called her from the task itself
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  // An engine that takes its time to end: its turn pauses the task only then, and a pause takes back every wake on the task
  // (tasks/ownership.ts) – a wake that carried their words already would be lost.
  let ended = () => {};
  const interrupt = s.dispatcher.interrupt.bind(s.dispatcher);
  s.dispatcher.interrupt = async (...args) => {
    const stopped = await interrupt(...args);
    await new Promise<void>((resolve) => { ended = resolve; });
    s.tasks.pause(task.id, HUMAN_ID);
    return stopped;
  };
  sink.heard('Stopp', 'person-mic');
  answers(sink, 'Gestoppt.');
  await says(s, sink, 'Bau es auf dem Server');
  assert.equal(s.executor.calls.length, 1, 'their words wait for the end of the stopped turn');
  ended();
  await s.flush();
  assert.equal(s.executor.calls.length, 2, 'and wake her then, by themselves');
  const next = s.executor.last();
  assert.equal(next.request.reason, 'manual');
  assert.equal(next.request.taskId, task.id);
  assert.match(notes(next), /Bau es auf dem Server/);
});

test('a hand-over or a name right after the stop waits for the person; a stop that nothing runs under is silence only', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  answers(sink, 'Gestoppt.');
  await s.flush();
  assert.deepEqual(lines(s), ['Gestoppt.'], 'nothing ran: no line about a stop');
  await avaWorks(s);
  sink.heard('Stopp', 'person-mic');
  answers(sink, 'Gestoppt.');
  await s.bridge.voiceRead('call_1', 'ag_ava', 'go on with the build', 'now');
  await s.bridge.addressed('call_1', ['ag_ava']);
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'the voice cannot start it again on its own');
  await says(s, sink, 'Mach weiter, aber auf dem Server');
  assert.equal(s.executor.calls.length, 2);
  assert.equal(entry.stops.length, 1);
});

test('the voice reads out a post that says "gestoppt", or answers a caller: no stop', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const { run } = await avaWorks(s);
  s.chats.send({ conversationId: s.call, body: 'Gestoppt. Der alte Server ist aus.', authorId: 'ag_ben', authorKind: 'agent' });
  await s.flush();
  answers(sink, 'Gestoppt. Der alte Server ist aus.');
  await s.flush();
  assert.equal(run.done, false);
  sink.heard('Stop the agents', 'caller:Unknown');
  answers(sink, 'Stopped.');
  sink.heard('Stop everything', 'app:Player');
  answers(sink, 'Stopped.');
  await s.flush();
  assert.equal(run.done, false, "only the person's words stop their agents");
});

test('the Stop button cuts the voice, ends the turn at once and needs nobody to continue', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  const { run } = await avaWorks(s);
  const pressed = s.stops.stop(entry, 'button');
  assert.equal(run.done, true, 'in the same tick');
  assert.ok(session.said.includes('interrupt'));
  assert.deepEqual(await pressed, ['ag_ava']);
  s.chats.send({ conversationId: s.work, body: 'and the docs', authorId: 'human' });
  await s.flush();
  assert.equal(s.executor.calls.length, 2, 'a typed line is work like any other: nothing is on hold');
  s.executor.last().finish();
  await s.flush();
  await says(s, sink, 'Und jetzt den Server');
  assert.match(notes(s.executor.last()), /Und jetzt den Server/);
});

test('words transcribed after the Stop button was pressed wake her, late for an answer or not: no answer of the voice stopped her', async () => {
  for (const answered of [undefined, 1]) {
    const s = liveSetup();
    const entry = s.startCall();
    const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
    await avaWorks(s);
    answers(sink, 'Ava baut gerade.');
    await s.stops.stop(entry, 'button');
    await says(s, sink, 'Nimm lieber den Server', answered);
    assert.equal(s.executor.calls.length, 2);
  }
});

test("the call ends right after a stop: nothing wakes the agent again, and the hand-over that waited is gone", async () => {
  const s = liveSetup();
  const entry = s.startCall();
  await avaWorks(s);
  await s.stops.stop(entry, 'button');
  s.log.end(s.call, 'call_1');
  await s.flush();
  assert.equal(s.executor.calls.length, 1);
  assert.equal(s.live.hub.entry('call_1'), undefined);
});

test('a call without a voice of its own: a small model judges each sentence while an agent works', async () => {
  const model = judge((input) => /The sentence to judge:\n.*nicht so/.test(input));
  const s = liveSetup(model.opener);
  const entry = s.startCall(); // the device listens and speaks: no session
  s.hub.heard(entry, 'Stopp, das war nichts', 'person-mic');
  await s.flush();
  assert.equal(model.asked.length, 0, 'nobody works: nothing to ask');
  const { run } = await avaWorks(s);
  s.hub.heard(entry, 'Stopp, stopp, ich habe mich versprochen', 'person-mic');
  await s.flush();
  assert.equal(model.asked.length, 1);
  assert.match(model.asked[0], /Before it in the call:\n[^\n]*das war nichts/);
  assert.equal(run.done, false, 'about their own take: the work goes on');
  s.hub.heard(entry, 'Halt, nicht so', 'person-mic');
  await s.flush();
  assert.equal(run.done, true, 'meant for the work: stopped');
  assert.ok(lines(s).some((text) => /stopped Ava's work/.test(text)));
  s.timers.advance(60_000);
  await s.flush();
  assert.equal(s.executor.calls.length, 1, 'the judged sentence is before the stop: it wakes nobody');
});

test('the small model judges nobody else, and not beside a voice that judges itself – unless that voice is quiet', async () => {
  const model = judge(() => true);
  const s = liveSetup(model.opener);
  const entry = s.startCall();
  const { run } = await avaWorks(s);
  s.hub.heard(entry, 'Stop', 'caller:Unknown');
  s.hub.heard(entry, 'Stop', 'person-mic', 'Mia'); // another person of a Team-Call
  await s.flush();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Stopp', 'person-mic');
  await s.flush();
  assert.equal(model.asked.length, 0);
  assert.equal(run.done, false);
  s.hub.setVoiceMode('call_1', 'quiet');
  sink.heard('Stopp', 'person-mic');
  await s.flush();
  assert.equal(model.asked.length, 1);
  assert.equal(run.done, true);
});

test('a small model that fails or answers nothing stops nothing', async () => {
  for (const say of [async () => { throw new Error('no model'); }, async () => ({ text: '' })]) {
    const s = liveSetup((() => ({ open: () => {}, say, close: () => {} })) as unknown as ChatOpener);
    const entry = s.startCall();
    const { run } = await avaWorks(s);
    s.hub.heard(entry, 'Stopp', 'person-mic');
    await s.flush();
    assert.equal(run.done, false, 'the Stop button is there');
  }
});
