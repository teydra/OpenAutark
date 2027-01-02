// B-054 wake origin (src/runtime/wakes/queue.ts): stored and read back, the older origin wins on a merge (like the
// chat and the task), it survives claim/release and reconcile, and chat-free, task-free wakes of two sources stay
// apart. Owns: these assertions only. Never: real timers (ManualClock).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';

const T0 = Date.UTC(2026, 9, 29, 9, 0, 0);
const MAIL = { source: 'app:ap_mail', label: 'New mail in office@example.com' };
const NEWS = { source: 'news', label: 'Task news' };
// A mail wake without a runtime-authored identity is read back as a legacy one: the app, no exact messages (mail-scope.ts).
const LEGACY_MAIL = { ...MAIL, mailProvenance: { appId: 'ap_mail', messageIds: [] as string[] } };

function setup() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(T0);
  return { db, clock, wakes: new WakeQueueImpl({ db, clock }) };
}

test('on a merge the older origin wins, like the chat; a mail wake never merges with other work', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'event', coalesceKey: 'k', note: 'one', origin: MAIL });
  wakes.wake({ agentId: 'ag_a', reason: 'event', coalesceKey: 'k', note: 'two', origin: NEWS });
  assert.equal(wakes.pending('ag_a'), 2, 'mail work stays in its own partition, apart from other work');
  assert.deepEqual(wakes.list('ag_a').find((w) => w.note === 'one')!.origin, LEGACY_MAIL);
  wakes.wake({ agentId: 'ag_a', reason: 'event', coalesceKey: 'k', note: 'three', origin: { source: 'app:ap_mail', label: 'New mail in office@example.com' } });
  assert.equal(wakes.pending('ag_a'), 2, 'the same mail partition merges');
  assert.equal(wakes.list('ag_a').find((w) => w.origin?.source === 'app:ap_mail')!.note, 'one\n\nthree');
  wakes.wake({ agentId: 'ag_b', reason: 'event', coalesceKey: 'k', note: 'x', origin: NEWS });
  wakes.wake({ agentId: 'ag_b', reason: 'event', coalesceKey: 'k', note: 'y', origin: { source: 'other', label: 'Other' } });
  assert.equal(wakes.pending('ag_b'), 1);
  assert.deepEqual(wakes.list('ag_b')[0].origin, NEWS, 'the older origin wins');
  wakes.wake({ agentId: 'ag_c', reason: 'task', taskId: 'tk_1', coalesceKey: 'k' });
  wakes.wake({ agentId: 'ag_c', reason: 'task', taskId: 'tk_1', coalesceKey: 'k', origin: NEWS });
  assert.deepEqual(wakes.list('ag_c')[0].origin, NEWS, 'a later origin fills an empty one');
});

test('the origin survives claim, release (merged with a newer wake) and reconcile', () => {
  const { wakes } = setup();
  wakes.wake({ agentId: 'ag_a', reason: 'event', note: 'first', origin: MAIL });
  const [claimed] = wakes.claim('ag_a');
  assert.deepEqual(claimed.origin, LEGACY_MAIL);
  wakes.wake({ agentId: 'ag_a', reason: 'event', note: 'second', origin: MAIL });
  wakes.release([claimed.id]);
  const [back] = wakes.list('ag_a');
  assert.equal(wakes.pending('ag_a'), 1);
  assert.deepEqual(back.origin, LEGACY_MAIL);
  assert.equal(back.note, 'first\n\nsecond');
  wakes.claim('ag_a');
  assert.equal(wakes.reconcile(), 1);
  assert.deepEqual(wakes.list('ag_a')[0].origin, LEGACY_MAIL);
});
