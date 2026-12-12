// B-041 foundation / Quests round 20.11.2026: the calendar.* RPC surface (the person's line is tasks.addLine) – tiers ('todo' for the person's own day, 'tasks' to hand
// work to the team, 'settings' to read connected calendars, 'settings' on a secure transport – the owner's phone,
// 16.11.2026 – for everything that holds a credential),
// no person variants, 'unavailable' while a service is missing, empty reads on an empty profile,
// the person's own rows through calendar.list/add/move/remove from a To-do phone (track A1), parameter checks, and
// the event side (rows on 'tasks' for devices holding 'todo', source changes for the owner and a secure 'settings' device).
// Owns: checks of handlers/calendar.ts, compose/calendar.ts and their scope rules only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { allowedScope } from '../../../src/runtime/rpc/table.ts';
import { mayReceive, maySubscribe } from '../../../src/runtime/rpc/scopes.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { topicOf } from '../../../src/shared/api/events.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

/** A phone of the owner (Einfach-Runde 2: every paired device is the same; `secure` is the transport). */
const device = (secure = true): ClientScope => ({ kind: 'device', deviceId: 'dev_day', secure });
const DAY_TODO = ['calendar.list', 'calendar.add', 'calendar.move', 'calendar.remove'];
const OWNER_ONLY = ['calendar.person']; // 16.11.2026: the connected calendars are 'settings' + secure (rpc/phone-settings-reach.test.ts)
const VALID: Record<string, unknown> = {
  'calendar.list': { from: 1_000, to: 2_000 }, 'calendar.add': { text: 'Steuern', startAt: 1_000, endAt: 2_000, kind: 'auto' },
  'calendar.move': { id: 'cev_1', startAt: 1_000, endAt: 2_000, rev: 0 }, 'calendar.remove': { id: 'cev_1' }, 'calendar.sources': undefined,
  'calendar.addIcs': { url: 'https://calendar.example.com/basic.ics' }, 'calendar.updateSource': { id: 'cal_1', visible: false },
  'calendar.removeSource': { id: 'cal_1' }, 'calendar.sync': {}, 'calendar.google': undefined, 'calendar.connectGoogle': {},
  'calendar.microsoft': undefined, 'calendar.connectMicrosoft': {}, 'calendar.addCaldav': { address: 'me@icloud.com', password: 'abcd-efgh-ijkl-mnop' },
  'calendar.person': { id: 'per_anna00000000', from: 1_000, to: 2_000 },
};



test('wired, an empty profile answers empty reads in the profile zone (no sources)', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  createCalendar(f.services);
  const phone = new TestClient(f.server, device());
  assert.deepEqual(await phone.call('calendar.list', VALID['calendar.list']), { events: [], tasks: [], agentRuns: [], tz: 'UTC', staleSources: [] });
  const owner = new TestClient(f.server, OWNER);
  assert.deepEqual(await owner.call('calendar.sources'), []);
  assert.deepEqual(await owner.call('calendar.sync', {}), []);
  assert.equal((await owner.call<{ configured: boolean; connected: boolean }>('calendar.google')).connected, false);
});

test("track A1: a To-do phone plans its day through calendar.* – a slot to-do, a move, a removal – and hears every change on 'tasks'", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  createCalendar(f.services);
  const phone = new TestClient(f.server, device());
  await phone.call('events.subscribe', { topics: ['tasks'] });
  const start = f.clock.now() + 60 * 60_000;
  const added = await phone.call<{ event: CalendarEvent; task?: { id: string; title: string; at?: number } }>('calendar.add', { text: 'Steuern 30 min', startAt: start, clientId: 'slot-1' });
  assert.deepEqual([added.event.kind, added.event.setBy, added.event.endAt - added.event.startAt, added.task?.title, added.task?.at], ['todo', 'person', 30 * 60_000, 'Steuern 30 min', start]); // the text is the title as written
  const list = await phone.call<{ events: CalendarEvent[] }>('calendar.list', { from: start - 1, to: start + 2 * 60 * 60_000 });
  assert.deepEqual(list.events.map((row) => row.id), [added.event.id]);
  const moved = await phone.call<CalendarEvent>('calendar.move', { id: added.event.id, startAt: start + 30 * 60_000, endAt: start + 60 * 60_000, rev: added.event.rev });
  assert.deepEqual([moved.rev, moved.startAt], [added.event.rev + 1, start + 30 * 60_000], 'the to-do got the new time');
  assert.equal((await phone.request('calendar.move', { id: added.event.id, startAt: start, endAt: start + 60_000, rev: added.event.rev })).error?.code, 'conflict', 'a stale rev');
  await phone.call('calendar.remove', { id: added.event.id });
  assert.equal((await phone.request('calendar.remove', { id: added.event.id })).error?.code, 'not_found');
  assert.ok(f.services.tasks.get(added.task!.id), 'removing the row keeps its to-do');
  assert.ok(phone.events('calendar.upserted').length >= 2, 'the new row and its move');
  assert.deepEqual(phone.events('calendar.removed').map((frame) => frame.data), [{ id: added.event.id, ownerId: 'human', taskId: added.task!.id }]);
});

test('parameters are checked: windows, times, days, minutes, addresses, unknown keys', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  createCalendar(f.services);
  const owner = new TestClient(f.server, OWNER);
  const DAY = 24 * 60 * 60_000;
  for (const [method, params] of [
    ['calendar.list', { from: 2_000, to: 1_000 }], ['calendar.list', { from: 0, to: 63 * DAY }], ['calendar.list', { from: 0, to: 1, extra: true }],
    ['calendar.add', { text: '', startAt: 1 }], ['calendar.add', { text: 'x', startAt: 5, endAt: 5 }], ['calendar.add', { text: 'x', startAt: 1, kind: 'meeting' }],
    ['calendar.move', { id: 'cev_1', startAt: 10, endAt: 20 }], ['calendar.move', { id: 'cev_1', startAt: 10, endAt: 10 + 15 * DAY, rev: 1 }],
    ['calendar.addIcs', { url: 'ftp://example.com/a.ics' }], ['calendar.addIcs', { url: 'https://me:secret@example.com/a.ics' }],
    ['calendar.addIcs', { url: 'https://example.com/a.ics', room: '***' }],
    ['calendar.updateSource', { id: 'cal_1', color: 'red; background: url(x)' }], ['calendar.connectGoogle', { clientId: 'not a client id' }],
    ['calendar.connectMicrosoft', { clientId: 'not-a-guid' }], ['calendar.connectMicrosoft', { secret: 'x' }],
    ['calendar.addCaldav', { address: 'ab', password: 'x' }], ['calendar.addCaldav', { address: 'a'.repeat(255), password: 'x' }],
    ['calendar.addCaldav', { address: 'me@icloud.com', password: '' }], ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x'.repeat(501) }],
    ['calendar.addCaldav', { address: 'me@icloud.com' }], ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', server: 'http://cloud.example.com' }],
    ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', server: 'https://me:pw@cloud.example.com' }], ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', server: 'cloud' }],
    ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', user: 'u'.repeat(255) }], ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', label: 'l'.repeat(81) }],
    ['calendar.addCaldav', { address: 'me@icloud.com', password: 'x', extra: 1 }],
  ] as const) {
    assert.equal((await owner.request(method, params)).error?.code, 'bad_request', `${method} ${JSON.stringify(params)}`);
  }
});

test('B-078 D20: calendar.addIcs takes a room by name or id; the calendar then belongs to that room, its name the label', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => f.cleanup());
  const got: unknown[] = [];
  (f.services as { calendarSources?: unknown }).calendarSources = { addIcs: async (input: unknown) => { got.push(input); return { id: 'cal_1' }; } };
  const owner = new TestClient(f.server, OWNER);
  await owner.call('calendar.addIcs', { url: 'https://example.com/a.ics', room: 'Meeting room 2' });
  await owner.call('calendar.addIcs', { url: 'https://example.com/b.ics', label: 'Board', room: 'room:board' });
  await owner.call('calendar.addIcs', { url: 'https://example.com/d.ics', room: 'room:board' });
  await owner.call('calendar.addIcs', { url: 'https://example.com/c.ics' });
  assert.deepEqual(got, [
    { url: 'https://example.com/a.ics', label: 'Meeting room 2', room: 'room:meeting-room-2' },
    { url: 'https://example.com/b.ics', label: 'Board', room: 'room:board' },
    { url: 'https://example.com/d.ics', label: undefined, room: 'room:board' },
    { url: 'https://example.com/c.ics', label: undefined },
  ]);
});

test('Microsoft and CalDAV: the checked values reach the service; a secure settings device may, a To-do phone and an insecure one may not; no password in an answer or error', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => f.cleanup());
  const got: unknown[] = [];
  const ID = '0b8f6c1e-3d2a-4f5b-9c7d-1a2b3c4d5e6f';
  (f.services as { calendarSources?: unknown }).calendarSources = {
    microsoft: () => ({ configured: true, connected: false }),
    connectMicrosoft: async (clientId?: string) => { got.push(['connectMicrosoft', clientId]); return { authUrl: 'https://login.example.com/x' }; },
    addCaldav: async (input: unknown, by: string) => { got.push(['addCaldav', input, by]); return { id: 'cal_1' }; },
  };
  const owner = new TestClient(f.server, OWNER);
  assert.deepEqual(await owner.call('calendar.microsoft'), { configured: true, connected: false });
  await owner.call('calendar.connectMicrosoft', {});
  await owner.call('calendar.connectMicrosoft', { clientId: ` ${ID} ` });
  await owner.call('calendar.addCaldav', { address: ' me@icloud.com ', password: ' p w ', server: '', label: 'Home' });
  await owner.call('calendar.addCaldav', { address: 'mee', password: 'x', server: ' https://cloud.example.com/dav ', user: 'nc-me' });
  assert.deepEqual(got, [
    ['connectMicrosoft', undefined], ['connectMicrosoft', ID],
    ['addCaldav', { address: 'me@icloud.com', password: ' p w ', label: 'Home' }, 'human'],
    ['addCaldav', { address: 'mee', password: 'x', server: 'https://cloud.example.com/dav', user: 'nc-me' }, 'human'],
  ]);
  const bad = await owner.request('calendar.addCaldav', { address: 'me@icloud.com', password: 'hunter2-secret', server: 'http://x.example.com' });
  assert.ok(!JSON.stringify(bad).includes('hunter2-secret'), 'an error never repeats the password');
  const secure = new TestClient(f.server, device());
  const insecure = new TestClient(f.server, { ...device(), secure: false } as ClientScope);
  for (const [method, params] of [['calendar.microsoft', undefined], ['calendar.connectMicrosoft', {}], ['calendar.addCaldav', VALID['calendar.addCaldav']]] as const) {
    assert.equal((await secure.request(method, params)).error, undefined, `${method}: the owner's secure phone`);
    assert.equal((await insecure.request(method, params)).error?.code, 'forbidden', `${method}: not on an insecure transport`);
  }
});

test("events: calendar rows travel on 'tasks' to every phone; source changes only over a secure transport", () => {
  const row: CalendarEvent = { id: 'task_1', ownerId: 'human', kind: 'todo', taskId: 'task_1', startAt: 1, endAt: 2, sourceId: 'local', setBy: 'agent', state: 'planned', createdBy: 'ag_mara', rev: 0, createdAt: 1, updatedAt: 1 };
  const events = [['calendar.upserted', row], ['calendar.removed', { id: 'cev_1', ownerId: 'human', taskId: 'task_1' }]] as const;
  for (const [event, data] of events) {
    assert.equal(topicOf(event, data), 'tasks', event);
    assert.ok(maySubscribe(device(), 'tasks') && mayReceive(device(), 'tasks', event, data), event);
    assert.ok(mayReceive(device(false), 'tasks', event, data), `${event}: over plain LAN http too`);
    assert.ok(mayReceive(OWNER, 'tasks', event, data), event);
  }
  assert.ok(mayReceive(device(false), 'tasks', 'task.upserted'), 'task events are unchanged');
  assert.equal(topicOf('calendar.sources', { ownerId: 'human' }), 'system');
  assert.ok(mayReceive(OWNER, 'system', 'calendar.sources', { ownerId: 'human' }));
  // 16.11.2026: Settings › Calendar on the owner's phone – a secure 'settings' device hears source changes, nothing else does
  assert.ok(mayReceive(device(), 'system', 'calendar.sources', { ownerId: 'human' }));
  assert.ok(!mayReceive({ ...device(), secure: false } as ClientScope, 'system', 'calendar.sources', { ownerId: 'human' }));
});

test("calendar.write, .delete, .reply: the person's own secure door with checked values; refused to an agent and an insecure phone", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => f.cleanup());
  const got: unknown[] = [];
  (f.services as { calendarSources?: unknown }).calendarSources = { human: {
    put: async (owner: string, meeting: unknown, choice: unknown) => { got.push(['put', owner, meeting, choice]); return { id: 'cev_1' }; },
    remove: async (id: string, reason: unknown, choice: unknown) => { got.push(['remove', id, reason, choice]); },
    reply: async (id: string, answer: string, comment: unknown, choice: unknown) => { got.push(['reply', id, answer, comment, choice]); return { id }; },
  } };
  const owner = new TestClient(f.server, OWNER);
  await owner.call('calendar.write', { title: 'Lunch', startAt: 1_000, endAt: 2_000, notes: '', sourceId: 'cal_1', calendarId: 'primary', clientId: 'draft-1' });
  await owner.call('calendar.write', { id: 'cev_1', title: 'Lunch', startAt: 1_000, endAt: 2_000, scope: 'all', rev: 3 });
  await owner.call('calendar.delete', { id: 'cev_1', scope: 'this', rev: 3 });
  await owner.call('calendar.reply', { id: 'cev_1', answer: 'declined' });
  assert.deepEqual(got, [
    ['put', 'human', { title: 'Lunch', startAt: 1_000, endAt: 2_000, notes: '' }, { sourceId: 'cal_1', calendarId: 'primary', clientId: 'draft-1' }],
    ['put', 'human', { title: 'Lunch', startAt: 1_000, endAt: 2_000 }, { scope: 'all', rev: 3, rowId: 'cev_1' }],
    ['remove', 'cev_1', undefined, { scope: 'this', rev: 3 }],
    ['reply', 'cev_1', 'declined', undefined, {}],
  ]);
  const agent = new TestClient(f.server, { kind: 'agent', agentId: 'ag_mara', runId: 'run_1' });
  const insecure = new TestClient(f.server, device(false));
  for (const [method, params] of [['calendar.write', { title: 'x', startAt: 1, endAt: 2 }], ['calendar.delete', { id: 'cev_1' }], ['calendar.reply', { id: 'cev_1', answer: 'accepted' }]] as const) {
    assert.equal((await agent.request(method, params)).error?.code, 'forbidden', `${method}: never an agent`);
    assert.equal((await insecure.request(method, params)).error?.code, 'forbidden', `${method}: not on an insecure transport`);
  }
  assert.equal(got.length, 4, 'nothing refused reached the door');
});
