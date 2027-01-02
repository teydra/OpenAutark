// B-057 track A: the parent's results – pendingResults gives one "Split results" block per thread for the settled groups
// (from each part's 'Answer' run item), bounded to SPLIT_LIMITS.resultChars with a fair share per part and a pointer to
// agents.split_results for a cut one; markGathered closes them (and withdraws the unclaimed fan-in wake); results()
// gives the full text of a group or a part, only to its own agent – B-080: from any of its threads; the fair share itself.
// B-080: a part without last words shows its last note to its origin (agents.split_tell); one that brought nothing failed.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DID_LEAD } from '../../../src/runtime/splits/bounded.ts';
import { TOLD_ITEM } from '../../../src/runtime/splits/results.ts';
import { CHAT, part, splitAndEnd, world } from './fixture.ts';

test('results(): the full text of a group or a part, only for its own agent – also named from another thread (B-080)', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('A'), part('B')]);
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'a'.repeat(30_000) });
  const whole = w.splits.results('ag_ava', { groupId, idx: 1 });
  assert.ok(whole.includes('a'.repeat(30_000)), 'never cut');
  assert.match(w.splits.results('ag_ava', { groupId }), /### #2 B – still running/);
  assert.match(w.splits.results('ag_ava', { thread: CHAT }), new RegExp(groupId));
  // My own group named from another chat: its whole text (chat.read shows me that chat anyway).
  assert.ok(w.splits.results('ag_ava', { groupId, idx: 1, thread: 'ch_kernteam' }).includes('a'.repeat(30_000)), 'named from another thread');
  assert.match(w.splits.results('ag_ava', { thread: 'task:other' }), new RegExp(`group ${groupId}`), 'no group in this thread: my newest');
  assert.equal(w.splits.results('ag_ben', { thread: CHAT }), 'I have no split results yet.');
  assert.throws(() => w.splits.results('ag_ben', { groupId, thread: CHAT }), /belongs to another agent/, 'another agent\'s group stays its own');
  assert.throws(() => w.splits.results('ag_ben', { groupId }), /belongs to another agent/);
  assert.throws(() => w.splits.results('ag_ava', { groupId, idx: 7 }), /has no part #7/);
  assert.throws(() => w.splits.results('ag_ava', { groupId: 'sgr_none' }), /I have no split group sgr_none\./);
});

test('B-080: a done part that reported through agents.split_tell to its origin shows its last note as its result', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Pairs')]);
  const splitId = w.lanes.started[0];
  const runId = w.lanes.lanes.get(splitId)!.runId;
  const told = (text: string) => w.runs.item(runId, { kind: 'note', name: TOLD_ITEM, effectStatus: 'none', data: { text } }); // agents.split_tell {to: 'origin'}
  told('First pair found.');
  w.runs.item(runId, { kind: 'tool_call', name: 'agents.split_tell', effectStatus: 'none', data: { callId: 'call_2', args: JSON.stringify({ to: 2, text: 'Take the EU pairs.' }), summary: 'To my part #2: Take the EU pairs.' } });
  told('EU-IN pairs: Anna and Ben.');
  w.lanes.end(splitId, 'done');
  const block = w.splits.pendingResults('ag_ava', CHAT)!.text;
  assert.match(block, /### #1 Pairs – done · codex:gpt-6\.1-sol · low\nAsked: Do pairs\.\nEU-IN pairs: Anna and Ben\./, 'its last note to its origin, not "(no result text)"');
  const [result, did] = block.split(DID_LEAD);
  assert.ok(did, 'room is left, so what it did is there');
  assert.ok(result.endsWith('\nAsked: Do pairs.\nEU-IN pairs: Anna and Ben.\n'), 'its last words as they are');
  assert.doesNotMatch(result, /no result text|Take the EU pairs|First pair found/);
  assert.match(did, /- agents\.split_tell: To my part #2: Take the EU pairs\./, 'its note to a sibling is a step, never its result');
  assert.match(w.splits.results('ag_ava', { groupId, idx: 1 }), /### #1 Pairs – done · codex:gpt-6\.1-sol · low\nAsked: Do pairs\.\nEU-IN pairs: Anna and Ben\.$/);
});
