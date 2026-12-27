// Two synthetic CEOs; only the RPC view maps the later CEO's meeting rows to human.
// The calendar service, sync and reminders still use the invited person's id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CalendarServiceImpl } from '../../../src/runtime/calendar/service.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { CalendarEvent, CalendarList } from '../../../src/shared/model/calendar.ts';
import { fakeExtras, TestClient } from '../rpc/s1-helpers.ts';
import { AGENT, company, LENA, settled } from './ceo-net.ts';
import { link } from './sync-net.ts';

test('a later CEO sees their own meeting row once, with the same id on list, change and withdrawal', async (t) => {
  const { make } = company(t);
  const host = make('dev_host', 1);
  const lena = make('dev_lena', 2);
  link(host, lena);
  await settled();
  const { db, bus, clock, services, chats } = lena.h;
  Object.assign(services.host, { app: {} }); // no sibling companies
  services.settings = new SettingsStore({ db, bus, clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const calendar = new CalendarServiceImpl(services);
  services.calendar = calendar;
  calendar.start();
  const server = new RpcServer({ services: () => services, extras: fakeExtras });
  t.after(() => { server.close(); calendar.stop(); });
  const desktop = new TestClient(server, { kind: 'owner', person: true, desktop: true });
  await desktop.call('events.subscribe', { topics: ['tasks', 'chats'] });
  const first = host.h.services;
  first.settings = new SettingsStore({ db: host.h.db, bus: host.h.bus, clock: host.h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const firstCalendar = new CalendarServiceImpl(first);
  first.calendar = firstCalendar;
  firstCalendar.start();
  const firstServer = new RpcServer({ services: () => first, extras: fakeExtras });
  t.after(() => { firstServer.close(); firstCalendar.stop(); });
  const firstWindow = new TestClient(firstServer, { kind: 'owner', person: true, desktop: true });
  await firstWindow.call('events.subscribe', { topics: ['tasks', 'chats'] });
  const from = clock.now();
  const when = { start: from + 600_000, end: from + 900_000 };
  const range = { from, to: when.end };
  const list = async () => (await desktop.call<CalendarList>('calendar.list', range)).events;
  const live = (id: string) => desktop.events('calendar.upserted').map((frame) => frame.data as CalendarEvent).filter((row) => row.meetingId === id);
  const keys = (rows: CalendarEvent[]) => rows.map((row) => [row.id, row.ownerId]);

  const local = calendar.create({ title: 'Desk', ownerId: 'human', startAt: from, endAt: when.start }, 'human');
  const input = { createdBy: 'human', agentIds: [AGENT] };
  const room = chats.create({ ...input, settings: { room: true, everyone: true, when } });
  const settings = { meeting: 'restricted' as const, when };
  const mine = chats.create({ ...input, title: 'Lena only', settings });
  host.h.clock.advance(1000);
  const both = host.h.chats.create({ ...input, title: 'Both', people: [LENA], settings });
  const his = host.h.chats.create({ ...input, title: 'Host only', settings });
  await settled();

  const mineKey = `${mine.id}~${LENA}`;
  const bothKey = `${both.id}~${LENA}`;
  assert.deepEqual(keys(await list()).sort(), [[local.id, 'human'], [room.id, 'company'], [mineKey, 'human'], [bothKey, 'human']].sort());
  assert.deepEqual(keys(live(mine.id)), [[mineKey, 'human']]);
  assert.deepEqual(keys(live(both.id)), [[bothKey, 'human']]);
  assert.deepEqual(live(his.id), []);
  const firstRows = firstWindow.events('calendar.upserted').map((frame) => frame.data as CalendarEvent);
  assert.deepEqual(keys(firstRows.filter((row) => row.meetingId === both.id)), [[both.id, 'human']]);
  assert.equal(calendar.list(LENA, from, when.end).events.find((row) => row.id === bothKey)?.ownerId, LENA);

  host.h.clock.advance(1000);
  host.h.chats.update(both.id, { title: 'Changed' }, 'human');
  await settled();
  assert.deepEqual(live(both.id).map((row) => [row.id, row.title]), [[bothKey, 'Both'], [bothKey, 'Changed']]);
  host.h.clock.advance(1000);
  host.h.chats.setMembers(both.id, { remove: [LENA] }, 'human');
  await settled();
  assert.deepEqual(desktop.events('calendar.removed').map((frame) => frame.data), [{ id: bothKey, ownerId: 'human' }]);
  assert.ok(!(await list()).some((row) => row.meetingId === both.id));

  host.h.clock.advance(1000);
  host.h.chats.setMembers(both.id, { add: [LENA] }, 'human');
  await settled();
  assert.deepEqual(keys(live(both.id).slice(2)), [[bothKey, 'human']], 'invited again, without a reload');

  host.h.clock.advance(1000);
  host.h.chats.archive(his.id);
  host.h.chats.archive(both.id);
  calendar.remove(local.id, 'human');
  await settled();
  const removed = (client: TestClient) => client.events('calendar.removed').map((frame) => (frame.data as { id: string }).id).sort();
  assert.deepEqual(removed(firstWindow), [his.id, both.id].sort());
  assert.deepEqual(removed(desktop), [bothKey, bothKey, local.id].sort());

  // A room of her own that is not company-wide is no invitation list: its row stays the shared human one.
  host.h.clock.advance(1000);
  const own = chats.create({ ...input, title: 'Lena room', settings: { room: true, when } });
  await settled();
  assert.deepEqual(keys(live(own.id)), [[own.id, 'human']]);
  assert.deepEqual(keys((await list()).filter((row) => row.meetingId === own.id)), [[own.id, 'human']]);
  host.h.clock.advance(1000);
  chats.archive(own.id);
  await settled();
  assert.ok(removed(desktop).includes(own.id));
});
