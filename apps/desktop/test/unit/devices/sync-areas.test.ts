// Owns: private relay coverage on a four-PC fake mesh. Never: a real company.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('a company PC relays private work across a restart, without importing it or showing it to another member', async (t) => {
  const net = new Net();
  const host = makePc(net, 'dev_host');
  const data = mkdtempSync(join(tmpdir(), 'autark-areas-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  host.h.services.paths = { data } as typeof host.h.services.paths;
  const first = makePc(net, 'dev_first');
  const lena = 'per_lena000001';
  link(host, first, lena);
  await settle();
  const hostTask = host.h.tasks.create({ title: 'Owner only', assigneeKind: 'human', createdBy: 'human', private: true });
  const mine = first.h.tasks.create({ title: 'Private task', assigneeKind: 'human', createdBy: 'human', private: true });
  const calendar = new CalendarRepo(first.h.db);
  const event = { id: 'ev_own', ownerId: 'human', kind: 'event', title: 'Private event', startAt: 100, endAt: 200, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 0, createdAt: 1, updatedAt: 1 } as const;
  calendar.insert(event);
  first.h.bus.emit('calendar.upserted', event);
  await settle();
  net.part(host, first);
  host.restart();
  const other = makePc(net, 'dev_other');
  const next = makePc(net, 'dev_next');
  link(host, other, 'per_else000001');
  link(host, next, lena);
  await settle();
  assert.equal(next.h.tasks.get(mine.id)?.title, mine.title);
  assert.equal(new CalendarRepo(next.h.db).get(event.id)?.title, event.title);
  for (const pc of [first, next, other]) assert.equal(pc.h.tasks.get(hostTask.id), undefined);
  for (const pc of [host, other]) {
    assert.equal(pc.h.tasks.get(mine.id), undefined);
    assert.equal(new CalendarRepo(pc.h.db).get(event.id), undefined);
  }
  assert.doesNotMatch(JSON.stringify(net.calls.filter(call => call.to === other.id)), /Private task|Private event/);
  const areas = join(data, 'areas');
  const folders = readdirSync(areas);
  assert.equal(folders.length, 1);
  const files = () => readdirSync(join(areas, folders[0]));
  assert.equal(files().length, 2);
  new CalendarRepo(next.h.db).delete(event.id);
  next.h.bus.emit('calendar.removed', { id: event.id, ownerId: 'human' });
  await settle();
  assert.equal(files().length, 1);
  net.together(host, first);
  await first.sync.catchUp(host.id);
  assert.equal(calendar.get(event.id), undefined);
});
