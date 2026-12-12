// Task 24.4.85: one PC writes to a person's Google account. Two PCs of one person, each its own world, share one fake Google;
// the writer record travels between them the way the sync kind carries it (take + ack). Checks: two proposals made before
// the PCs saw each other leave both read-only until one is chosen again; one confirmed proposal makes exactly one PC the
// writer; an offline writer is not replaced; a removal's tombstone beats a
// stale copy, and a PC that connects again takes part again (its tombstone ends, it acks).
// Owns: human Google writer selection and denial; sync never mirrors local tasks. Never: the sync wire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Peer } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { setup, timed } from './google-world.ts';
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
  const before = google.calls.length;
  const row = { title: 'Offsite', startAt: vienna(DAY, '14:00'), endAt: vienna(DAY, '15:00') };
  for (const w of [a, b]) await assert.rejects(w.sources.googleClient.put(w.sources.repo.get(w.sources.list(HUMAN_ID).find((one) => one.kind === 'google')!.id)!, row), /choose the writer again/i);
  assert.equal(google.calls.length, before, 'conflict denies both PCs before transport');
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

test('one acknowledged proposal: sync never creates a calendar; only the writer can explicitly write', async () => {
  const { google, a, b, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  a.sources.chooseWriter(sourceA);
  assert.equal(a.sources.writerStatus(sourceA).state, 'unconfirmed');
  assert.match(a.sources.whyNot(sourceA)!, /confirm/i);
  const row = { title: 'Offsite', startAt: vienna(DAY, '14:00'), endAt: vienna(DAY, '15:00') };
  const source = (w: Pc) => w.sources.repo.get(w.sources.list(HUMAN_ID).find((one) => one.kind === 'google')!.id)!;
  const before = google.calls.length;
  await assert.rejects(a.sources.googleClient.put(source(a), row), /confirm/i);
  assert.equal(google.calls.length, before, 'unconfirmed denial precedes transport');
  exchange(a, b);
  assert.deepEqual([a.sources.writerStatus(sourceA).state, b.sources.writerStatus(sourceB).state], ['confirmed', 'confirmed']);
  place(a, 'Steuern', '10:00');
  place(b, 'Wäsche', '11:00');
  await settle();
  for (const [w, id] of [[b, sourceB], [a, sourceA], [b, sourceB], [a, sourceA]] as const) { w.clock.advance(60_000); await w.sources.sync(id); }
  assert.deepEqual(changes(google), [], 'sync and local tasks make no Google writes');
  assert.equal(google.calendars.size, 0);
  const deniedAt = google.calls.length;
  await assert.rejects(b.sources.googleClient.put(source(b), row), /Desk/);
  assert.equal(google.calls.length, deniedAt, 'nonwriter denial precedes transport');
  await a.sources.googleClient.put(source(a), row);
  assert.equal(google.primary.size, 1);
  assert.deepEqual(changes(google), ['POST /calendars/primary/events']);
  assert.equal(google.calendars.size, 0);
});

test('writer offline: another PC reads but cannot write; the same writer resumes explicitly', async () => {
  const { google, a, b, aSees, bSees, connectA, connectB } = await twoPcs();
  const sourceA = await connectA();
  const sourceB = await connectB();
  a.sources.chooseWriter(sourceA);
  exchange(a, b);
  bSees.online = false;
  aSees.online = false;
  google.put({ id: 'dentist', summary: 'Dentist', start: { dateTime: new Date(vienna(DAY, '09:00')).toISOString() }, end: { dateTime: new Date(vienna(DAY, '10:00')).toISOString() } });
  b.clock.advance(60_000);
  assert.equal((await b.sources.sync(sourceB))[0].status, 'ok');
  assert.equal(b.eventRows(sourceB).length, 1);
  assert.match(b.sources.whyNot(sourceB)!, /Desk, which is off right now/);
  const row = { title: 'Offsite', startAt: vienna(DAY, '14:00'), endAt: vienna(DAY, '15:00') };
  const before = google.calls.length;
  await assert.rejects(b.sources.googleClient.put(b.sources.repo.get(sourceB)!, row), /Desk/);
  assert.equal(google.calls.length, before, 'denial precedes transport');
  assert.throws(() => b.sources.chooseWriter(sourceB), /all your PCs are on/);
  assert.equal(b.sources.writerStatus(sourceB).state, 'confirmed');
  assert.deepEqual(changes(google), []);
  bSees.online = true;
  aSees.online = true;
  place(a, 'Steuern', '10:00');
  await settle();
  a.clock.advance(60_000);
  await a.sources.sync(sourceA);
  assert.deepEqual(changes(google), [], 'resuming sync does not mirror the task');
  await a.sources.googleClient.put(a.sources.repo.get(sourceA)!, row);
  assert.deepEqual(changes(google), ['POST /calendars/primary/events']);
  assert.equal(google.calendars.size, 0);
  assert.match(b.sources.whyNot(sourceB)!, /run on Desk\. Reading still works/);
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

test('reconnect and repeated sync never create or change the retired calendar', async () => {
  const { google, w, connect } = await setup();
  const old = timed('legacy-event', DAY, '08:00', '09:00');
  google.calendars.set('legacy', new Map([[old.id, old]]));
  google.titles.set('legacy', 'Autark');
  const first = (await connect()).source;
  place(w, 'Local task', '10:00');
  w.clock.advance(60_000); await w.sources.sync(first.id);
  await w.sources.remove(first.id, 'human');
  w.clock.advance(60_000); const again = (await connect()).source;
  w.clock.advance(60_000); await w.sources.sync(again.id);
  await settle();
  assert.deepEqual(changes(google), []);
  assert.equal(google.calendars.size, 1);
  assert.deepEqual(google.calendars.get('legacy')!.get(old.id), old);
});
