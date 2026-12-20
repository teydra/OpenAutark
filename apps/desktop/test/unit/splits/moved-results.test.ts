// The results of an agent's parts after it moved to another PC (reported bug: they did not come back to it): each one
// reaches it there exactly once – also when no part can run again, when a part's work was just being committed, and when the
// PC it left went down before it had stopped the parts.
// Owns: what the agent reads of its parts after a move. Never: which parts run again (moved-agent.test.ts), the request
// for the hand-over (agents/move.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PUT_BACKS } from '../../../src/runtime/splits/reconcile.ts';
import { MOVED_TEXT, splitsOf, stopForMove, takeSplits } from '../../../src/runtime/splits/handover.ts';
import { leaveHere, startMoves } from '../../../src/runtime/agents/move.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import { agent } from '../chat/harness.ts';
import { record } from '../devices/sync-net.ts';
import { CHAT, part, settleGit, splitAndEnd, world, type World } from './fixture.ts';

const wireOf = (w: World) => JSON.parse(JSON.stringify(splitsOf(w.services, 'ag_ava'))); // as the peer channel carries it
const partsOf = (w: World, groupId: string) => w.splits.list({ groupId })[0].splits;

/** The agent's next turn reads exactly these parts' results, and no later turn – nor a repeated hand-over – reads them again. */
function readOnce(w: World, splitIds: string[], wire: unknown): string {
  const read = w.splits.pendingResults('ag_ava', CHAT);
  assert.deepEqual(read?.splitIds, splitIds);
  w.splits.markGathered('run_next', splitIds);
  assert.equal(takeSplits(w.services, 'ag_ava', 'dev_old', wire), 0, 'the same hand-over again changes nothing');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'and nothing is read twice');
  return read!.text;
}

/** The commit of a worktree part's work ends when the returned function is called. */
function heldCommit(w: World): () => void {
  let end: () => void = () => assert.fail('no commit is running');
  w.deps.worktrees.finish = () => new Promise((resolve) => { end = () => resolve({ stat: '1 file changed, +3' }); });
  return () => end();
}

test('no part can run again (each moved too often): the group ends on the new PC and wakes the agent with the results it has', () => {
  const old = world({ partsAtOnce: 1 });
  const groupId = splitAndEnd(old, [part('Read the logs'), part('Write the fix')]);
  const [first, second] = partsOf(old, groupId).map((split) => split.id);
  old.lanes.end(first, 'done', { answer: 'The logs show one retry loop.' });
  stopForMove(old.services, 'ag_ava');
  const wire = wireOf(old);
  const run = wire.runs.find((row: { split_id: string }) => row.split_id === second);
  for (let n = 0; n < SPLIT_LIMITS.attempts + PUT_BACKS; n++) wire.runs.push({ ...run, id: `${run.id}_flap${n}` }); // one run per earlier move

  const next = world();
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  assert.equal(next.splits.list({ groupId })[0].status, 'settled');
  assert.deepEqual(next.lanes.started, []);
  assert.equal(next.wakes.claim('ag_ava').length, 1, 'one wake');
  assert.match(readOnce(next, [first, second], wire), /The logs show one retry loop\./);
});

test('a part read as cut on the old PC runs again here: its real result is read too', () => {
  const old = world();
  const groupId = splitAndEnd(old, [part('Write the fix')]);
  const [only] = partsOf(old, groupId).map((split) => split.id);
  stopForMove(old.services, 'ag_ava');
  const wire = wireOf(old);
  wire.splits[0].gathered_at = wire.splits[0].ended_at;

  const next = world();
  takeSplits(next.services, 'ag_ava', 'dev_old', wire);
  next.lanes.end(only, 'done', { answer: 'The fix is in the sender.' });
  assert.equal(next.wakes.claim('ag_ava').length, 1);
  assert.match(readOnce(next, [only], wire), /The fix is in the sender\./);
});

test('a part whose work is being committed when the agent moves keeps its result; the other one runs again on the new PC', async () => {
  const old = world();
  const commit = heldCommit(old);
  const groupId = splitAndEnd(old, [part('Code', { worktree: true }), part('Docs')]);
  const [code, docs] = partsOf(old, groupId).map((split) => split.id);
  await settleGit();
  old.lanes.end(code, 'done', { answer: 'The sender retries once now.' });
  let left = false;
  const leave = leaveHere(old.services, 'ag_ava', 'dev_new').then(() => { left = true; });
  await settleGit();
  assert.equal(left, false, 'the hand-over waits for the commit');
  commit();
  await leave;
  assert.deepEqual(partsOf(old, groupId).map((split) => split.status), ['done', 'stopped']);

  const wire = wireOf(old);
  const next = world();
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  assert.deepEqual(next.lanes.started, [docs], 'only the part that was cut');
  next.lanes.end(docs, 'done', { answer: 'The docs are fine.' });
  assert.equal(next.wakes.claim('ag_ava').length, 1);
  const text = readOnce(next, [code, docs], wire);
  assert.match(text, /The sender retries once now\./);
  assert.match(text, /The docs are fine\./);
});

test('the only part is being committed when the agent moves: its group comes ended and wakes the agent on the new PC', async () => {
  const old = world();
  const commit = heldCommit(old);
  const groupId = splitAndEnd(old, [part('Code', { worktree: true })]);
  const [code] = partsOf(old, groupId).map((split) => split.id);
  await settleGit();
  old.lanes.end(code, 'done', { answer: 'The sender retries once now.' });
  const leave = leaveHere(old.services, 'ag_ava', 'dev_new');
  commit();
  await leave;

  const wire = wireOf(old);
  const next = world();
  assert.equal(takeSplits(next.services, 'ag_ava', 'dev_old', wire), 1);
  assert.deepEqual(next.lanes.started, [], 'nothing runs again');
  assert.equal(next.wakes.claim('ag_ava').length, 1);
  assert.match(readOnce(next, [code], wire), /The sender retries once now\./);
});

test('the person stops a group while a part\'s work is committed: it stays stopped and tells its origin once', async () => {
  const w = world();
  const commit = heldCommit(w);
  const groupId = splitAndEnd(w, [part('Code', { worktree: true })]);
  await settleGit();
  w.lanes.end(partsOf(w, groupId)[0].id, 'done', { answer: 'Done.' });
  w.splits.stop({ groupId }, 'human');
  commit();
  await settleGit();
  assert.equal(w.splits.list({ groupId })[0].status, 'stopped');
  const woken = w.wakes.claim('ag_ava');
  assert.equal(woken.length, 1, 'the late commit adds no second wake');
  assert.match(woken[0].note!, /Stopped by the person\./);
});

test('this PC went down before it had stopped the parts of an agent that moved away: they stop at the next start', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Write the fix')]);
  const devices = new DevicesRepo(w.db);
  devices.upsert(record('dev_old', { self: true }));
  devices.upsert(record('dev_new'));
  w.org.add(agent('ag_ava', 'Ava', { deviceId: 'dev_new' }));
  const off = startMoves(w.services);
  assert.deepEqual(partsOf(w, groupId).map((split) => [split.status, split.error]), [['stopped', MOVED_TEXT]]);
  off();
});
