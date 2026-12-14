// Feedback 0DEC6EB3 (23.1.75): an agent that moves to another PC takes its split groups with it – the group, its finished
// results – and a part still running or waiting is not lost: it is cut here and runs again from its brief on the new PC, once.
// Owns: the hand-over of parts (splits/handover.ts) on two real split services. Never: the sync of the record (move.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVED_NOTE, PUT_BACKS } from '../../../src/runtime/splits/reconcile.ts';
import { MOVED_TEXT, splitsOf, stopForMove, takeSplits } from '../../../src/runtime/splits/handover.ts';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import { part, splitAndEnd, world } from './fixture.ts';

const told = (notes: Array<{ text: string }>) => notes.some((note) => note.text === MOVED_NOTE);

/** Ava split three parts, one at a time: the first is done with a result, the second runs, the third waits. */
function movingAva() {
  const old = world({ partsAtOnce: 1 });
  const groupId = splitAndEnd(old, [part('Read the logs'), part('Write the fix'), part('Check the docs')]);
  const [first, second, third] = old.splits.list({ groupId })[0].splits.map((split) => split.id);
  old.lanes.end(first, 'done', { answer: 'The logs show one retry loop in the sender.' });
  assert.deepEqual(old.splits.list({ groupId })[0].splits.map((split) => split.status), ['done', 'running', 'queued']);
  return { old, groupId, first, second, third };
}

test('a move stops the group: the running part is cut, the waiting one never starts here, and nobody is woken for it', () => {
  const { old, groupId, second, third } = movingAva();
  old.wakes.claim('ag_ava'); // the wake of the part that ended is not what this checks
  assert.equal(stopForMove(old.services, 'ag_ava'), 2);
  const group = old.splits.list({ groupId })[0];
  assert.deepEqual(group.splits.map((split) => [split.status, split.error]), [['done', undefined], ['stopped', MOVED_TEXT], ['stopped', MOVED_TEXT]]);
  assert.equal(group.status, 'stopped');
  assert.ok(old.lanes.stopped.some((stop) => stop.splitId === second), 'the running part is cut');
  assert.equal(old.lanes.started.includes(third), false, 'the waiting one never starts here');
  assert.deepEqual(old.wakes.claim('ag_ava'), [], 'the group does not wake the agent on the PC it left');
});

test('23.1.75: on the new PC the running part is put back and runs again from its brief, the waiting one after it, and the group wakes the agent there', () => {
  const { old, groupId, second, third } = movingAva();
  stopForMove(old.services, 'ag_ava');
  const wire = JSON.parse(JSON.stringify(splitsOf(old.services, 'ag_ava'))); // as the peer channel carries it

  const next = world({ partsAtOnce: 1 });
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  const group = next.splits.list({ groupId })[0];
  assert.equal(group.id, groupId, 'the same group id');
  assert.equal(group.status, 'running', 'the group goes on');
  assert.deepEqual(group.splits.map((split) => split.status), ['done', 'running', 'queued'], 'the cut part runs again, the next one waits for its lane');
  assert.deepEqual(next.lanes.started, [second], 'the part the move cut starts here');
  const turn = next.lanes.turns[0];
  assert.match(turn.notes[0].text, /^I have just split myself: /, 'from its brief');
  assert.equal(turn.notes.at(-1)?.text, MOVED_NOTE, 'and it reads why it runs again');
  assert.equal(next.splits.get(second)?.split.attempts, 1, 'the cut attempt does not count');
  assert.match(next.splits.results('ag_ava', { groupId }), /The logs show one retry loop in the sender\./, 'the finished result came along');

  next.lanes.end(second, 'done', { answer: 'The fix is in the sender.' });
  assert.deepEqual(next.lanes.started, [second, third]);
  assert.equal(told(next.lanes.turns[1].notes), false, 'a part that never started reads no restart line');
  next.lanes.end(third, 'done', { answer: 'The docs are fine.' });
  assert.equal(next.splits.list({ groupId })[0].status, 'settled');
  assert.ok(next.wakes.claim('ag_ava').length > 0, 'the agent is woken here with the three results');
  assert.match(next.splits.pendingResults('ag_ava', 'ch_launch')?.text ?? '', /The fix is in the sender\./);
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 0, 'a second hand-over of the same groups changes nothing');
});

test('split hand-over keeps run attribution local in both directions', () => {
  const { old, first } = movingAva();
  stopForMove(old.services, 'ag_ava');
  const local = { initiator_person_id: 'person-synthetic', initiator_message_id: 'msg_fixture', initiator_message_seq: 3, initiator_content_hash: 'digest' };
  old.services.db.run('UPDATE runs SET initiator_person_id = ?, initiator_message_id = ?, initiator_message_seq = ?, initiator_content_hash = ? WHERE split_id = ?',
    [...Object.values(local), first]);
  const wire = splitsOf(old.services, 'ag_ava')!;
  const run = wire.runs.find((row) => row.split_id === first)!;
  for (const key of Object.keys(local)) assert.equal(Object.hasOwn(run, key), false);

  const next = world();
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', {
    ...wire, runs: [{ ...run, ...local }],
  }), 1);
  const saved = next.services.db.get('SELECT * FROM runs WHERE id = ?', [String(run.id)])!;
  for (const key of Object.keys(local)) assert.equal(saved[key], null);
  assert.equal(saved.device_id, 'dev_old');
  assert.equal(saved.status, 'done');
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

test('a part that moved more often than the put-back bound stays stopped with MOVED_TEXT', () => {
  const { old, groupId, second } = movingAva();
  stopForMove(old.services, 'ag_ava');
  const wire = JSON.parse(JSON.stringify(splitsOf(old.services, 'ag_ava')));
  const [run] = wire.runs.filter((row: { split_id: string }) => row.split_id === second);
  for (let n = 0; n < SPLIT_LIMITS.attempts + PUT_BACKS; n++) wire.runs.push({ ...run, id: `${run.id}_flap${n}` }); // one run per earlier move
  const next = world({ partsAtOnce: 1 });
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  const group = next.splits.list({ groupId })[0];
  assert.deepEqual([group.splits[1].status, group.splits[1].error], ['stopped', MOVED_TEXT], 'the flapping part is not put back');
  assert.equal(next.lanes.started.includes(second), false, 'and does not start here');
  assert.deepEqual(next.lanes.started, [group.splits[2].id], 'the part that never ran still goes on');
});
