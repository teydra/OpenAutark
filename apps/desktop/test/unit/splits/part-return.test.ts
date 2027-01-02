// Parts return while siblings still work: a notify part wakes its origin, a quiet one is there with its next turn.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DID_LEAD } from '../../../src/runtime/splits/bounded.ts';
import { CHAT, PARENT, part, splitAndEnd, world, type World } from './fixture.ts';

test('a part comes back on its own while its sibling works; the group closes once both reached the origin', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Answer the CEO', { notify: true }), part('Long job')]);
  const [quick, long] = w.lanes.started;
  w.lanes.end(quick, 'done', { answer: 'The CEO has the numbers.' });
  const wakes = w.wakes.list('ag_ava');
  assert.equal(wakes.length, 1, 'the origin has a wake queued');
  assert.match(wakes[0].note ?? '', /^My part #1 "Answer the CEO" .* ended \(done\)\./);

  const first = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.equal(first.splitIds.length, 1);
  assert.match(first.text, /## .* – 2 parts: 1 done, 1 running/);
  assert.match(first.text, /### #1 Answer the CEO – done[^\n]*\nAsked: [^\n]*\nThe CEO has the numbers\./);
  assert.doesNotMatch(first.text, /### #2/, 'the working part is not in the block');

  w.splits.markGathered('run_next', first.splitIds);
  assert.equal(w.splits.list({ groupId })[0].status, 'running', 'its sibling still works');
  assert.equal(w.wakes.list('ag_ava').length, 0, 'nothing else waits: the wake is withdrawn');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined);

  w.lanes.end(long, 'done', { answer: 'Long job finished.' });
  assert.equal(w.wakes.list('ag_ava').length, 1, 'the second part wakes the origin too (one wake for its return and the group end)');
  const second = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(second.text, /### #2 Long job – done/);
  assert.doesNotMatch(second.text, /### #1/, 'what reached the origin stays out');
  w.splits.markGathered('run_after', second.splitIds);
  const group = w.splits.list({ groupId })[0];
  assert.equal(group.status, 'gathered');
  assert.equal(w.wakes.list('ag_ava').length, 0);
});

/** A step as the journal keeps it (tools/registry.ts, agents/turn-attempt.ts). */
function call(w: World, runId: string, callId: string, name: string, summary: string, ok = true): void {
  w.runs.item(runId, { kind: 'tool_call', name, effectStatus: 'none', data: { callId, summary } });
  w.runs.item(runId, { kind: 'tool_result', name, effectStatus: 'none', data: { callId, ok } });
}

test('what a part did comes with its last words: its steps, thoughts and working notes in order; nothing of its origin', () => {
  const w = world();
  splitAndEnd(w, [part('Research')]);
  call(w, PARENT, 'p1', 'web.search', 'my origin\'s step');
  const runId = w.lanes.lanes.get(w.lanes.started[0])!.runId;
  call(w, runId, 'c1', 'web.search', 'Searched suppliers with hunter2');
  w.runs.item(runId, { kind: 'reasoning', effectStatus: 'none', data: { summary: 'Compare delivery times\nthe details', live: false } });
  w.runs.item(runId, { kind: 'reasoning', effectStatus: 'none', data: { summary: 'still thinking', live: true } });
  w.runs.item(runId, { kind: 'note', name: 'Update', effectStatus: 'none', data: { text: 'Three deliver within a week.', commentary: true } });
  call(w, runId, 'c2', 'web.fetch', 'Read the price list', false);
  call(w, runId, 'c3', 'Bash', 'Ran curl with a token');
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'Found three suppliers.' });
  (w.services as unknown as { secrets: unknown }).secrets = { redact: (text: string) => text.replaceAll('hunter2', '[secret]') };

  const block = w.splits.pendingResults('ag_ava', CHAT)!.text;
  assert.ok(block.endsWith(`Found three suppliers.\n${DID_LEAD}\n- web.search: Searched suppliers with [secret]\n- Compare delivery times\n`
    + '- Three deliver within a week.\n- web.fetch: Read the price list (failed)\n- Bash'), block);
  assert.doesNotMatch(block, /my origin's step|still thinking|curl|the details/);
});

test('without the secrets service nothing of what a part did goes out: only its last words', () => {
  const w = world();
  splitAndEnd(w, [part('Unmasked')]);
  const runId = w.lanes.lanes.get(w.lanes.started[0])!.runId;
  call(w, runId, 'c1', 'web.search', 'Searched with hunter2');
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'Done.' });
  (w.services as unknown as { secrets: unknown }).secrets = undefined;
  const block = w.splits.pendingResults('ag_ava', CHAT)!.text;
  assert.ok(block.endsWith('\nDone.'), block);
  assert.doesNotMatch(block, /hunter2|web\.search/);
});
