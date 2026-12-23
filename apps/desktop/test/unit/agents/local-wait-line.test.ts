// 23.1.108 D (11.12.2026, a student's run on a weak PC with a local Ollama model; Vera's review of #643): a first answer took many
// minutes and the live line only said "Working" – a beginner read it as broken. The runtime now tells it through the run's note:
// StallWatch knows a local model is still waiting for its answer, so after 3 minutes the note says it still works, with the minutes
// (refreshed each minute, as the memory queue's longWaitLine does), and "Working" again once it answers. Every live line reads the note.
// Real case from the review: turn-attempt.ts sets the note to "Working" before every engine start – the line must replace it.
// 3.4.77a (a beginner's first job on gemma4:12b: three minutes of "Working", then Stop): the line comes after 15 s, not 3 min, and says
// what the model reads – the request, or a tool's result after a call – never a made-up percentage.
// Owns: these assertions only. Never: real engines or real waiting (fake timers, a manual clock).

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ManualClock } from '../fakes.ts';
import { StallWatch, localWaitLine } from '../../../src/runtime/agents/stall-watch.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { setup } from './fixture.ts';

const MINUTE = 60_000;

/** Fake timers (any number of them): `run(ms)` advances the clock and fires what is due, in order. */
function rig(options: { local?: boolean } = {}) {
  const clock = new ManualClock(0);
  let pending: { fn: () => void; at: number }[] = [];
  const timers: Timers = {
    set: (fn, ms) => { const timer = { fn, at: clock.now() + ms }; pending.push(timer); return timer; },
    clear: (handle) => { pending = pending.filter((timer) => timer !== handle); },
  };
  const notes: (string | undefined)[] = [];
  const watch = new StallWatch({ now: () => clock.now(), parent: new AbortController().signal, timers, onWait: (note) => notes.push(note), ...(options.local ? { local: true } : {}) });
  const run = (ms: number) => {
    const until = clock.now() + ms;
    for (;;) {
      const due = pending.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      pending = pending.filter((timer) => timer !== due);
      clock.set(due.at);
      due.fn();
    }
    clock.set(until);
  };
  return { watch, run, notes };
}

test('a local model silent for 15 seconds says it reads the request, and the minutes count on each minute', () => {
  const { watch, run, notes } = rig({ local: true });
  watch.start();
  run(15_000 - 1);
  assert.deepEqual(notes, [], 'a short wait stays plain');
  run(1);
  assert.deepEqual(notes, ['Reading your request – a local model reads all of it before it answers']);
  run(MINUTE - 15_000);
  assert.deepEqual(notes.slice(1), ['Reading your request · 1 min – a local model reads all of it before it answers']);
  run(2 * MINUTE);
  assert.deepEqual(notes.slice(2), [localWaitLine(2), localWaitLine(3)]);
  assert.ok(notes.every((note) => !/%/.test(note)), 'no percentage: no local server reports reading progress');
  watch.activity(); // its first words
  assert.equal(notes.at(-1), undefined, 'the first sign of life ends the line: the wait is over, the caller writes the plain note');
  assert.ok(!(notes as unknown[]).includes('Working'), 'StallWatch itself never writes Working');
  const said = notes.length;
  run(10 * MINUTE);
  assert.equal(notes.length, said, 'nothing more once it streams');
});

test('a cloud model says nothing; a running tool call is no wait for the model; a tool result starts the wait again', () => {
  const cloud = rig();
  cloud.watch.start();
  cloud.run(9 * MINUTE);
  assert.deepEqual(cloud.notes, []);

  const { watch, run, notes } = rig({ local: true });
  watch.start();
  watch.call('c1', true); // a command runs for 10 minutes: the model is not waiting
  run(10 * MINUTE);
  assert.deepEqual(notes, []);
  watch.call('c1', false); // the result goes to the model, which reads it before its next words
  run(MINUTE);
  assert.deepEqual(notes, [localWaitLine(0, 'result'), localWaitLine(1, 'result')]);
  assert.equal(notes[0], 'Reading the tool result – a local model reads all of it before it answers');
  watch.call('c2', true);
  assert.equal(notes.at(-1), undefined);
  assert.ok(!(notes as unknown[]).includes('Working'), 'StallWatch itself never writes Working');
  const said = notes.length;
  run(5 * MINUTE);
  assert.equal(notes.length, said);
});

/** A turn on `baseUrl` whose engine stays silent; `answerAt` (minutes) makes it send its first words then. Returns every note the run was given. */
async function turnOn(baseUrl: string, minutes: number, answerAt?: number) {
  const h = setup();
  const plan: TurnPlan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
  let emit!: (delta: string) => void;
  h.state.script = (input) => new Promise((resolve) => {
    emit = (delta) => input.onEvent({ type: 'text', delta });
    input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true });
  });
  const routed = { ...h.routed(), account: { ...h.account, provider: 'openai' as const, baseUrl } };
  const notes: string[] = [];
  const controller = new AbortController();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const attempt = runAttempt(h.services, plan, routed, h.request({ signal: controller.signal, onStatus: (note) => notes.push(note) }), undefined);
    await new Promise((resolve) => setImmediate(resolve));
    const wait = (count: number) => { for (let i = 0; i < count; i++) { h.clock.advance(MINUTE); mock.timers.tick(MINUTE); } };
    wait(answerAt ?? minutes);
    if (answerAt !== undefined) { emit('Hello'); wait(minutes - answerAt); }
    controller.abort();
    await attempt;
    return notes;
  } finally { mock.timers.reset(); }
}

test('runAttempt (the real case): the normal "Working" note is set, and the local model\'s wait replaces it with the minutes line', async () => {
  const notes = await turnOn('http://localhost:11434/v1', 5);
  assert.equal(notes[0], 'Working', 'turn-attempt sets the plain note before every engine start');
  assert.deepEqual(notes.slice(1), [localWaitLine(1), localWaitLine(2), localWaitLine(3), localWaitLine(4), localWaitLine(5)]);
});

test('runAttempt: the minutes line is cleared when the first answer arrives; a cloud model keeps "Working"', async () => {
  const answered = await turnOn('http://localhost:11434/v1', 6, 4);
  assert.deepEqual(answered, ['Working', localWaitLine(1), localWaitLine(2), localWaitLine(3), localWaitLine(4), 'Working']);
  const cloud = await turnOn('https://api.openai.com/v1', 6);
  assert.deepEqual(cloud, ['Working']);
});
