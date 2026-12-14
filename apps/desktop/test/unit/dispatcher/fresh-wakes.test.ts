// 23.1.110 B (Ida, 11.12.2026): a wake that waits in the queue never carries a stale picture. A check-in, a task follow-up and a
// reminder are queued; before they are delivered the tasks change and one note is cancelled. What the turn reads is the rows as
// they stand at delivery – new titles and wait text, no note that ended – and a wake with nothing left is not sent.
// Owns: these assertions. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from './fakes.ts';
import { armCheckIn, checkInNote } from '../../../src/runtime/idle/check-in.ts';
import { followUpPass } from '../../../src/runtime/tasks/follow-up.ts';
import { scheduleOrigin } from '../../../src/runtime/schedules/fire.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const ME = 'ag_ida';

function rig() {
  const h = setup();
  h.org.add(agent(ME, 'Ida'));
  const mine = (title: string) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId: ME, createdBy: HUMAN_ID });
  /** What Ida's turns read, in order; each turn is ended so the next wake group runs. */
  const read = async (): Promise<string> => {
    h.dispatcher.start();
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      await flush();
      const call = h.executor.calls.find((item) => !item.done);
      if (!call) break;
      seen.push(call.request.notes.map((note) => note.text).join('\n'));
      call.finish({ idle: true });
    }
    return seen.join('\n---\n');
  };
  return { h, mine, read };
}

test('a queued check-in, follow-up and reminder read the rows at delivery: new titles, new wait text, no ended note', async () => {
  const { h, mine, read } = rig();
  const parked = mine('Old title of the parked task');
  const open = mine('Old title of the open task');
  const waiting = mine('Old title of the waiting task');
  h.services.wakes.cancel(ME); // the "gave me" wakes of the three tasks are not under test
  h.tasks.update(waiting.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'old wait text', until: h.clock.now() } }, ME);
  h.clock.advance(1_000);
  followUpPass(h.tasks as never, () => true, true); // queues "Follow up on …" for the waiting task
  const loops = [parked, open].map((task) => ({ kind: 'task' as const, id: task.id, title: task.title }));
  armCheckIn(h.services.wakes, ME, { dueAt: h.clock.now() - 10_000, note: checkInNote({ loops, asks: 0 }) }); // due first: a turn's end would re-arm it
  const cancelled = h.scheduler.create({ ownerId: ME, kind: 'reminder', title: 'cancelled', spec: { cron: '0 7 * * *', tz: 'UTC' }, payload: { note: 'Send the cancelled mail' } });
  const kept = h.scheduler.create({ ownerId: ME, kind: 'reminder', title: 'kept', spec: { cron: '0 8 * * *', tz: 'UTC' }, payload: { note: 'Look at the kept note' } });
  for (const schedule of [cancelled, kept]) h.services.wakes.wake({ agentId: ME, reason: 'schedule', note: schedule.payload.note, origin: scheduleOrigin(schedule), coalesceKey: `sch:${schedule.id}` });

  // meanwhile (their owners restored them, a note was cancelled) – before anything is delivered
  h.tasks.update(parked.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'a reply', until: h.clock.now() + 86_400_000 } }, ME);
  h.tasks.update(open.id, { title: 'New title of the open task' }, ME);
  h.tasks.update(waiting.id, { title: 'New title of the waiting task', waitingOn: { on: 'outside', why: 'new wait text', followedUp: true } }, ME); // the follow-up still stands (a new time would clear followedUp – see the test below)
  h.scheduler.remove(cancelled.id);

  const text = await read();
  assert.match(text, /New title of the open task/);
  assert.match(text, /New title of the waiting task/);
  assert.match(text, /new wait text/);
  assert.match(text, /Look at the kept note/);
  assert.doesNotMatch(text, /Old title of/);
  assert.doesNotMatch(text, /old wait text/);
  assert.doesNotMatch(text, /parked task/, 'a task that is parked now is no loop any more');
  assert.doesNotMatch(text, /cancelled mail/, 'a note that was cancelled does not fire');
});

test('a wake whose every item ended is not sent', async () => {
  const { h, mine, read } = rig();
  const task = mine('Send the invoices');
  armCheckIn(h.services.wakes, ME, { dueAt: h.clock.now(), note: checkInNote({ loops: [{ kind: 'task', id: task.id, title: task.title }], asks: 0 }) });
  const note = h.scheduler.create({ ownerId: ME, kind: 'reminder', title: 'gone', spec: { cron: '0 7 * * *', tz: 'UTC' }, payload: { note: 'Do the gone thing' } });
  h.services.wakes.wake({ agentId: ME, reason: 'schedule', note: 'Do the gone thing', origin: scheduleOrigin(note), coalesceKey: `sch:${note.id}` });
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'a reply', until: h.clock.now() + 86_400_000 } }, ME);
  h.scheduler.remove(note.id);
  h.services.wakes.cancel(ME, { taskId: task.id }); // what the update itself queued is not under test

  assert.equal(await read(), '', 'no turn: nothing of the check-in or the note is left');
  assert.equal(h.services.wakes.pending(ME), 0, 'and nothing waits any more');
});

test('a follow-up the agent parked again with a new time before delivery is not sent (the task still waits, but not for this follow-up)', async () => {
  const { h, mine, read } = rig();
  const task = mine('Wait for the invoice reply');
  h.services.wakes.cancel(ME);
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'a reply', until: h.clock.now() } }, ME);
  h.clock.advance(1_000);
  followUpPass(h.tasks as never, () => true, true); // queues "Follow up on …" and marks the wait followedUp
  h.tasks.update(task.id, { waitingOn: { on: 'outside', why: 'a reply', until: h.clock.now() + 86_400_000 } }, ME); // a new time clears followedUp
  assert.equal(h.services.wakes.pending(ME), 1, 'the follow-up waits in the queue');

  assert.equal(h.tasks.get(task.id)?.status, 'waiting');
  assert.equal(await read(), '', 'no turn: the follow-up was for the old time');
});

test('a check-in whose tasks all ended is not sent for its "(check-in 2 of 3)" tail alone', async () => {
  const { h, mine, read } = rig();
  const task = mine('Send the invoices');
  armCheckIn(h.services.wakes, ME, { dueAt: h.clock.now(), note: checkInNote({ loops: [{ kind: 'task', id: task.id, title: task.title }], asks: 1 }) });
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'a reply', until: h.clock.now() + 86_400_000 } }, ME);
  h.services.wakes.cancel(ME, { taskId: task.id });

  assert.equal(await read(), '');
});
