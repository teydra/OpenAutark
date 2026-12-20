// Task 24.4.85: one PC writes to a person's Google account. Two PCs of one person, each its own world, share one fake Google;
// the writer record travels between them the way the sync kind carries it (take + ack). Checks: two proposals made before
// the PCs saw each other leave both read-only until one is chosen again; one confirmed proposal makes exactly one PC the
// writer; an offline writer is not replaced; a lost create answer is not repeated before CREATE_SETTLE_MS; the app calendar is
// made and found again without calendarList (20.12.2026: a scope Autark does not ask for); a refused insert shows its cause
// and leaves no claim; any 403 of calendars.get makes a calendar of its own, a rate limit none; a removal's tombstone beats a
// stale copy, and a PC that connects again takes part again (its tombstone ends, it acks).
// Owns: checks of runtime/calendar/writer.ts + writer-record.ts through GoogleMirror / GoogleApi. Never: the sync wire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { mirrorId } from '../../../src/runtime/calendar/sources/google-events.ts';
import { CREATE_SETTLE_MS } from '../../../src/runtime/calendar/sources/google-mirror.ts';
import type { Peer } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { setup, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';
import { changes, DAY, exchange, unitKeyOf, pcsOf, place, settle, type Pc } from './writer-world.ts';

interface Two { google: FakeGoogle; a: Pc; b: Pc; aSees: Peer; bSees: Peer; connectA: () => Promise<string>; connectB: () => Promise<string> }

/** Two PCs of the person ("Desk" = a, "Laptop" = b), both on, each connected to the same Google account. */
async function twoPcs(): Promise<Two> {
  const { google, all, sees, connect } = await pcsOf(2);
  return { google, a: all[0], b: all[1], aSees: sees[0][0], bSees: sees[1][0], connectA: () => connect(0), connectB: () => connect(1) };
}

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
  assert.deepEqual(google.mirrors().map((event) => event.id), [mirrorId(blockA.id)], 'only the writer wrote an event');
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
  assert.equal(google.mirrors()[0].id, mirrorId(block.id));
  assert.match(b.sources.whyNot(sourceB)!, /run on Desk\. Reading still works/);
});

test('a lost answer to the calendar create: the claim stops a second insert for CREATE_SETTLE_MS, also for a new source row; then a new calendar is made', async () => {
  const { google, w, connect } = await setup();
  const inserts = () => google.apiCalls().filter((call) => call === 'POST /calendars').length;
  google.loseCreateAnswer = true;
  const first = await connect();
  assert.equal(google.calendars.size, 1, 'the insert reached Google');
  assert.equal(w.sourceRows()[0].write_calendar_id, null, 'but the answer was lost');
  w.clock.advance(60_000);
  const [unsure] = await w.sources.sync(first.source.id);
  assert.equal(inserts(), 1, 'the claim stops a second insert');
  assert.match(unsure.error ?? '', /answer was lost/);
  await w.sources.remove(first.source.id, 'human'); // the same account comes back as a new source row
  w.clock.advance(60_000);
  await connect();
  assert.equal(inserts(), 1, 'the journal belongs to the account, not to a row');
  w.clock.advance(CREATE_SETTLE_MS);
  const [again] = await w.sources.sync(w.sources.list(HUMAN_ID).find((one) => one.kind === 'google')!.id);
  assert.equal(again.status, 'ok');
  assert.equal(inserts(), 2, 'Google lists no calendar to Autark: after the settle time a new one is made');
  assert.equal(w.sourceRows()[0].write_calendar_id, [...google.calendars.keys()][1]);
});

test('every scope Autark asks for is enough: the first sync makes the app calendar without calendarList; the same account added again writes into it', async () => {
  const { google, w, connect } = await setup();
  const first = await connect();
  assert.equal(first.source.status, 'ok');
  assert.equal(google.calendars.size, 1);
  assert.equal(google.apiCalls().some((call) => call.includes('calendarList')), false, 'calendar.app.created does not cover calendarList.list');
  const calendarId = [...google.calendars.keys()][0];
  await w.sources.remove(first.source.id, 'human');
  w.clock.advance(60_000);
  const second = await connect();
  assert.equal(second.source.status, 'ok');
  assert.equal(google.apiCalls().filter((call) => call === 'POST /calendars').length, 1, 'no second calendar');
  assert.ok(google.apiCalls().includes(`GET /calendars/${encodeURIComponent(calendarId)}`), 'the remembered calendar is checked with calendars.get');
  assert.equal(w.sourceRows()[0].write_calendar_id, calendarId);
  await w.sources.remove(second.source.id, 'human');
  google.calendars.delete(calendarId); // the person deleted the app calendar in Google meanwhile
  w.clock.advance(60_000);
  const third = await connect();
  assert.equal(third.source.status, 'ok');
  assert.equal(google.calendars.size, 1, 'a new one is made');
  assert.notEqual(w.sourceRows()[0].write_calendar_id, calendarId);
});

test('Google refuses the calendar insert: its real cause shows (every scope granted: a fault in Autark), no claim is left, and the next sync makes it', async () => {
  const { google, w, connect } = await setup();
  const inserts = () => google.apiCalls().filter((call) => call === 'POST /calendars').length;
  google.refuseCreate = { status: 403, reason: 'insufficientPermissions' };
  const first = await connect();
  assert.equal(google.calendars.size, 0, 'nothing was made');
  assert.equal(first.source.status, 'error');
  assert.match(first.source.error ?? '', /fault in Autark/, 'the scopes of the token exchange reach the sentence');
  assert.doesNotMatch(first.source.error ?? '', /answer was lost/);
  w.clock.advance(60_000);
  const [again] = await w.sources.sync(first.source.id);
  assert.equal(again.status, 'ok', 'no claim holds it back for CREATE_SETTLE_MS');
  assert.equal(inserts(), 2);
  assert.equal(google.calendars.size, 1);
});

test('calendars.get refuses a remembered calendar with any 403: Autark makes its own; a rate limit makes none and says so', async () => {
  const { google, w, connect } = await setup();
  const inserts = () => google.apiCalls().filter((call) => call === 'POST /calendars').length;
  const first = await connect();
  const made = [...google.calendars.keys()][0];
  await w.sources.remove(first.source.id, 'human');
  google.getAnswer.set(made, { status: 403, reason: 'requiredAccessLevel' }); // e.g. made by another OAuth client
  w.clock.advance(60_000);
  const second = await connect();
  assert.equal(second.source.status, 'ok', 'a refusal of the get is not a failed sync');
  assert.equal(inserts(), 2, 'a calendar of its own');
  const own = String(w.sourceRows()[0].write_calendar_id ?? '');
  assert.ok(own && own !== made);
  await w.sources.remove(second.source.id, 'human');
  google.getAnswer.set(own, { status: 403, reason: 'rateLimitExceeded' });
  w.clock.advance(60_000);
  const third = await connect();
  assert.equal(third.source.status, 'error');
  assert.match(third.source.error ?? '', /limiting requests/);
  assert.equal(inserts(), 2, 'a passing limit makes no new calendar');
});

test('a removal: its tombstone stands against a stale copy of the unit it ended', async () => {
  const { a, b, connectA, connectB } = await twoPcs();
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
  assert.throws(() => recordA.take(keyB, { ...stale, rev: 99, calendar: 42 } as never), /not a calendar writer unit/, 'a calendar id is text');
  assert.ok(recordA.get(keyB)!.removed, 'a keeps the tombstone');
  assert.equal(a.sources.writerStatus(sourceA).state, 'confirmed', 'a PC that dropped its connection no longer has to ack');
});

test('a PC that dropped its connection and connected again takes part again: its tombstone ends and it acks the proposal', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  a.sources.chooseWriter(sa);
  exchange(a, b);
  await b.sources.remove(sb, 'human');
  exchange(a, b);
  const gone = b.sources.pcWriter.record.get(unitKeyOf(b, 'key_b'))!;
  assert.ok(gone.removed && !gone.ack && !gone.proposal, 'a tombstone, no ack');
  assert.equal(a.sources.writerStatus(sa).canWrite, true, 'the writer needs no ack from a PC that dropped its connection');
  const back = await pcs.connect(1);
  const unit = b.sources.pcWriter.record.get(unitKeyOf(b, 'key_b'))!;
  assert.equal(unit.removed, undefined, 'the reconnect ends the tombstone');
  assert.ok(unit.rev > gone.rev && unit.ack, 'with a newer unit that acks the proposal');
  exchange(a, b);
  assert.equal(a.sources.pcWriter.record.get(unitKeyOf(a, 'key_b'))!.removed, undefined, 'the writer takes the newer unit');
  assert.deepEqual([a.sources.writerStatus(sa).state, b.sources.writerStatus(back).state], ['confirmed', 'confirmed']);
});
