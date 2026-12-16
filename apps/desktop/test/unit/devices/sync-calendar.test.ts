// The calendar between linked PCs (14.12.2026): the company's appointments go to every linked PC, an employee's too, and
// back; the person's own only to their own PCs; a colleague's and a connected calendar's rows stay where they are.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const AT = Date.UTC(2026, 11, 14, 9);

function put(pc: Pc, id: string, ownerId: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  const event = {
    id, ownerId, kind: 'event', title: id, startAt: AT, endAt: AT + 3_600_000, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 0, createdAt: AT, updatedAt: AT, ...extra,
  } as CalendarEvent;
  new CalendarRepo(pc.h.db).insert(event);
  pc.h.bus.emit('calendar.upserted', event);
  return event;
}

const rows = (pc: Pc) => pc.h.db.all<{ id: string }>('SELECT id FROM calendar_events ORDER BY id').map((row) => String(row.id));

test('company appointments reach every linked PC and come back from an employee\'s; own ones stay with the person, others stay local', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const e = makePc(net, 'dev_e');
  link(a, b);
  link(a, e, LENA);
  put(a, 'ev_company', 'company');
  put(a, 'ev_mine', 'human');
  put(a, 'ev_colleague', LENA);
  put(a, 'ev_google', 'human', { sourceId: 'src_google', externalId: 'g1' });
  await settle();
  assert.deepEqual(rows(b), ['ev_company', 'ev_mine'], 'my other PC: the company\'s and my own');
  assert.deepEqual(rows(e), ['ev_company'], 'the employee\'s PC: the company\'s only');

  put(e, 'ev_hers', 'human');
  put(e, 'ev_team', 'company');
  await settle();
  assert.deepEqual(rows(a), ['ev_colleague', 'ev_company', 'ev_google', 'ev_mine', 'ev_team'], 'what she put in the company calendar is here, her own is not');

  new CalendarRepo(e.h.db).delete('ev_company');
  e.h.bus.emit('calendar.removed', { id: 'ev_company', ownerId: 'company' });
  await settle();
  assert.equal(new CalendarRepo(a.h.db).get('ev_company'), undefined, 'removed there, removed here');
  assert.equal(new CalendarRepo(b.h.db).get('ev_company'), undefined, 'and on my other PC');
});
