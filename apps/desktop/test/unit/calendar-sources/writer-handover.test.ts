// Task 24.4.85, Vera's review of the calendar writer: a writer is never replaced without its own ack, one Google account is
// one Google `sub` (never an address), and changing the writer leaves one event per row in Google. PCs are separate worlds
// that share one fake Google (writer-world.ts). Each test fails with the guard it is named after taken out.
// Owns: writer-record, handover, explicit Google writes, account identity and preservation of old remote events.
// Never: the sync wire, the UI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ackSeen } from '../../../src/runtime/calendar/writer.ts';
import { summarize, type WriterUnit } from '../../../src/runtime/calendar/writer-record.ts';
import { ALL_SCOPES } from './google-fake.ts';
import { setup, timed } from './google-world.ts';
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

test('explicit writes follow the handover; sync preserves old remote events and makes no automatic changes', async () => {
  const pcs = await pcsOf(2);
  const [a, b] = pcs.all;
  const [sa, sb] = [await pcs.connect(0), await pcs.connect(1)];
  const sourceA = () => a.sources.repo.get(sa)!;
  const sourceB = () => b.sources.repo.get(sb)!;
  const old = timed('legacy-event', DAY, '09:00', '10:00', { extendedProperties: { private: { eventId: 'old-row', pcId: 'dev_a' } } });
  pcs.google.calendars.set('legacy-calendar', new Map([[old.id, old]]));
  pcs.google.titles.set('legacy-calendar', 'Autark');
  a.sources.chooseWriter(sa);
  exchange(a, b);
  const input = { title: 'Planning', startAt: vienna(DAY, '10:00'), endAt: vienna(DAY, '11:00') };
  await assert.rejects(b.sources.googleClient.put(sourceB(), input), /Desk/);
  const made = await a.sources.googleClient.put(sourceA(), input);
  assert.ok(pcs.google.primary.has(made.externalId));
  b.sources.chooseWriter(sb);
  await assert.rejects(b.sources.googleClient.put(sourceB(), input), /Waiting|Desk/);
  exchange(a, b);
  assert.equal(b.sources.writerStatus(sb).canWrite, true);
  await assert.rejects(a.sources.googleClient.put(sourceA(), input), /Laptop/);
  const next = await b.sources.googleClient.put(sourceB(), { ...input, title: 'Review' });
  assert.ok(pcs.google.primary.has(next.externalId));
  place(a, 'Local task', '14:00');
  place(b, 'Another local task', '15:00');
  const before = changes(pcs.google).length;
  a.clock.advance(60_000); b.clock.advance(60_000);
  await a.sources.sync(sa); await b.sources.sync(sb); await settle();
  assert.equal(changes(pcs.google).length, before, 'sync never writes local rows');
  assert.deepEqual(pcs.google.calendars.get('legacy-calendar')!.get(old.id), old);
  assert.ok(pcs.google.primary.has(made.externalId), 'the former writer’s explicit event remains');
});

test('a reconnect clears the Google account id: nothing is written until the new connection says which account it is', async () => {
  const { google, w, connect } = await setup();
  const first = (await connect()).source;
  assert.equal(w.sources.writerStatus(first.id).canWrite, true, 'the only PC writes to an account it knows');
  await w.sources.googleClient.put(w.sources.repo.get(first.id)!, { title: 'Planning', startAt: vienna(DAY, '10:00'), endAt: vienna(DAY, '11:00') });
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
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined, 'and reading stays on: an agent\'s read still syncs it');
  assert.equal(w.sources.list(HUMAN_ID).find((one) => one.id === again.id)!.lastSyncAt, w.clock.now());
  const deniedAt = google.calls.length;
  assert.throws(() => w.sources.pcWriter.assertWrite(w.sources.repo.get(again.id)!), /does not know which Google account/i);
  await assert.rejects(w.sources.googleClient.put(w.sources.repo.get(again.id)!, { title: 'Review', startAt: vienna(DAY, '11:00'), endAt: vienna(DAY, '12:00') }), /sign-in expired/i);
  assert.equal(google.calls.length, deniedAt, 'unknown identity and reconnect both deny before transport');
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
