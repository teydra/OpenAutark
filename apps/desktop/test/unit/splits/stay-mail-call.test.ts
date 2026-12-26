// Piece B. A call in a chat where a part of the agent stays (a held chat): the bridge of the call (calls/live/bridge.ts) brings
// what is said there to that part – into its running turn, or with the wake that rings for it (stay-mail.test.ts) – and the main
// part gets none of it: not in its turn elsewhere, not in its prompt, not as the lines a call leaves behind at its end.
// Owns: these assertions. That no line comes twice or gets lost is stay-mail-call-once.test.ts; the setup is stay-mail-call-rig.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import { AVA, heldCall } from './stay-mail-call-rig.ts';

test('what is said in the call goes into the running turn of the part, also when the main part does nothing', async (t) => {
  const s = await heldCall(t);
  s.voice.heard('Take the numbers of November', 'person-mic');
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
  assert.deepEqual(s.executor.steered.map((one) => one.runId), [s.part.request.runId]);
  assert.match(s.executor.steered[0]!.text, /Take the numbers of November/);

  s.voice.delegated('Send me the report', 'now');
  await s.flush();
  assert.deepEqual(s.executor.steered.map((one) => one.runId), [s.part.request.runId, s.part.request.runId]);
  assert.match(s.executor.steered[1]!.text, /Send me the report/);
  assert.deepEqual(s.cut, [s.part.request.runId], 'and a tool of the part that only waits ends');
  assert.equal(s.executor.calls.length, 1, 'no turn of the main part');
});

test('while the main part works elsewhere, its turn hears nothing of the call and its waiting tool goes on', async (t) => {
  const s = await heldCall(t);
  const main = await s.turn(s.work);
  assert.equal(main.request.split, undefined);
  s.voice.heard('Take the numbers of November', 'person-mic');
  s.voice.delegated('Send me the report', 'now');
  await s.flush();
  assert.deepEqual([...new Set(s.executor.steered.map((one) => one.runId))], [s.part.request.runId]);
  assert.deepEqual(s.cut, [s.part.request.runId]);
  assert.equal(s.executor.calls.length, 2, 'the part and the main part, each with the turn it had');
});

test('the prompt of the main part holds no section of a call in a held chat, and the part misses no line by it', async (t) => {
  const s = await heldCall(t);
  s.voice.heard('Take the numbers of November', 'person-mic');
  assert.equal(s.bridge.section(AVA), '');
  assert.match(s.bridge.section('ag_ben'), /Take the numbers of November/, 'a colleague in the same chat has it as before');
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
  assert.match(s.executor.steered[0]!.text, /Take the numbers of November/);
});

test('a call that ends in a held chat leaves its lines to the part, not to the next turn of the main part', async (t) => {
  const s = await heldCall(t);
  s.voice.heard('Take the numbers of November', 'person-mic');
  s.log.end(s.call, 'call_1');
  await s.flush();
  assert.deepEqual(takeRepairNotes(s.services, AVA, MAIN_THREAD), []);
  assert.match(JSON.stringify(takeRepairNotes(s.services, 'ag_ben', MAIN_THREAD)), /Take the numbers of November/, 'a colleague gets them as before');
});
