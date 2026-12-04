// armIfOpen (src/runtime/idle/turn-end.ts, round 04.12.2026 DESIGN-2 §3): an agent with open work and nothing queued gets its
// check-in on its first open task – the person's Resume due now, the runtime's start 30 minutes on (an app closed mid-turn);
// none while another wake waits or a turn of it runs, none for a stuck, paused or archived agent or one with nothing open; a
// check-in due sooner stays, one due later moves.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { armIfOpen } from '../../../src/runtime/idle/turn-end.ts';
import { checkInOf, isCheckInWake, writeState } from '../../../src/runtime/idle/check-in.ts';
import { PACE } from '../../../src/shared/flow/again.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const MIN = 60_000;

function world() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_tom', 'Tom'));
  /** Gives Tom a task; the giving's own wake has run. */
  const give = (title: string) => {
    const task = h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
    h.db.run('DELETE FROM wakes');
    return task;
  };
  const checkIn = () => checkInOf(h.services.wakes, 'ag_tom');
  return { ...h, give, checkIn };
}

test('the person\'s Resume: due now on the first open task; the start: due in 30 minutes; nothing open: none', () => {
  const h = world();
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'nothing open');
  const task = h.give('Send the invoices');
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), true);
  assert.equal(h.checkIn()?.at, h.clock.now());
  assert.equal(h.services.wakes.list('ag_tom').find(isCheckInWake)?.taskId, task.id);
  assert.match(h.checkIn()!.note, /^Still open with nothing set to bring me back: /);

  h.db.run('DELETE FROM wakes');
  assert.equal(PACE.quiet.first, 30 * MIN);
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now() + PACE.quiet.first), true);
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
});

test('a check-in due sooner stays; one due later moves to the earlier time', () => {
  const h = world();
  h.give('Send the invoices');
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now() + 30 * MIN), true);
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now() + 60 * MIN), false);
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), true, 'a Resume moves it to now');
  assert.equal(h.checkIn()?.at, h.clock.now());
  assert.equal(h.services.wakes.list('ag_tom').length, 1, 'still one row');
});

test('none while another wake is queued or a turn of the agent runs', () => {
  const h = world();
  h.give('Send the invoices');
  h.services.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: 'cv_1' });
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'a queued wake brings it back');
  const claimed = h.services.wakes.claim('ag_tom');
  assert.equal(claimed.length, 1);
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'its turn runs: its end decides');
  h.services.wakes.done(claimed.map((wake) => wake.id));
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), true);
});

test('none for a stuck, paused or archived agent', () => {
  const h = world();
  h.give('Send the invoices');
  writeState(h.services, 'ag_tom', { asks: 3, chain: 3, stuckAt: h.clock.now() - 10 * MIN });
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'its check-ins ended');
  writeState(h.services, 'ag_tom', undefined);
  h.org.require('ag_tom').status = 'paused';
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'paused');
  h.org.require('ag_tom').status = 'idle';
  h.org.require('ag_tom').archivedAt = h.clock.now();
  assert.equal(armIfOpen(h.services, 'ag_tom', h.clock.now()), false, 'archived');
  assert.equal(h.checkIn(), undefined);
});
