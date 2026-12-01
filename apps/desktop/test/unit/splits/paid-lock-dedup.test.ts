// A cost-locked split is held by the real scheduler; repeated availability events must not duplicate its resumed turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account } from '../models/harness.ts';
import { part, splitAndEnd, world } from './fixture.ts';

test('cost-locked split resumes exactly once despite duplicate availability events and pumps', () => {
  const w = world();
  splitAndEnd(w, [part('Do the held work')]);
  const id = w.lanes.started[0];
  w.lanes.end(id, 'failed', { retryable: true, wait: true, error: 'paid_fallback_off' });
  assert.equal(w.splits.get(id)!.split.status, 'queued');
  assert.equal(w.lanes.started.length, 1);
  const available = account('acc_plan', 'codex');
  w.bus.emit('account.upserted', available);
  w.bus.emit('account.upserted', available);
  w.splits.pump();
  w.splits.pump();
  assert.deepEqual(w.lanes.started, [id, id], 'only one resumed lane');
  assert.equal(w.splits.get(id)!.split.status, 'running');
  w.lanes.end(id, 'done', { answer: 'Done.' });
  w.bus.emit('account.upserted', available);
  w.splits.pump();
  assert.deepEqual(w.lanes.started, [id, id], 'completion cannot start it again');
});
