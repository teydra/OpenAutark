// Einfach-Runde 2 point 25 – wakes with real kinds instead of prose, one rank:
//  - a quiet pickup is known by its origin (ORIGINS.quiet), never by its note's words: rewording QUIET_NOTE changes no
//    routing, and a review wake that merely carries those words is no pickup;
//  - one rank (wakes/rank.ts) orders the groups and decides which reason a merged row keeps – lower runs first, a tie
//    keeps the older row's; a reason this build does not know (an older or newer peer's) ranks like a retry;
//  - the quiet origin travels with a wake handed to another PC (the hand-over payload carries the origin) – no new reason,
//    no new column, so an older peer reads it as the review wake it always was.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupWakes, isStaleMessageGroup, notesOf } from '../../../src/runtime/agents/dispatch-groups.ts';
import { isQuietWake, QUIET_NOTE } from '../../../src/runtime/chat/quiet-pickup.ts';
import { rankOf, REASON_RANK, strongerReason } from '../../../src/runtime/wakes/rank.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import type { ChatService, Wake } from '../../../src/runtime/contracts.ts';
import type { WakeReason } from '../../../src/shared/model/runs.ts';
import { ManualClock } from '../fakes.ts';

const wake = (id: string, patch: Partial<Wake>): Wake => ({ id, agentId: 'ag_tom', reason: 'review', conversationId: 'ch_1', dueAt: 0, createdAt: 0, attempts: 1, ...patch });
/** A chat where the agent has read everything (nothing unseen). */
const seenAll = { members: () => [{ memberId: 'ag_tom', readSeq: 9 }], messages: () => [] } as unknown as Pick<ChatService, 'members' | 'messages'>;

test('a quiet pickup is known by its origin – a reworded note routes the same, the old words alone route nothing', () => {
  const reworded = wake('wk_1', { origin: ORIGINS.quiet, note: 'Some quiet lines came in while I worked.' });
  assert.equal(isQuietWake(reworded), true);
  const [pickup] = groupWakes([reworded]);
  assert.equal(isStaleMessageGroup(seenAll, 'ag_tom', pickup!), true, 'a pure pickup whose lines were read needs no turn');
  assert.deepEqual(notesOf(pickup!).map((note) => note.text), ['Some quiet lines came in while I worked.'], 'a pure review turn reads its note');

  const mixed = groupWakes([reworded, wake('wk_2', { reason: 'message', note: undefined })]);
  assert.deepEqual(notesOf(mixed[0]!), [], 'beside other work the pickup\'s note is dropped – by its kind, whatever its words');

  const words = wake('wk_3', { note: QUIET_NOTE }); // a review with the old sentence but no quiet origin
  assert.equal(isQuietWake(words), false);
  assert.equal(isStaleMessageGroup(seenAll, 'ag_tom', groupWakes([words])[0]!), false, 'the words alone make no pickup');
});

test('one rank: lower runs first; a merged row keeps the reason that runs first, a tie the older one; an unknown reason ranks like a retry', () => {
  assert.ok(REASON_RANK.message < REASON_RANK.child && REASON_RANK.child < REASON_RANK.task && REASON_RANK.task < REASON_RANK.schedule && REASON_RANK.schedule < REASON_RANK.retry);
  assert.equal(strongerReason('task', 'message'), 'message');
  assert.equal(strongerReason('child', 'task'), 'child', 'a piece\'s end beats a plain task wake under the same key');
  assert.equal(strongerReason('message', 'answer'), 'message', 'a tie keeps the older row\'s');
  assert.equal(rankOf('later-kind' as WakeReason), REASON_RANK.retry);

  const db = new Db(':memory:');
  migrate(db);
  const queue = new WakeQueueImpl({ db, clock: new ManualClock(1_000_000) });
  queue.wake({ agentId: 'ag_tom', reason: 'task', taskId: 'tk_1', coalesceKey: 'task:tk_1' });
  queue.wake({ agentId: 'ag_tom', reason: 'child', taskId: 'tk_1', coalesceKey: 'task:tk_1' });
  queue.wake({ agentId: 'ag_tom', reason: 'schedule', taskId: 'tk_1', coalesceKey: 'task:tk_1' });
  assert.deepEqual(queue.list('ag_tom').map((row) => row.reason), ['child']);
  db.close();
});

test('the quiet origin is stored with the wake and read back – it travels as the origin does', () => {
  const db = new Db(':memory:');
  migrate(db);
  const queue = new WakeQueueImpl({ db, clock: new ManualClock(1_000_000) });
  queue.wake({ agentId: 'ag_tom', reason: 'review', conversationId: 'ch_1', note: QUIET_NOTE, origin: ORIGINS.quiet, coalesceKey: 'quiet:ch_1' });
  const [stored] = queue.list('ag_tom');
  assert.deepEqual(stored!.origin, ORIGINS.quiet);
  assert.equal(isQuietWake(stored!), true);
  db.close();
});
