// R3 (CEO: "nach längerem Benutzen … Verbindung … nicht mehr"): the change list keeps removal lines only until every device
// took them and they are a month old (devices/sync/prune.ts); live lines and lines a device lacks stay, and a pruned removal
// does not come back with the next link-up.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_GONE_MS, pruneGone, pruneSometimes } from '../../../src/runtime/devices/sync/prune.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const AT = Date.UTC(2026, 11, 14, 9);
function put(pc: Pc, id: string): { id: string } {
  const event = { id, ownerId: 'company', kind: 'event', title: id, startAt: AT, endAt: AT + 3_600_000, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 0, createdAt: AT, updatedAt: AT } as CalendarEvent;
  new CalendarRepo(pc.h.db).insert(event);
  pc.h.bus.emit('calendar.upserted', event);
  return event;
}
function drop(pc: Pc, id: string): void {
  new CalendarRepo(pc.h.db).delete(id);
  pc.h.bus.emit('calendar.removed', { id, ownerId: 'company' });
}
const has = (pc: Pc, id: string) => new CalendarRepo(pc.h.db).get(id) !== undefined;

const goneLines = (db: Db) => db.all<{ id: string }>("SELECT id FROM feed WHERE kind = 'calendar_events' AND gone = 1").map((row) => row.id);

test('a removal every device took and that is a month old leaves the list; it does not come back', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const kept = put(a, 'ev_stays');
  const removed = put(a, 'ev_goes');
  for (let i = 0; i < 3; i++) await settle();
  drop(a, removed.id);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(pruneGone(a.h.db, a.h.services.numbers!, a.h.clock.now() + KEEP_GONE_MS + 60_000), 0, 'the newest line stays: the next change would take its number again');
  put(a, 'ev_later');
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(goneLines(a.h.db), [removed.id], 'the removal is a line on A');
  assert.equal(has(b, removed.id), false, 'B removed it too');

  const numbers = a.h.services.numbers!;
  assert.equal(pruneGone(a.h.db, numbers, a.h.clock.now()), 0, 'too young: it stays');
  assert.equal(pruneGone(a.h.db, numbers, a.h.clock.now() + KEEP_GONE_MS + 60_000), 1);
  assert.deepEqual(goneLines(a.h.db), []);
  assert.ok(a.h.db.get("SELECT id FROM feed WHERE kind = 'calendar_events' AND id = ?", [kept.id]), 'live lines stay');

  put(a, 'ev_after');
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(has(a, removed.id), false, 'not back on A');
  assert.equal(has(b, removed.id), false, 'not back on B');
  assert.ok(has(b, kept.id) && has(b, 'ev_after'), 'B still has the live ones');
});

test('a device that has not taken a removal, or whose position is unknown, holds it back', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const task = put(a, 'ev_goes');
  for (let i = 0; i < 3; i++) await settle();
  net.up = false;
  drop(a, task.id);
  put(a, 'ev_later');
  await settle();
  const late = a.h.clock.now() + KEEP_GONE_MS + 60_000;
  assert.equal(pruneGone(a.h.db, a.h.services.numbers!, late), 0, 'B has not taken it');
  assert.deepEqual(goneLines(a.h.db), [task.id]);

  const unknown = { self: () => a.h.services.numbers!.self(), devices: () => [...a.h.services.numbers!.devices(), { n: 99, name: 'never asked' } as never] };
  net.up = true;
  relink(net);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(pruneGone(a.h.db, unknown, late), 0, 'a device without a known position holds every removal back');
  const held = { self: unknown.self, devices: (options?: { withRemoved?: boolean }) => options?.withRemoved ? unknown.devices() : a.h.services.numbers!.devices() };
  assert.equal(pruneGone(a.h.db, held, late), 0, 'one that only waits here, out of the list for now, does too: it comes back with what it had');
  assert.equal(pruneSometimes(a.h.db, a.h.services.numbers, late + 2 * 60 * 60_000), 1, 'once B took it');
  a.h.db.run("INSERT INTO feed (kind, id, seq, l, at, by, gone) VALUES ('calendar_events', 'x', 999999, 1, 0, '', 1)");
  assert.equal(pruneSometimes(a.h.db, a.h.services.numbers, late + 2 * 60 * 60_000 + 60_000), 0, 'at most once an hour');
});
