// B-041 track G (Quests round 20.11.2026): the Tasks page's own rows mirrored into the person's "Workforce" Google
// calendar – a to-do with a time (its row read from the task: given a time, moved, done ✓, removed), an "Only me" to-do by its title like any other, an event made in the app with its title; the app's event id
// and extendedProperties.private {eventId, taskId, autark} (the id belongs to the row, not to a PC); only the confirmed writer PC writes (calendar-writer.test.ts), and only with the
// app-calendar scope; a sync repairs writes that failed and deletes mirrors of rows that went. The company calendar's
// entries (19.12.2026) go there too, made here or arrived from another PC; an event's mirror is deleted only when the
// change list says its row was removed, and nobody else's rows are ever written.
// Owns: checks of runtime/calendar/sources/google-mirror.ts (with google-events.ts mirrorBody / mirrorId).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { GoogleMirror } from '../../../src/runtime/calendar/sources/google-mirror.ts';
import { SourcesRepo } from '../../../src/runtime/calendar/sources/repo.ts';
import { mirrorId } from '../../../src/runtime/calendar/sources/google-events.ts';
import { tick } from './fixture.ts';
import { BOTH_SCOPES } from './google-fake.ts';
import { setup, timed, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const iso = (date: string, hhmm: string) => new Date(vienna(date, hhmm)).toISOString();
const DAY = '2026-10-24';

type World = Awaited<ReturnType<typeof setup>>['w'];
/** A to-do's time (its own at/minutes); its calendar row is read from it. */
function place(w: World, taskId: string, startAt: number, endAt: number) {
  w.tasks.update(taskId, { at: startAt, minutes: Math.round((endAt - startAt) / 60_000) }, 'human');
  return w.calendar.repo.get(taskId)!;
}

test('a to-do with a time goes to the Workforce calendar and follows its moves, its check-off and its removal', async () => {
  const { google, w, connect } = await setup();
  await connect();
  assert.equal(google.calendars.size, 1, 'the Workforce calendar is made at the first sync');
  assert.ok(google.apiCalls().includes('POST /calendars'));
  const task = w.todo('Küche aufräumen');
  const block = place(w, task.id, vienna(DAY, '10:00'), vienna(DAY, '10:30'));
  await until(() => google.mirrors().length === 1);
  const [first] = google.mirrors();
  assert.equal(first.id, mirrorId(block.id));
  assert.equal(first.summary, 'Küche aufräumen');
  assert.deepEqual(first.extendedProperties!.private, { eventId: block.id, taskId: task.id, autark: '1' });
  assert.deepEqual([first.start!.dateTime, first.end!.dateTime, first.start!.timeZone], [iso(DAY, '10:00'), iso(DAY, '10:30'), 'Europe/Vienna']);
  const moved = w.calendar.move(block.id, vienna(DAY, '11:00'), vienna(DAY, '11:30'), block.rev, 'human');
  await until(() => google.mirrors()[0].start!.dateTime === iso(DAY, '11:00'));
  w.clock.set(vienna(DAY, '12:00'));
  w.tasks.finish(task.id, { status: 'done' as const, summary: 'Done' }, 'human');
  await until(() => google.mirrors()[0].summary === '✓ Küche aufräumen');
  assert.equal(w.calendar.repo.get(moved.id)!.state, 'done');
  w.tasks.remove(task.id, 'human');
  await until(() => google.mirrors().length === 0);
});

test('an "Only me" to-do shows by its title (it hides nothing); an event made in the app keeps its title and has no task', async () => {
  const { google, w, connect } = await setup();
  await connect();
  const secret = w.todo('Termin beim Psychologen', { private: true });
  place(w, secret.id, vienna(DAY, '14:00'), vienna(DAY, '15:00'));
  const { event } = await w.calendar.add({ text: 'Lunch with Tom', startAt: vienna(DAY, '12:00'), endAt: vienna(DAY, '13:00'), kind: 'event' }, 'human');
  await until(() => google.mirrors().length === 2);
  const byRow = new Map(google.mirrors().map((mirror) => [mirror.extendedProperties!.private!.eventId, mirror]));
  assert.equal([...byRow.values()].find((mirror) => mirror.extendedProperties!.private!.taskId === secret.id)!.summary, 'Termin beim Psychologen');
  const lunch = byRow.get(event.id)!;
  assert.equal(lunch.summary, event.title);
  assert.equal('taskId' in lunch.extendedProperties!.private!, false);
});

test('without the app-calendar scope nothing is written and the source is not writable', async () => {
  const { google, w, connect } = await setup();
  google.grantedScope = 'https://www.googleapis.com/auth/calendar.events.readonly';
  const { source } = await connect();
  assert.equal(source.writable, false);
  assert.equal(google.calendars.size, 0);
  google.grantedScope = BOTH_SCOPES;
});

test('a sync repairs failed writes, deletes the mirrors of to-do blocks that went (never an app event) and preserves the calendar id on 404', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  const calendarId = [...google.calendars.keys()][0];
  google.down = true;
  const block = place(w, w.todo('Wäsche waschen').id, vienna(DAY, '17:00'), vienna(DAY, '18:00'));
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(google.mirrors().length, 0, 'the write failed (offline)');
  google.down = false;
  google.calendars.get(calendarId)!.set('stray', {
    id: 'stray', status: 'confirmed', summary: 'Old block', start: { dateTime: iso(DAY, '08:00') }, end: { dateTime: iso(DAY, '09:00') },
    extendedProperties: { private: { eventId: 'tsk_gone', taskId: 'tsk_gone', pcId: 'dev_old' }  /* an older version's mirror of a to-do that is gone */ },
  });
  google.calendars.get(calendarId)!.set('other-pc-event', {
    id: 'other-pc-event', status: 'confirmed', summary: 'Lunch', start: { dateTime: iso(DAY, '12:00') }, end: { dateTime: iso(DAY, '13:00') },
    extendedProperties: { private: { eventId: 'cev_other', autark: '1' }  /* an event another PC made whose row has not arrived here: not this sync's to judge */ },
  });
  w.clock.advance(60_000);
  const [repaired] = await w.sources.sync(source.id);
  assert.equal(repaired.status, 'ok');
  assert.deepEqual(google.mirrors().map((mirror) => mirror.extendedProperties!.private!.eventId).sort(), [block.id, 'cev_other'].sort(), 'the gone to-do block is deleted, the other PC event stays');
  google.calendars.clear(); // the person deleted the Workforce calendar in Google
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  assert.equal(google.calendars.size, 0);
  assert.equal(w.sourceRows()[0].write_calendar_id, calendarId, 'a 404 does not discard the known id');
});


test('creation is shared in flight and ambiguous outcomes survive a new mirror instance', async () => {
  const { w, connect } = await setup();
  const { source } = await connect();
  const repo = new SourcesRepo(w.db);
  repo.patch(source.id, { writeCalendarId: null });
  const deps = { s: w.s, repo, writer: w.sources.pcWriter, google: {} as never, zone: () => 'Europe/Vienna', reconnect: () => {} };
  const row = repo.get(source.id)!;
  let calls = 0;
  let reject!: (error: Error) => void;
  const api = { calendarExists: async () => false /* the known calendar was deleted in Google */, createCalendar: () => { calls++; return new Promise<string>((_, fail) => { reject = fail; }); } } as never;
  const mirror = new GoogleMirror(deps);
  const first = (mirror as any).calendarOf(row, api) as Promise<string>;
  const second = (mirror as any).calendarOf(row, api) as Promise<string>;
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(calls, 1);
  reject(new Error('connection lost'));
  await Promise.all([assert.rejects(first, /answer was lost/), assert.rejects(second, /answer was lost/)]);
  const restarted = new GoogleMirror(deps);
  await assert.rejects((restarted as any).calendarOf(row, api), /answer was lost/);
  assert.equal(calls, 1);
});


test('confirmed create stores the id and clears its crash journal (kept per Google account, not per source row)', async () => {
  const { w, google, connect } = await setup();
  const { source } = await connect();
  const repo = new SourcesRepo(w.db);
  repo.patch(source.id, { writeCalendarId: null });
  const key = repo.mirrorKey(source)!;
  assert.match(key, /^[0-9a-f]{32}$/, 'the journal key is a hash of the owner and the account id');
  assert.equal(key.includes('robin'), false, 'no address in it');
  assert.equal(repo.beginMirrorCreate(key, w.s.clock.now()), true);
  assert.equal(repo.beginMirrorCreate(key, w.s.clock.now()), false, 'a claim blocks a second insert');
  const original = repo.get(source.id)!;
  repo.finishMirrorCreate(original, key, 'confirmed-id', w.s.clock.now());
  assert.equal(repo.madeCalendar(original, key), 'confirmed-id', 'the calendar is remembered for the account');
  assert.equal(repo.get(source.id)?.writeCalendarId, 'confirmed-id');
  assert.equal(repo.beginMirrorCreate(key, w.s.clock.now()), true);
  google.calendars.set('confirmed-id', new Map());
  assert.equal((await connect()).source.status, 'ok');
  assert.throws(() => repo.finishMirrorCreate(original, key, 'late-id', w.s.clock.now()), /connection changed/);
  assert.equal(repo.get(source.id)?.writeCalendarId, 'confirmed-id');
  assert.equal(repo.mirrorCreateAt(key), w.s.clock.now());
});

/** A row as another PC's sync leaves it here (devices/sync/tables.ts): stored, then told on the bus. */
function arrive(w: World, id: string, ownerId: string, hhmm: string) {
  const startAt = vienna(DAY, hhmm);
  const row = {
    id, ownerId, kind: 'event' as const, title: id, startAt, endAt: startAt + 3_600_000, sourceId: 'local', setBy: 'person' as const, state: 'planned' as const,
    createdBy: ownerId, rev: 0, createdAt: startAt, updatedAt: startAt,
  };
  w.calendar.repo.insert(row);
  w.s.bus.emit('calendar.upserted', row);
  return row;
}
const settled = async () => { for (let i = 0; i < 20; i++) await tick(); };
const rowIds = (google: Awaited<ReturnType<typeof setup>>['google']) => google.mirrors().map((mirror) => mirror.extendedProperties!.private!.eventId).sort();

test('a company entry goes to Google by itself, as free time, follows its move and its removal, and shows once in the app', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  const { event } = await w.calendar.add({ text: 'Trade fair', startAt: vienna(DAY, '12:00'), endAt: vienna(DAY, '13:00'), kind: 'event', company: true }, 'human');
  assert.equal(event.ownerId, 'company');
  await until(() => google.mirrors().length === 1);
  const [first] = google.mirrors();
  assert.deepEqual([first.id, first.summary, first.start!.dateTime, first.transparency], [mirrorId(event.id), event.title, iso(DAY, '12:00'), 'transparent']);
  w.calendar.move(event.id, vienna(DAY, '15:00'), vienna(DAY, '16:00'), event.rev, 'human');
  await until(() => google.mirrors()[0].start!.dateTime === iso(DAY, '15:00'));
  await settled();
  const writes = () => google.apiCalls().filter((call) => /^(PUT|POST|DELETE) .*\/events/.test(call)).length;
  const before = writes();
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  assert.equal(writes(), before, 'a sync finds it as it should be and writes nothing');
  assert.deepEqual(w.calendar.list('human', vienna(DAY, '00:00'), vienna(DAY, '23:59')).events.map((row) => row.id), [event.id], 'it does not come back from Google as a second row');
  assert.equal(google.primary.size, 0, 'never in the main calendar');
  w.calendar.remove(event.id, 'human');
  await until(() => google.mirrors().length === 0);
});

test('rows another PC made: a company entry and my own reach Google when they arrive, a colleague\'s never; what arrived offline comes at the next sync', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  arrive(w, 'cev_company', 'company', '10:00');
  arrive(w, 'cev_mine', 'human', '11:00');
  arrive(w, 'cev_anna', 'per_anna00000000', '12:00');
  await until(() => google.mirrors().length === 2);
  google.down = true;
  arrive(w, 'cev_late', 'company', '13:00');
  await settled();
  google.down = false;
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  assert.deepEqual(rowIds(google), ['cev_company', 'cev_late', 'cev_mine'], 'nobody\'s Google gets a row they cannot see in the app');
});

test('removed while nothing could be written: the next sync deletes the event when the change list says so, and leaves one it knows nothing about', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  const off = new Feed(w.db, () => w.clock.now()).watch();
  const gone = arrive(w, 'cev_gone', 'company', '10:00');
  const mine = arrive(w, 'cev_mine', 'human', '11:00');
  const later = arrive(w, 'cev_later', 'company', '12:00');
  await until(() => google.mirrors().length === 3);
  const events = [...google.calendars.values()][0];
  const unknown = { ...events.get(mirrorId(gone.id))!, id: mirrorId('cev_unknown'), extendedProperties: { private: { eventId: 'cev_unknown', autark: '1' } } };
  events.set(unknown.id, unknown); // its row has not arrived here yet
  google.down = true;
  w.calendar.remove(gone.id, 'human');
  w.calendar.remove(mine.id, 'human');
  const far = later.startAt + 90 * 86_400_000; // out of the window a sync looks at
  w.calendar.move(later.id, far, far + 3_600_000, later.rev, 'human');
  await settled();
  google.down = false;
  assert.equal(google.mirrors().length, 4, 'nothing reached Google');
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  assert.deepEqual(rowIds(google), ['cev_later', 'cev_unknown'], 'the removed ones went, the unknown one stays');
  assert.equal(Date.parse(events.get(mirrorId(later.id))!.start!.dateTime!), far, 'and the moved one shows its new day');
  off();
});

test('an event the person deletes in their main calendar goes from the app without any delete sent to Google', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('g1', DAY, '10:00', '11:00'));
  const { source } = await connect();
  assert.equal(w.eventRows(source.id).length, 1);
  google.cancel('g1');
  w.clock.advance(60_000);
  await w.sources.sync(source.id);
  await settled();
  assert.equal(w.eventRows(source.id).length, 0);
  assert.deepEqual(google.apiCalls().filter((call) => call.startsWith('DELETE')), []);
});
