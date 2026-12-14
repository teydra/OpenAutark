// B-041 track G (Quests round 20.11.2026): the Tasks page's own rows mirrored into the person's "Workforce" Google
// calendar – a to-do with a time (its row read from the task: given a time, moved, done ✓, removed), an "Only me" to-do by its title like any other, an event made in the app with its title; the app's event id
// and extendedProperties.private {eventId, taskId, autark} (the id belongs to the row, not to a PC); only the confirmed writer PC writes (calendar-writer.test.ts), and only with the
// app-calendar scope; a sync repairs writes that failed, deletes mirrors of rows that went and makes a deleted
// Workforce calendar again.
// Owns: checks of runtime/calendar/sources/google-mirror.ts (with google-events.ts mirrorBody / mirrorId).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GoogleMirror } from '../../../src/runtime/calendar/sources/google-mirror.ts';
import { SourcesRepo } from '../../../src/runtime/calendar/sources/repo.ts';
import { mirrorId } from '../../../src/runtime/calendar/sources/google-events.ts';
import { tick } from './fixture.ts';
import { BOTH_SCOPES } from './google-fake.ts';
import { person, setup, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const iso = (date: string, hhmm: string) => new Date(vienna(date, hhmm)).toISOString();
const DAY = '2026-10-24';

type World = Awaited<ReturnType<typeof setup>>['w'];
/** A to-do's time (its own at/minutes); its calendar row is read from it. */
function place(w: World, taskId: string, startAt: number, endAt: number) {
  w.tasks.update(taskId, { at: startAt, minutes: Math.round((endAt - startAt) / 60_000) }, 'human');
  person(w).saved(); // as calendar.add / calendar.move do for the person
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
  person(w).saved();
  await until(() => google.mirrors()[0].start!.dateTime === iso(DAY, '11:00'));
  w.clock.set(vienna(DAY, '12:00'));
  w.tasks.finish(task.id, { status: 'done' as const, summary: 'Done' }, 'human');
  person(w).saved();
  await until(() => google.mirrors()[0].summary === '✓ Küche aufräumen');
  assert.equal(w.calendar.repo.get(moved.id)!.state, 'done');
  w.tasks.remove(task.id, 'human');
  person(w).saved();
  await until(() => google.mirrors().length === 0);
});

test('an "Only me" to-do shows by its title (it hides nothing); an event made in the app keeps its title and has no task', async () => {
  const { google, w, connect } = await setup();
  await connect();
  const secret = w.todo('Termin beim Psychologen', { private: true });
  place(w, secret.id, vienna(DAY, '14:00'), vienna(DAY, '15:00'));
  const { event } = await w.calendar.add({ text: 'Lunch with Tom', startAt: vienna(DAY, '12:00'), endAt: vienna(DAY, '13:00'), kind: 'event' }, 'human');
  person(w).saved();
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
    extendedProperties: { private: { eventId: 'cev_other', autark: '1' }  /* an event another PC made: not a row here, not this sync's to judge */ },
  });
  w.clock.advance(60_000);
  const [repaired] = await person(w).sync(source.id);
  assert.equal(repaired.status, 'ok');
  assert.deepEqual(google.mirrors().map((mirror) => mirror.extendedProperties!.private!.eventId).sort(), [block.id, 'cev_other'].sort(), 'the gone to-do block is deleted, the other PC event stays');
  google.calendars.clear(); // the person deleted the Workforce calendar in Google
  w.clock.advance(60_000);
  await person(w).sync(source.id);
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
  const api = { listCalendars: async () => [], createCalendar: () => { calls++; return new Promise<string>((_, fail) => { reject = fail; }); } } as never;
  const mirror = new GoogleMirror(deps);
  const first = (mirror as any).calendarOf(row, api) as Promise<string>;
  const second = (mirror as any).calendarOf(row, api) as Promise<string>;
  for (let i = 0; i < 10; i++) await tick(); // the account's calendars are listed first, then the one insert goes out
  assert.equal(calls, 1);
  reject(new Error('connection lost'));
  await Promise.all([assert.rejects(first, /may have succeeded/), assert.rejects(second, /may have succeeded/)]);
  const restarted = new GoogleMirror(deps);
  await assert.rejects((restarted as any).calendarOf(row, api), /may have succeeded/);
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
  repo.finishMirrorCreate(original, key, 'confirmed-id');
  assert.equal(repo.get(source.id)?.writeCalendarId, 'confirmed-id');
  assert.equal(repo.beginMirrorCreate(key, w.s.clock.now()), true);
  google.calendars.set('confirmed-id', new Map());
  assert.equal((await connect()).source.status, 'ok');
  assert.throws(() => repo.finishMirrorCreate(original, key, 'late-id'), /connection changed/);
  assert.equal(repo.get(source.id)?.writeCalendarId, 'confirmed-id');
  assert.equal(repo.mirrorCreateAt(key), w.s.clock.now());
});
