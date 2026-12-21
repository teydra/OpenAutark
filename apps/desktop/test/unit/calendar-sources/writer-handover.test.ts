// Task 24.4.85, Vera's review of the calendar writer: a writer is never replaced without its own ack, one Google account is
// one Google `sub` (never an address), and changing the writer leaves one event per row in Google. PCs are separate worlds
// that share one fake Google (writer-world.ts). Each test fails with the guard it is named after taken out.
// Owns: checks of writer-record.ts (summarize, ack), writer.ts (choose, settle, enter), google-mirror.ts reconcile, the account id.
// Never: the sync wire, the UI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { mirrorId } from '../../../src/runtime/calendar/sources/google-events.ts';
import { ackSeen } from '../../../src/runtime/calendar/writer.ts';
import { summarize, type WriterUnit } from '../../../src/runtime/calendar/writer-record.ts';
import { ALL_SCOPES } from './google-fake.ts';
import { setup, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';
import { carry, changes, DAY, exchange, unitKeyOf, pcsOf, place, settle, type Pc } from './writer-world.ts';

const source = (id: string) => ({ id, ownerId: HUMAN_ID, kind: 'google' }) as never;
const unitOf = (device: string, rest: Partial<WriterUnit> = {}): WriterUnit => ({ owner: 'o', identity: 'i', device, rev: 1, ...rest });
const heldNonces = (w: Pc): Set<string> => new Set([...w.sources.pcWriter.record.keys()].flatMap((key) => w.sources.pcWriter.record.get(key)!.proposal?.nonce ?? []));

test('a writer that is not linked any more cannot be replaced until the person confirms it is cut off (handover)', async () => {
  const pcs = await pcsOf(3);
  const [a, b, c] = pcs.all;
  const [sa, sb, sc] = [await pcs.connect(0), await pcs.connect(1), await pcs.connect(2)];
  a.sources.chooseWriter(sa);
  exchange(a, b, c);
  assert.equal(a.sources.writerStatus(sa).canWrite, true);
  pcs.setOff(0, true); // Desk is off and then unlinked from the person's PCs
  pcs.unlink(0);
  exchange(b, c);
  assert.equal(b.sources.writerStatus(sb).state, 'gone', 'the chosen writer is not linked any more: nobody writes');
  assert.throws(() => b.sources.chooseWriter(sb), /not linked any more/, 'choosing again without the cut-off word is refused');
  assert.throws(() => b.sources.chooseWriter(sb, undefined, false), /cut it off/);
  b.sources.chooseWriter(sb, undefined, true); // the person says: Autark's access is removed in Google / that PC is wiped
  exchange(b, c);
  assert.deepEqual([b.sources.writerStatus(sb).state, b.sources.writerStatus(sb).canWrite, c.sources.writerStatus(sc).state], ['confirmed', true, 'confirmed']);
  // the old writer comes back with its stale record: it hands over by acking and cannot write any more
  pcs.setOff(0, false);
  assert.equal(a.sources.writerStatus(sa).canWrite, true, 'its own stale record still says it writes – only the others had cut it off');
  exchange(a, b, c);
  assert.equal(a.sources.writerStatus(sa).canWrite, false);
  assert.equal(b.sources.writerStatus(sb).canWrite, true, 'and the new writer stays confirmed with the old unit in the record');
  assert.equal(c.sources.writerStatus(sc).state, 'confirmed');
});

test('summarize: a writer named by a held proposal that is not linked any more is a handover unless the proposal released it; a linked old writer must ack', () => {
  const old = unitOf('key_a', { proposal: { writer: 'key_a', nonce: 'n1', at: 1 }, ack: 'n1' });
  const chosen = { writer: 'key_b', nonce: 'n2', at: 2 };
  const b = unitOf('key_b', { proposal: chosen, ack: 'n2', cleared: ['n1'] });
  const c = unitOf('key_c', { ack: 'n2' });
  assert.deepEqual(summarize([old, b, c], ['key_b', 'key_c']), { state: 'handover', writer: 'key_b', old: ['key_a'] });
  const released = unitOf('key_b', { proposal: { ...chosen, released: ['key_a'] }, ack: 'n2', cleared: ['n1'] });
  assert.equal(summarize([old, released, c], ['key_b', 'key_c']).state, 'confirmed');
  assert.deepEqual(summarize([old, b, c], ['key_a', 'key_b', 'key_c']), { state: 'unconfirmed', writer: 'key_b', nonce: 'n2', missing: ['key_a'] });
  assert.equal(summarize([{ ...old, removed: { at: 3 } }, b, c], ['key_b', 'key_c']).state, 'confirmed', 'a writer that dropped its Google connection needs no cut-off word');
});

test('the old writer acks a new nonce: its own proposal is gone, it cannot write, and the new writer waits for that ack (and for a change still in flight)', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  a.sources.chooseWriter(sa);
  exchange(a, b);
  assert.equal(a.sources.writerStatus(sa).canWrite, true);
  b.sources.chooseWriter(sb); // Laptop takes over; Desk has not seen it yet
  const waiting = b.sources.writerStatus(sb);
  assert.deepEqual([waiting.state, waiting.canWrite], ['unconfirmed', false], 'the new writer waits for the old one');
  assert.match(waiting.reason!, /Waiting for Desk/, 'and says which PC it waits for');
  const done = a.sources.pcWriter.enter(source(sa)); // Desk is in the middle of a Google change
  carry(b, a);
  assert.equal(ackSeen(a.s), 0, 'a PC does not hand over while its own change is on its way');
  a.sources.pcWriter.settle(source(sa)); // the other way to ack: the account read again
  assert.ok(a.sources.pcWriter.record.get(unitKeyOf(a, 'key_a'))!.proposal, 'settle does not ack while the change is on its way either');
  assert.throws(() => a.sources.chooseWriter(sa), /still on its way/, 'and choosing here would ack at once: refused');
  assert.ok(a.sources.pcWriter.record.get(unitKeyOf(a, 'key_a'))!.proposal, 'still its own proposal');
  done();
  assert.equal(a.sources.pcWriter.record.get(unitKeyOf(a, 'key_a'))!.proposal, undefined, 'acking the other nonce ends its own proposal');
  assert.equal(a.sources.writerStatus(sa).canWrite, false);
  assert.throws(() => a.sources.pcWriter.assertWrite(source(sa)), /Calendar changes run on Laptop/);
  exchange(a, b);
  assert.deepEqual([b.sources.writerStatus(sb).state, b.sources.writerStatus(sb).canWrite], ['confirmed', true]);
  b.sources.chooseWriter(sb); // chosen again: a cleared nonce that no unit holds any more is dropped, so the list cannot grow
  exchange(a, b);
  assert.deepEqual(b.sources.pcWriter.record.get(unitKeyOf(b, 'key_b'))!.cleared ?? [], [], 'nothing is left that no unit holds');
  for (const w of [a, b]) for (const key of w.sources.pcWriter.record.keys()) for (const nonce of w.sources.pcWriter.record.get(key)!.cleared ?? []) assert.ok(heldNonces(w).has(nonce));
});

test('changing the writer leaves one event per row in Google, whichever PC made it', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  a.sources.chooseWriter(sa);
  exchange(a, b);
  const rowA = place(a, 'Steuern', '10:00');
  await until(() => pcs.google.mirrors().length === 1);
  await settle();
  assert.deepEqual(pcs.google.mirrors().map((event) => event.id), [mirrorId(rowA.id)], 'the id carries the row, not the PC');
  // Laptop has the same to-do as its own row; what Desk wrote for it is the event Desk's id function gives that row
  const row = place(b, 'Steuern', '10:00');
  const [calendarId] = [...pcs.google.calendars.keys()];
  const events = pcs.google.calendars.get(calendarId)!;
  const [mirror] = pcs.google.mirrors();
  events.delete(mirror.id);
  const props = { ...mirror.extendedProperties!.private, eventId: row.id, taskId: row.taskId ?? '' };
  events.set(mirrorId(row.id), { ...mirror, id: mirrorId(row.id), extendedProperties: { private: props } });
  const legacy = { ...mirror, id: 'a'.repeat(40), extendedProperties: { private: { eventId: row.id, pcId: 'dev_a' } } }; // what an older version of the writer PC made
  events.set(legacy.id, legacy);
  assert.equal(pcs.google.mirrors().length, 2);
  b.sources.chooseWriter(sb);
  exchange(a, b);
  assert.equal(b.sources.writerStatus(sb).canWrite, true);
  b.clock.advance(60_000);
  await b.sources.sync(sb);
  await settle();
  assert.deepEqual(pcs.google.mirrors().map((event) => event.id), [mirrorId(row.id)], 'one event for the row: the other writer\'s copy is not doubled, the legacy copy is deleted');
  assert.equal(pcs.google.calendars.size, 1, 'and still one app calendar: the writer record carries its id to Laptop (Google lists none to Autark)');
  a.clock.advance(60_000);
  const before = changes(pcs.google).length;
  await a.sources.sync(sa);
  assert.equal(changes(pcs.google).length, before, 'the old writer changes nothing any more');
});

test('a reconnect clears the Google account id: nothing is written until the new connection says which account it is', async () => {
  const { google, w, connect } = await setup();
  const first = (await connect()).source;
  assert.equal(w.sources.writerStatus(first.id).canWrite, true, 'the only PC writes to an account it knows');
  place(w, 'Steuern', '10:00');
  await until(() => google.mirrors().length === 1);
  await settle();
  const before = changes(google).length;
  google.grantedScope = ALL_SCOPES.replace(' openid', ''); // this consent comes back without an account id
  w.clock.advance(60_000);
  const again = (await connect()).source;
  const unknown = w.sources.writerStatus(again.id);
  assert.deepEqual([unknown.state, unknown.canWrite], ['unknown', false], 'the old account id did not survive the reconnect');
  assert.match(w.sources.whyNot(again.id)!, /learn which Google account/);
  const line = w.sources.list(HUMAN_ID).find((one) => one.id === again.id)!;
  assert.deepEqual([line.status, /Connect Google again once/.test(line.error ?? '')], ['reconnect', true], 'the source\'s own status line says what to do, once');
  w.clock.advance(5 * 60_000);
  assert.deepEqual(await w.sources.freshen([HUMAN_ID]), {}, 'unverified consent cannot refresh a calendar');
  assert.equal(w.sources.list(HUMAN_ID).find((one) => one.id === again.id)!.lastSyncAt, undefined);
  place(w, 'Wäsche', '11:00');
  w.clock.advance(60_000);
  await w.sources.sync(again.id);
  await settle();
  assert.equal(changes(google).length, before, 'no write while the account is not known');
  google.grantedScope = ALL_SCOPES;
  google.sub = '220000000000000000001'; // another Google account
  w.clock.advance(60_000);
  const other = (await connect()).source;
  assert.equal(w.sources.list(HUMAN_ID).find((one) => one.id === other.id)!.status, 'ok', 'connecting again with the account known clears the line');
  assert.deepEqual([w.sources.writerStatus(other.id).state, w.sources.writerStatus(other.id).canWrite], ['confirmed', true]);
  assert.equal(w.sources.pcWriter.record.accounts().length, 2, 'each Google account has its own record, named by its id');
  assert.ok(w.sources.pcWriter.record.accounts().every(({ identity }) => !identity.includes('@') && !identity.includes(google.sub)), 'neither an address nor the id itself is stored');
});

test('an event made in the app on the old writer is not deleted when another PC becomes the writer before its row arrived there', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  a.sources.chooseWriter(sa);
  exchange(a, b);
  const { event } = await a.calendar.add({ text: 'Lunch with Tom', startAt: vienna(DAY, '12:00'), endAt: vienna(DAY, '13:00'), kind: 'event' }, 'human');
  place(a, 'Steuern', '10:00');
  await until(() => pcs.google.mirrors().length === 2);
  await settle();
  b.sources.chooseWriter(sb); // Laptop takes over; Desk's event has not arrived there yet
  exchange(a, b);
  assert.equal(b.sources.writerStatus(sb).canWrite, true);
  b.clock.advance(60_000);
  const before = changes(pcs.google).length;
  await b.sources.sync(sb);
  await settle();
  assert.ok(pcs.google.mirrors().some((one) => one.id === mirrorId(event.id)), 'the event of the former writer is still in Google');
  assert.equal(changes(pcs.google).slice(before).filter((call) => call.startsWith('DELETE') && call.includes(mirrorId(event.id))).length, 0, 'the new writer did not delete it: a missing row proves nothing for an event, only its removal in the change list does');
});

test('a company entry made on a PC that is not the writer: that PC sends nothing to Google, the writer writes it once when the row arrives', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  a.sources.chooseWriter(sa);
  exchange(a, b);
  const before = changes(pcs.google).length;
  const { event } = await b.calendar.add({ text: 'Trade fair', startAt: vienna(DAY, '12:00'), endAt: vienna(DAY, '13:00'), kind: 'event', company: true }, 'human');
  b.clock.advance(60_000);
  await b.sources.sync(sb);
  await settle();
  assert.equal(changes(pcs.google).length, before, 'Laptop only reads');
  a.calendar.repo.insert(event); // the sync brings the row to Desk and tells its bus
  a.s.bus.emit('calendar.upserted', event);
  await until(() => pcs.google.mirrors().length === 1);
  await settle();
  assert.deepEqual(pcs.google.mirrors().map((one) => one.id), [mirrorId(event.id)]);
});
