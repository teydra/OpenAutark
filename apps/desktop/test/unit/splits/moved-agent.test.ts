// Feedback 0DEC6EB3 (23.1.75): an agent that moves to another PC takes its split groups with it – the group, its finished
// results and an explicit end for every part that had not ended – and nothing of it starts again on either PC.
// Owns: the hand-over of parts (splits/handover.ts) on two real split services. Never: the sync of the record (move.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVED_TEXT, splitsOf, stopForMove, takeSplits } from '../../../src/runtime/splits/handover.ts';
import { part, splitAndEnd, world } from './fixture.ts';

/** Ava split three parts, one at a time: the first is done with a result, the second runs, the third waits. */
function movingAva() {
  const old = world({ partsAtOnce: 1 });
  const groupId = splitAndEnd(old, [part('Read the logs'), part('Write the fix'), part('Check the docs')]);
  const [first, second, third] = old.splits.list({ groupId })[0].splits.map((split) => split.id);
  old.lanes.end(first, 'done', { answer: 'The logs show one retry loop in the sender.' });
  assert.deepEqual(old.splits.list({ groupId })[0].splits.map((split) => split.status), ['done', 'running', 'queued']);
  return { old, groupId, first, second, third };
}

test('a move stops the parts that have not ended – with the reason – and the group settles with the one that did', () => {
  const { old, groupId, second, third } = movingAva();
  assert.equal(stopForMove(old.services, 'ag_ava'), 2);
  const group = old.splits.list({ groupId })[0];
  assert.deepEqual(group.splits.map((split) => [split.status, split.error]), [['done', undefined], ['stopped', MOVED_TEXT], ['stopped', MOVED_TEXT]]);
  assert.equal(group.status, 'settled', 'it ends like any group: its origin gets the results');
  assert.ok(old.lanes.stopped.some((stop) => stop.splitId === second), 'the running part is cut');
  assert.equal(old.lanes.started.includes(third), false, 'the waiting one never starts in its place');
});

test('the new PC reads the original group and its finished result, gets the stopped parts with their reason, and starts nothing', () => {
  const { old, groupId } = movingAva();
  stopForMove(old.services, 'ag_ava');
  const wire = JSON.parse(JSON.stringify(splitsOf(old.services, 'ag_ava'))); // as the peer channel carries it

  const next = world({ partsAtOnce: 1 });
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  const group = next.splits.list({ groupId })[0];
  assert.equal(group.id, groupId, 'the same group id');
  assert.deepEqual(group.splits.map((split) => split.status), ['done', 'stopped', 'stopped']);
  const full = next.splits.results('ag_ava', { groupId });
  assert.match(full, /The logs show one retry loop in the sender\./, 'agents.split_results shows the finished result');
  assert.match(full, /agent moved to another PC/, 'and says why the other two did not end');
  const pending = next.splits.pendingResults('ag_ava', 'ch_launch');
  assert.match(pending?.text ?? '', /The logs show one retry loop/, 'the origin\'s next turn gets its "Split results" block');
  assert.equal(next.splits.get(group.splits[0].id)?.group.id, groupId, 'a part id finds its group (agents.split_tell)');

  next.splits.pump();
  next.splits.reconcile();
  assert.deepEqual(next.lanes.started, [], 'no part starts here');
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 0, 'a second hand-over of the same groups changes nothing');
});

test('a part that was still open in a snapshot (an older release answered it) comes in stopped, never queued', () => {
  const { old, groupId } = movingAva(); // no stopForMove: the second part runs, the third waits
  const wire = JSON.parse(JSON.stringify(splitsOf(old.services, 'ag_ava')));
  const next = world({ partsAtOnce: 1 });
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  const group = next.splits.list({ groupId })[0];
  assert.deepEqual(group.splits.map((split) => split.status), ['done', 'stopped', 'stopped']);
  assert.equal(group.status, 'stopped');
  next.splits.pump();
  assert.deepEqual(next.lanes.started, []);
});

test('a group too big for the answer frame stays behind; the rest of the hand-over still goes', () => {
  const old = world();
  const groupId = splitAndEnd(old, [part('Read the logs')]);
  old.lanes.end(old.splits.list({ groupId })[0].splits[0].id, 'done', { answer: 'One retry loop.' });
  const big = splitAndEnd(old, [part('Dump the whole log')]);
  const bigPart = old.splits.list({ groupId: big })[0].splits[0].id;
  old.lanes.end(bigPart, 'done', { answer: 'Done.' });
  old.services.db.run('UPDATE runs SET summary = ? WHERE split_id = ?', ['x'.repeat(4 * 1024 * 1024), bigPart]); // 4 MiB in one group
  old.services.db.run('UPDATE split_groups SET created_at = created_at + 1000 WHERE id = ?', [big]); // the newest one
  const wire = splitsOf(old.services, 'ag_ava');
  assert.deepEqual(wire?.groups.map((group) => group.id), [groupId], 'the 4 MiB group is skipped, the older one travels');
});

test('only the moved agent\'s own groups are taken', () => {
  const { old } = movingAva();
  stopForMove(old.services, 'ag_ava');
  const wire = JSON.parse(JSON.stringify(splitsOf(old.services, 'ag_ava')));
  const next = world();
  assert.equal(takeSplits(next.services, 'ag_ben', 'dev_old', wire), 0);
  assert.deepEqual(next.splits.list({}), []);
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', { groups: 'x' }), 0, 'a malformed answer is ignored');
});
