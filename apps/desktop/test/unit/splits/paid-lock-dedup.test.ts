// A cost-locked split part (main 0.3.27, accounts/paid-lock.ts) waits at the dispatcher's one gate like any held part
// (agents/dispatch-gate.ts: while only paid use could run the agent, no account counts); repeated availability – the gate
// firing twice, extra pumps – must not duplicate its resumed turn, and a finished part never starts again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { part, splitAndEnd, world } from './fixture.ts';

test('cost-locked split resumes exactly once despite duplicate availability events and pumps', () => {
  const w = world();
  splitAndEnd(w, [part('Do the held work')]);
  const id = w.lanes.started[0];
  w.lanes.usable = false; // the lock refused the turn: only paid use could run the agent now, so the gate holds it
  w.lanes.end(id, 'failed', { retryable: true, wait: true, error: 'paid_fallback_off' });
  assert.equal(w.splits.get(id)!.split.status, 'queued');
  assert.equal(w.lanes.started.length, 1);
  w.lanes.free(); // paid use switched on, or a reading with quota: the gate fires the lanes
  w.lanes.free();
  w.splits.pump();
  w.splits.pump();
  assert.deepEqual(w.lanes.started, [id, id], 'only one resumed lane');
  assert.equal(w.splits.get(id)!.split.status, 'running');
  w.lanes.end(id, 'done', { answer: 'Done.' });
  w.lanes.free();
  w.splits.pump();
  assert.deepEqual(w.lanes.started, [id, id], 'completion cannot start it again');
});
