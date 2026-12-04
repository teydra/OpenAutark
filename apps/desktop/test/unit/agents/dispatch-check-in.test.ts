// The dispatcher hands every end of a main-lane turn to the check-in's table once, after its wakes are settled
// (src/runtime/agents/dispatch-runs.ts finish → runtime/idle/turn-end.ts turnEnded, round 04.12.2026 DESIGN-2 §3): a crash on
// a chat with nothing to restart it arms one check-in with its error, a chat-free crash's wake goes back instead (`back`); a
// turn released after the person's Stop ends the check-in, one released after a shutdown leaves it, and the hung turn's late
// end changes nothing; a check-in that falls due while a turn runs never starts beside it.
// Owns: these assertions only. Never: real engines or timers beyond a released turn's grace.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { CHECK_IN_KEY, armCheckIn, checkInOf, isCheckInWake, readState } from '../../../src/runtime/idle/check-in.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';

const MIN = 60_000;

/** The dispatcher harness with its own executor (the standard dispatcher is replaced, never started); counts the check-in's writes. */
function rig(execute: (request: TurnRequest) => Promise<TurnOutcome>, releaseMs?: number) {
  const h = setup();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor: { execute }, ...(releaseMs ? { releaseMs } : {}) });
  h.services.dispatcher = dispatcher;
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const writes = { armed: 0, ended: 0 };
  const { wake, cancelKey } = h.services.wakes;
  h.services.wakes.wake = (request) => { if (request.origin?.source === ORIGINS.checkIn.source) writes.armed++; wake.call(h.services.wakes, request); };
  h.services.wakes.cancelKey = (agentId, key) => { if (key === CHECK_IN_KEY) writes.ended++; return cancelKey!.call(h.services.wakes, agentId, key); };
  const checkIn = () => checkInOf(h.services.wakes, 'ag_tom');
  /** A waiting check-in from an earlier turn, due in 30 minutes; the counts start after it. */
  const waiting = () => {
    armCheckIn(h.services.wakes, 'ag_tom', { dueAt: h.clock.now() + 30 * MIN, note: 'My last turn ended without <idle/>.' });
    writes.armed = 0;
    writes.ended = 0;
    return checkIn()!;
  };
  return { ...h, dispatcher, chat, writes, checkIn, waiting };
}

const grace = async () => { await new Promise((resolve) => setTimeout(resolve, 60)); await flush(); };

test('a crash on a chat reaches the table once: one check-in in 30 minutes with its error', async () => {
  const h = rig(async () => { throw new Error('disk I/O error\n    at Db.run'); });
  h.dispatcher.start();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Build it.' });
  await flush();
  assert.equal(h.writes.armed, 1, 'once');
  assert.equal(h.checkIn()?.at, h.clock.now() + 30 * MIN);
  assert.match(h.checkIn()!.note, /^My last turn failed \(disk I\/O error\) and nothing restarted it\./);
  assert.equal(h.services.wakes.list('ag_tom').filter((wake) => !isCheckInWake(wake)).length, 0, 'the crashed turn is not re-run by the queue');
});

test('a chat-free crash\'s wake goes back for its retry: `back`, so no check-in', async () => {
  const h = rig(async () => { throw new Error('boom'); });
  h.dispatcher.start();
  h.services.wakes.wake({ agentId: 'ag_tom', reason: 'review', origin: ORIGINS.system }); // neither chat nor task
  await flush();
  assert.equal(h.writes.armed, 0);
  assert.equal(h.writes.ended, 0, 'nothing ended either: the retry brings it back');
  assert.equal(h.checkIn(), undefined);
  const [back] = h.services.wakes.list('ag_tom');
  assert.ok(back && back.claimedAt === undefined && back.dueAt > h.clock.now(), 'its wake is due again later');
});

test('a turn released after the person\'s Stop ends the check-in once; its late end changes nothing', async () => {
  let late: ((outcome: TurnOutcome) => void) | undefined;
  let runId = '';
  const h = rig((request) => { runId = request.runId; return new Promise((resolve) => { late = resolve; }); }, 20); // ignores its abort
  h.dispatcher.start();
  h.waiting();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Build it.' });
  await flush();
  void h.dispatcher.interrupt('ag_tom');
  await grace();
  assert.equal(h.dispatcher.activity().length, 0, 'released');
  assert.equal(h.checkIn(), undefined, 'the Stop ended it');
  assert.equal(readState(h.services, 'ag_tom'), undefined);
  assert.deepEqual(h.writes, { armed: 0, ended: 1 });
  late!({ runId, status: 'done', idle: false });
  await flush();
  assert.deepEqual(h.writes, { armed: 0, ended: 1 }, 'the hung turn\'s late end is no second end');
  assert.equal(h.checkIn(), undefined);
});

test('a turn released after a shutdown leaves the waiting check-in: its wakes went back', async () => {
  const h = rig(() => new Promise(() => {}), 20); // ignores its abort
  h.dispatcher.start();
  const before = h.waiting();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Build it.' });
  await flush();
  void h.dispatcher.stop();
  await grace();
  assert.equal(h.dispatcher.activity().length, 0, 'released');
  assert.deepEqual(h.checkIn(), before);
  assert.deepEqual(h.writes, { armed: 0, ended: 0 });
  assert.equal(h.services.wakes.list('ag_tom').filter((wake) => !isCheckInWake(wake)).length, 1, 'the line\'s wake waits for the next start');
});

test('a check-in that falls due while a turn runs does not start beside it; the turn\'s end moves or ends it', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.dispatcher.start();
  const checkIn = () => checkInOf(h.services.wakes, 'ag_tom');
  for (const idle of [false, true]) {
    const calls = h.executor.calls.length;
    h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Run the long build.' });
    await flush();
    assert.equal(h.executor.calls.length, calls + 1, 'the turn runs');
    armCheckIn(h.services.wakes, 'ag_tom', { dueAt: h.clock.now(), note: 'My last turn ended without <idle/>.' });
    h.clock.advance(40 * MIN); // a command that takes a while
    assert.equal(h.dispatcher.pump('ag_tom'), false, 'the due check-in waits');
    await flush();
    assert.equal(h.executor.calls.length, calls + 1, 'no second turn while one runs');
    h.executor.last().finish({ idle });
    await flush();
    assert.equal(h.executor.calls.length, calls + 1, 'nothing due after the end');
    assert.equal(checkIn()?.at, idle ? undefined : h.clock.now() + 30 * MIN, idle ? 'idle: the check-in ended' : 'it counts from the turn\'s end');
  }
});
