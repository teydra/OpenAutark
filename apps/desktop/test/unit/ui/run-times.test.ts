// b1 G3 (person: "dass du 19 Minuten den gleichen Kommand läuft" · "Oder ist es nur die Zeit, wie lange er arbeitet
// insgesamt?"): the live bar says which time it shows – the whole run, and a step that runs long; a part's page says
// when the part started and since when its current step runs; the runtime keeps when a step became the run's step.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTimes, sinceText, timePieces } from '../../../src/ui/chat/live-text.ts';
import { partReason, partStartedText } from '../../../src/ui/splits/split-text.ts';

const MIN = 60_000;
const T0 = 1_000_000;

test('the bar names the whole run as total; a short step is not named', () => {
  assert.deepEqual(runTimes({ startedAt: T0 }, T0 + 12 * MIN), { text: '12 min total', title: 'Working 12 min in all' });
  assert.equal(runTimes({ startedAt: T0, stepSince: T0 + 11.5 * MIN }, T0 + 12 * MIN).text, '12 min total', 'a step under a minute changes too fast to read');
  assert.equal(runTimes({ startedAt: T0 }, T0 + 20 * 1000).text, '<1 min total');
});

test('a step running a minute or longer shows before the total, so a stuck command is seen at once', () => {
  const out = runTimes({ startedAt: T0, stepSince: T0 + 22 * MIN }, T0 + 41 * MIN);
  assert.equal(out.text, 'this step 19 min · 41 min total');
  assert.equal(out.title, 'The same step for 19 min · working 41 min in all');
  assert.equal(runTimes({ startedAt: T0, stepSince: T0 }, T0 + 9 * MIN).text, '9 min total', 'the first step since the start is the total – said once');
});

test("a split part's line says the time is the part's own whole run", () => {
  assert.equal(runTimes({ startedAt: T0, split: {} }, T0 + 9 * MIN).title, 'Working 9 min this part in all');
  assert.equal(sinceText(T0, T0 + 65 * MIN), '1 h 5 min');
});

test("a part's page at work: when it started, and since when its current step runs", () => {
  const clock = (at: number) => `t+${Math.round((at - T0) / MIN)}`;
  assert.equal(partStartedText(T0, undefined, clock), 'This part started t+0');
  assert.equal(partStartedText(T0, T0 + 30 * 1000, clock), 'This part started t+0');
  assert.equal(partStartedText(T0, T0 + 18 * MIN, clock), 'This part started t+0 · this step since t+18');
});

test('2.1.189: a step that waits says so with its own time, from its first second', () => {
  const run = { startedAt: T0, stepSince: T0 + 23 * MIN, waiting: true as const };
  assert.deepEqual(runTimes(run, T0 + 40 * MIN), { text: 'waiting 17 min · 40 min total', title: 'Waiting for 17 min · working 40 min in all' });
  assert.equal(runTimes(run, T0 + 23 * MIN + 5000).text, 'waiting <1 min · 23 min total');
  assert.equal(runTimes({ ...run, stepSince: T0 }, T0 + 65 * MIN).text, 'waiting 1 h 5 min · 1 h 5 min total', 'the first step too');
  const clock = (at: number) => `t+${Math.round((at - T0) / MIN)}`;
  assert.equal(partStartedText(T0, T0 + 18 * MIN, clock, true), 'This part started t+0 · waiting since t+18');
  assert.equal(partReason({ error: 'It waits.', waits: { line: 'Waiting for tests', since: T0 + 5 * MIN } }, clock), 'Waiting for tests, since t+5');
  assert.equal(partReason({ error: 'Its model was away.' }, clock), 'Its model was away.');
});

test('2.1.189: the time is two pieces – what counts now, and the total a narrow chat hides; a total alone stays whole', () => {
  const pieces = (run: Parameters<typeof runTimes>[0], at: number) => timePieces(runTimes(run, at).text);
  assert.deepEqual(pieces({ startedAt: T0, stepSince: T0 + 23 * MIN, waiting: true }, T0 + 40 * MIN), { now: 'waiting 17 min', total: ' · 40 min total' });
  assert.deepEqual(pieces({ startedAt: T0, stepSince: T0 + 31 * MIN }, T0 + 40 * MIN), { now: 'this step 9 min', total: ' · 40 min total' });
  assert.deepEqual(pieces({ startedAt: T0 }, T0 + 12 * MIN), { now: '12 min total', total: '' });
});
