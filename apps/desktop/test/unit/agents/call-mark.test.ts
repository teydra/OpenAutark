// A called agent's answer in its own words (3.1.157): `<accept/>` or `<reject>sentence</reject>` – runtime/agents/call-mark.ts
// finds it outside code and takes it out; runtime/agents/turn-attempt.ts passes it on from a word said between two steps
// and from the final text. A run nobody called keeps every word.
// Owns: these assertions only. Never: a seat in a call (calls/live/agent-call.test.ts) or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askRun, callAnswer, heardAnswer, type CallAnswer } from '../../../src/runtime/agents/call-mark.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { setup } from './fixture.ts';

test('every form of an answer counts and leaves the words', () => {
  for (const [text, rest, answer] of [
    ['<accept/>', '', { accept: true }],
    ['<accept>', '', { accept: true }],
    ['<Accept />\nI go on.', 'I go on.', { accept: true }],
    ['<accept></accept> I go on.', 'I go on.', { accept: true }],
    ['<reject>In a test, back at ten.</reject>', '', { accept: false, why: 'In a test, back at ten.' }],
    ['I go on.\n<reject>\nIn a\ntest.\n</reject>', 'I go on.', { accept: false, why: 'In a test.' }],
    ['<reject/>', '', { accept: false }],
    ['<reject>In a test\nI go on.', 'I go on.', { accept: false, why: 'In a test' }],
  ] as [string, string, CallAnswer][]) {
    const found = callAnswer(text);
    assert.deepEqual([found.text.trim(), found.answer], [rest, answer], JSON.stringify(text));
  }
});

test('the last answer counts', () => {
  assert.deepEqual(callAnswer('<accept/> No, wait.\n<reject>I am in a test.</reject>').answer, { accept: false, why: 'I am in a test.' });
});

test('an answer written as code is only words', () => {
  for (const text of ['I write `<accept/>` to come in.', '```\n<reject>no</reject>\n```', 'Nothing here.']) {
    assert.deepEqual(callAnswer(text), { text }, JSON.stringify(text));
  }
});

test('only the called run is heard, and only until the call is over for it', () => {
  const services = {}, heard: CallAnswer[] = [];
  const end = askRun(services, 'run_1', (answer) => heard.push(answer));
  assert.equal(heardAnswer(services, 'run_2', '<accept/>'), '<accept/>');
  assert.equal(heardAnswer(services, 'run_1', 'Still building.'), 'Still building.');
  assert.deepEqual(heard, []);
  assert.equal(heardAnswer(services, 'run_1', '<accept/> ok').trim(), 'ok');
  assert.deepEqual(heard, [{ accept: true }]);
  end();
  assert.equal(heardAnswer(services, 'run_1', '<accept/>'), '<accept/>');
});

/** One attempt of a called run that says `between` between two steps and `final` at the end. */
async function attempt(between: string, final: string) {
  const h = setup(), heard: CallAnswer[] = [];
  const request = h.request();
  askRun(h.services, request.runId, (answer) => heard.push(answer));
  h.state.script = async (input) => {
    if (between) input.onEvent({ type: 'commentary', text: between });
    return { text: final, stop: 'done' };
  };
  const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
  const result = await runAttempt(h.services, plan, h.routed(), request, undefined);
  return { heard, text: result.result.text, notes: JSON.stringify(h.services.runs.items(request.runId)) };
}

test('an answer between two steps is heard at once, and no note shows the tag', async () => {
  const { heard, text, notes } = await attempt('<accept/>', 'Built.');
  assert.deepEqual(heard, [{ accept: true }]);
  assert.equal(text, 'Built.');
  assert.doesNotMatch(notes, /accept/);
  const words = await attempt('<reject>In a test.</reject> Next the build.', 'Built.');
  assert.deepEqual(words.heard, [{ accept: false, why: 'In a test.' }]);
  assert.doesNotMatch(words.notes, /reject/);
  assert.match(words.notes, /Next the build\./, 'its other words stay');
});

test('an answer in the final text is heard, and the text goes on without it', async () => {
  const { heard, text } = await attempt('', 'Built.\n<accept/>');
  assert.deepEqual(heard, [{ accept: true }]);
  assert.equal(text.trim(), 'Built.');
});
