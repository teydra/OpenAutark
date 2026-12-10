// Task 24.4.85: one PC writes to a person's Google account. Two PCs of one person, each its own world, share one fake Google;
// the writer record travels between them the way the sync kind carries it (take + ack). Checks: two proposals made before
// the PCs saw each other leave both read-only until one is chosen again; one confirmed proposal makes exactly one PC the
// writer; an offline writer is not replaced; a lost create answer is reconciled, not repeated; a removal's tombstone beats a
// stale copy and "removed everywhere" needs Google's revocation on every PC.
// Owns: checks of runtime/calendar/writer.ts + writer-record.ts through GoogleMirror / GoogleApi. Never: the sync wire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ackSeen } from '../../../src/runtime/calendar/writer.ts';
import { mirrorId } from '../../../src/runtime/calendar/sources/google-events.ts';
import { tick, type Peer } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { setup, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const DAY = '2026-10-24';
type Pc = Awaited<ReturnType<typeof setup>>['w'];
interface Two { google: FakeGoogle; a: Pc; b: Pc; aSees: Peer; bSees: Peer; connectA: () => Promise<string>; connectB: () => Promise<string> }

/** Two PCs of the person ("Desk" = a, "Laptop" = b), both on, each connected to the same Google account. */
async function twoPcs(): Promise<Two> {
  const google = new FakeGoogle();
  const aSees: Peer = { key: 'key_b', name: 'Laptop', online: true }; // what PC a knows of b
  const bSees: Peer = { key: 'key_a', name: 'Desk', online: true };
  const a = await setup({ google, pc: { pcId: 'dev_a', pcKey: 'key_a', pcName: 'Desk', peers: [aSees] } });
  const b = await setup({ google, pc: { pcId: 'dev_b', pcKey: 'key_b', pcName: 'Laptop', peers: [bSees] } });
  return { google, a: a.w, b: b.w, aSees, bSees, connectA: async () => (await a.connect()).source.id, connectB: async () => (await b.connect()).source.id };
}

/** The record travels both ways until nothing new arrives; each PC acks the one proposal it then sees. */
function exchange(x: Pc, y: Pc): void {
  for (let round = 0; round < 3; round++) {
    for (const [from, to] of [[x, y], [y, x]] as const) {
      const sent = from.sources.pcWriter.record;
      for (const key of sent.keys()) to.sources.pcWriter.record.take(key, sent.get(key) as never);
      ackSeen(to.s);
    }
  }
}

/** A to-do with a time: its row is what the mirror writes. */
function place(w: Pc, title: string, hhmm: string) {
  const task = w.todo(title);
  w.tasks.update(task.id, { at: vienna(DAY, hhmm), minutes: 30 }, 'human');
  return w.calendar.repo.get(task.id)!;
}

const changes = (google: FakeGoogle) => google.apiCalls().filter((call) => /^(PUT|POST|PATCH|DELETE) /.test(call));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

test('two PCs choose a writer at the same time: both read only, nothing is made in Google, until one is chosen again', async () => {
  const { google, a, b, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  assert.equal(a.sources.writerStatus(sourceA).state, 'none', 'two PCs and no choice yet: nobody writes');
  a.sources.chooseWriter(sourceA); // each proposes itself before it has seen the other's proposal
  b.sources.chooseWriter(sourceB);
  exchange(a, b);
  for (const [w, id] of [[a, sourceA], [b, sourceB]] as const) {
    const status = w.sources.writerStatus(id);
    assert.deepEqual([status.state, status.canWrite], ['conflict', false]);
    assert.match(status.reason!, /choose the writer again/i);
    assert.match(w.sources.whyNot(id)!, /choose the writer again/i, 'the AI is told the same sentence');
  }
  place(a, 'Steuern', '10:00');
  place(b, 'Wäsche', '11:00');
  await settle();
  for (const [w, id] of [[a, sourceA], [b, sourceB]] as const) { w.clock.advance(60_000); assert.equal((await w.sources.sync(id))[0].status, 'ok', 'reading still works'); }
  assert.deepEqual(changes(google), [], 'no mirror calendar and no event was made by either PC');
  assert.equal(google.calendars.size, 0);
  b.sources.chooseWriter(sourceB, 'Desk'); // the explicit re-choice settles it
  exchange(a, b);
  assert.deepEqual([a.sources.writerStatus(sourceA).state, b.sources.writerStatus(sourceB).state, a.sources.writerStatus(sourceA).canWrite, b.sources.writerStatus(sourceB).canWrite], ['confirmed', 'confirmed', true, false]);
});

test('one proposal that every PC acked: only the writer makes the mirror calendar, and only once', async () => {
  const { google, a, b, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  a.sources.chooseWriter(sourceA);
  assert.equal(a.sources.writerStatus(sourceA).state, 'unconfirmed', 'the other PC has not acked yet');
  assert.match(a.sources.whyNot(sourceA)!, /confirm/i);
  exchange(a, b);
  assert.deepEqual([a.sources.writerStatus(sourceA).state, b.sources.writerStatus(sourceB).state], ['confirmed', 'confirmed']);
  for (const [w, id] of [[b, sourceB], [a, sourceA], [b, sourceB], [a, sourceA]] as const) { w.clock.advance(60_000); await w.sources.sync(id); }
  assert.equal(google.calendars.size, 1, 'one Workforce calendar for the account');
  assert.equal(google.apiCalls().filter((call) => call === 'POST /calendars').length, 1);
  const blockA = place(a, 'Steuern', '10:00');
  place(b, 'Wäsche', '11:00');
  await until(() => google.mirrors().length === 1);
  await settle();
  assert.deepEqual(google.mirrors().map((event) => event.id), [mirrorId('dev_a', blockA.id)], 'only the writer wrote an event');
  assert.match(b.sources.whyNot(sourceB)!, /run on Desk/);
});

test('the writer is off: the other PC reads and says why it cannot write; when it is back the same PC resumes, no second calendar', async () => {
  const { google, a, b, aSees, bSees, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  a.sources.chooseWriter(sourceA);
  exchange(a, b);
  a.clock.advance(60_000);
  await a.sources.sync(sourceA);
  assert.equal(google.calendars.size, 1);
  const writesBefore = changes(google).length;
  bSees.online = false; // Desk, the writer, is off
  aSees.online = false;
  google.put({ id: 'dentist', summary: 'Dentist', start: { dateTime: new Date(vienna(DAY, '09:00')).toISOString() }, end: { dateTime: new Date(vienna(DAY, '10:00')).toISOString() } });
  b.clock.advance(60_000);
  assert.equal((await b.sources.sync(sourceB))[0].status, 'ok');
  assert.equal(b.eventRows(sourceB).length, 1, 'it reads what is in Google');
  assert.match(b.sources.whyNot(sourceB)!, /Desk, which is off right now/);
  const row = { title: 'Offsite', startAt: vienna(DAY, '14:00'), endAt: vienna(DAY, '15:00') };
  await assert.rejects(b.sources.googleClient.put(b.sources.list(HUMAN_ID).find((one) => one.kind === 'google') as never, row), /Desk/);
  assert.throws(() => b.sources.chooseWriter(sourceB), /all your PCs are on/, 'no PC names itself writer while the other is off');
  assert.equal(b.sources.writerStatus(sourceB).state, 'confirmed');
  assert.equal(changes(google).length, writesBefore, 'nothing was changed in Google meanwhile');
  bSees.online = true;
  aSees.online = true;
  const block = place(a, 'Steuern', '10:00');
  await until(() => google.mirrors().length === 1);
  a.clock.advance(60_000);
  await a.sources.sync(sourceA);
  assert.equal(google.calendars.size, 1, 'no second mirror calendar');
  assert.equal(google.mirrors()[0].id, mirrorId('dev_a', block.id));
  assert.match(b.sources.whyNot(sourceB)!, /run on Desk\. Reading still works/);
});

test('a lost answer to the calendar create: the next sync finds the calendar in Google and makes none; the claim holds while the list lags, also for a new source row', async () => {
  const { google, w, connect } = await setup();
  google.loseCreateAnswer = true;
  google.hideFromList = true; // Google's list does not show the new calendar yet
  const first = await connect();
  assert.equal(google.calendars.size, 1, 'the insert reached Google');
  assert.equal(w.sourceRows()[0].write_calendar_id, null, 'but the answer was lost');
  w.clock.advance(60_000);
  await w.sources.sync(first.source.id);
  assert.equal(google.apiCalls().filter((call) => call === 'POST /calendars').length, 1, 'the claim stops a second insert while the list is silent');
  await w.sources.remove(first.source.id, 'human'); // the same account comes back as a new source row
  w.clock.advance(60_000);
  await connect();
  assert.equal(google.apiCalls().filter((call) => call === 'POST /calendars').length, 1, 'the journal belongs to the account, not to a row');
  google.hideFromList = false;
  w.clock.advance(60_000);
  const [again] = await w.sources.sync(w.sources.list(HUMAN_ID).find((one) => one.kind === 'google')!.id);
  assert.equal(again.status, 'ok');
  assert.equal(google.calendars.size, 1, 'no duplicate');
  assert.equal(w.sourceRows()[0].write_calendar_id, [...google.calendars.keys()][0], 'the calendar Google lists is taken');
});

test('a removal: its tombstone stands against a stale copy; "removed everywhere" needs Google to confirm the revocation on every PC', async () => {
  const { google, a, b, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  a.sources.chooseWriter(sourceA);
  exchange(a, b);
  const keyB = [...b.sources.pcWriter.record.keys()].find((key) => key.endsWith('key_b'))!;
  const stale = structuredClone(a.sources.pcWriter.record.get(keyB)!);
  assert.ok(stale.ack, 'b had acked before it removed the connection');
  await b.sources.remove(sourceB, 'human');
  exchange(a, b);
  const recordA = a.sources.pcWriter.record;
  assert.equal(recordA.take(keyB, stale as never), false, 'the stale copy does not bring b back');
  assert.ok(recordA.get(keyB)!.removed?.revoked, 'a keeps the tombstone');
  const account = (w: Pc) => w.sources.pcWriter;
  assert.equal(account(a).removedEverywhere(HUMAN_ID, 'robin@example.com'), false, 'Desk is still connected');
  google.revokeFails = true;
  await a.sources.remove(sourceA, 'human');
  exchange(a, b);
  assert.equal(account(a).removedEverywhere(HUMAN_ID, 'robin@example.com'), false, 'both are gone but Google did not confirm the revocation on Desk');
});

test('a removal that Google confirmed on every PC is removed everywhere', async () => {
  const { a, b, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  await b.sources.remove(sourceB, 'human');
  await a.sources.remove(sourceA, 'human');
  exchange(a, b);
  assert.equal(a.sources.pcWriter.removedEverywhere(HUMAN_ID, 'robin@example.com'), true);
  assert.equal(b.sources.pcWriter.removedEverywhere(HUMAN_ID, 'robin@example.com'), true);
});
