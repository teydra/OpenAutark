// B-080 – a part that waits says why (runtime/splits/runner.ts noteWaiting, results.ts QUEUED_TEXT and statusText,
// the agent's results): every ready part starts at once up to the agent's parts at once (PARTS_AT_ONCE – the
// fixture's 4 here); one beyond it is queued with QUEUED_TEXT as its reason (one write), cleared when it starts; the
// agent reads it in its own words, a part waiting for an account reads so.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUEUED_TEXT } from '../../../src/runtime/splits/results.ts';
import { part, splitAndEnd, world } from './fixture.ts';

test('a 6-part group: four run at once, two wait with the reason; it is cleared when one starts', () => {
  const w = world();
  const groupId = splitAndEnd(w, Array.from({ length: 6 }, (_, index) => part(`P${index + 1}`)));
  const view = () => w.splits.list({ groupId })[0];
  assert.equal(w.lanes.atOnce, 4);
  assert.deepEqual(view().splits.map((split) => [split.idx, split.status, split.error]), [
    [1, 'running', undefined], [2, 'running', undefined], [3, 'running', undefined], [4, 'running', undefined],
    [5, 'queued', QUEUED_TEXT], [6, 'queued', QUEUED_TEXT],
  ]);
  assert.doesNotMatch(QUEUED_TEXT, /\d/, 'no number in it');

  // One write per part: a pump that changes nothing announces nothing.
  const announced = w.of('split.upserted').length;
  w.splits.pump();
  assert.equal(w.of('split.upserted').length, announced);

  // The agent reads the reason in its own words.
  const text = w.splits.results('ag_ava', { groupId });
  assert.match(text, /### #5 P5 – waiting – all the parts I run at once are running; this one starts when one ends/);
  assert.match(text, /6 parts: 4 running, 2 queued/);

  // One part ends: the fifth starts at once and its reason goes; the sixth still waits with it.
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'P1 done.' });
  const [fifth, sixth] = view().splits.slice(4);
  assert.deepEqual([fifth.status, fifth.error], ['running', undefined]);
  assert.deepEqual([sixth.status, sixth.error], ['queued', QUEUED_TEXT]);
  while (w.lanes.lanes.size) w.lanes.end([...w.lanes.lanes.keys()][0], 'done', { answer: 'ok' });
  assert.equal(view().splits.every((split) => split.status === 'done' && split.error === undefined), true);
});
