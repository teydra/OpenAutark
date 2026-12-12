// Google writes into the person's main calendar (round Kalender, 29.11.2026): a meeting with invitees and a Meet link
// is created (sendUpdates=all, conference request), changed, removed, an invitation is answered accepted or declined,
// a connection without the events.owned scope says so, and the event's meeting facts (place, join link, organizer,
// invitees, the person's own answer) reach the row.
// Owns: checks of GoogleCalendar.put/remove/reply/cannotWrite and occurrenceOf's meeting mapping. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { occurrenceOf } from '../../../src/runtime/calendar/sources/google-events.ts';
import type { Landing } from '../../../src/runtime/calendar/sources/provider.ts';
import { BOTH_SCOPES, MEET_LINK } from './google-fake.ts';
import { setup, timed } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

/** The entry a write left at Google. */
const written = async (landing: Promise<Landing>) => (await landing).upserts[0]!;
const input = { title: 'Kickoff', startAt: vienna('2026-10-28', '14:00'), endAt: vienna('2026-10-28', '15:00'), notes: 'Agenda', location: 'Room 4', attendees: ['ann@example.com', 'bob@example.com'], online: 'any' };

test('put creates a meeting with invitees and a Meet link; the answer is the entry as Google has it', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const item = await written(w.sources.googleClient.put(source, input));
  const call = google.calls.find((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events'))!;
  const url = new URL(call.url);
  assert.deepEqual([url.searchParams.get('sendUpdates'), url.searchParams.get('conferenceDataVersion')], ['all', '1']);
  const body = JSON.parse(call.body!);
  assert.deepEqual([body.summary, body.description, body.location, body.attendees], ['Kickoff', 'Agenda', 'Room 4', [{ email: 'ann@example.com' }, { email: 'bob@example.com' }]]);
  assert.deepEqual([body.start.dateTime, body.end.dateTime], [new Date(input.startAt).toISOString(), new Date(input.endAt).toISOString()]);
  assert.equal(body.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');
  assert.ok(body.conferenceData.createRequest.requestId);
  assert.deepEqual([item.title, item.startAt, item.endAt], ['Kickoff', input.startAt, input.endAt]);
  assert.deepEqual(item.meeting, { location: 'Room 4', joinUrl: MEET_LINK, organizer: 'robin@example.com', attendees: ['robin@example.com', 'ann@example.com', 'bob@example.com'], response: 'organizer' });
});

test('an all-day entry goes by date in the profile zone, without a conference when not online', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const item = await written(w.sources.googleClient.put(source, { title: 'Offsite', startAt: vienna('2026-10-29'), endAt: vienna('2026-10-30'), allDay: true }));
  const body = JSON.parse(google.calls.find((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events'))!.body!);
  assert.deepEqual([body.start, body.end, body.conferenceData, body.attendees], [{ date: '2026-10-29' }, { date: '2026-10-30' }, undefined, undefined]);
  assert.equal(item.allDay, true);
  assert.deepEqual(item.meeting, { organizer: 'robin@example.com', response: 'organizer' });
});

test('put with a row changes the event: PATCH with the new times and invitees; the conference is added once', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const created = await w.sources.googleClient.put(source, { ...input, online: undefined });
  const made = created.upserts[0]!;
  w.sources.rows.land(source, created);
  const row = w.sources.rows.calendar.byExternal(source.id, made.externalId, 'primary')!;
  assert.equal(row.meeting?.joinUrl, undefined);
  const later = { ...input, startAt: input.startAt + 3_600_000, endAt: input.endAt + 3_600_000, attendees: ['carl@example.com'], online: 'any' };
  const patched = await w.sources.googleClient.put(source, later, row);
  const changed = patched.upserts[0]!;
  const call = google.calls.find((c) => c.method === 'PATCH')!;
  assert.equal(new URL(call.url).pathname, `/calendar/v3/calendars/primary/events/${made.externalId}`);
  assert.equal(new URL(call.url).searchParams.get('sendUpdates'), 'all');
  assert.ok(JSON.parse(call.body!).conferenceData, 'no link yet: the conference is requested');
  assert.deepEqual([changed.externalId, changed.startAt, changed.meeting?.joinUrl], [made.externalId, later.startAt, MEET_LINK]);
  assert.deepEqual(google.primary.get(made.externalId)!.attendees!.map((attendee) => attendee.email), ['carl@example.com'], 'the list is replaced');
  w.sources.rows.land(source, patched);
  await w.sources.googleClient.put(source, later, w.sources.rows.calendar.byExternal(source.id, made.externalId, 'primary')!);
  const second = JSON.parse(google.calls.filter((c) => c.method === 'PATCH')[1].body!);
  assert.equal(second.conferenceData, undefined, 'an event with a link gets no second one');
});

test('remove deletes with sendUpdates=all; an event that is gone already is fine', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const created = await w.sources.googleClient.put(source, input);
  const made = created.upserts[0]!;
  w.sources.rows.land(source, created);
  const row = w.sources.rows.calendar.byExternal(source.id, made.externalId, 'primary')!;
  assert.deepEqual(await w.sources.googleClient.remove(source, row), { calendarId: 'primary', upserts: [], removals: [made.externalId] });
  const call = google.calls.find((c) => c.method === 'DELETE')!;
  assert.deepEqual([new URL(call.url).pathname, new URL(call.url).searchParams.get('sendUpdates')], [`/calendar/v3/calendars/primary/events/${made.externalId}`, 'all']);
  assert.equal(google.primary.get(made.externalId)!.status, 'cancelled');
  await w.sources.googleClient.remove(source, row); // 410: already gone
});

test('reply sets the person\'s own answer; a decline leaves the calendar; no self attendee is no invitation', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('invite', '2026-10-28', '10:00', '11:00', {
    organizer: { email: 'boss@example.com' },
    attendees: [{ email: 'boss@example.com', responseStatus: 'accepted' }, { email: 'robin@example.com', self: true, responseStatus: 'needsAction' }],
  }));
  google.put(timed('plain', '2026-10-28', '12:00', '13:00'));
  const source = w.sources.repo.get((await connect()).source.id)!;
  const row = w.sources.rows.calendar.byExternal(source.id, 'invite', 'primary')!;
  assert.equal(row.meeting?.response, 'invited');
  const accepted = await written(w.sources.googleClient.reply(source, row, 'accepted', 'See you'));
  const call = google.calls.find((c) => c.method === 'PATCH')!;
  assert.equal(new URL(call.url).searchParams.get('sendUpdates'), 'all');
  assert.deepEqual(JSON.parse(call.body!), { attendees: [{ email: 'boss@example.com', responseStatus: 'accepted' }, { email: 'robin@example.com', self: true, responseStatus: 'accepted', comment: 'See you' }] });
  assert.deepEqual([accepted.meeting?.response, accepted.meeting?.organizer], ['accepted', 'boss@example.com']);
  assert.deepEqual(await w.sources.googleClient.reply(source, row, 'declined'), { calendarId: 'primary', upserts: [], removals: ['invite'] }, 'a declined entry leaves the calendar');
  await assert.rejects(w.sources.googleClient.reply(source, w.sources.rows.calendar.byExternal(source.id, 'plain', 'primary')!, 'accepted'), /no invitation/);
});

test('cannotWrite names a connection without the permission to write events, and an expired sign-in', async () => {
  const { google, w, connect } = await setup();
  google.grantedScope = `${BOTH_SCOPES} openid`; // the account is known (it always asks for openid): the missing write permission is the reason
  const source = w.sources.repo.get((await connect()).source.id)!;
  assert.match(w.sources.googleClient.cannotWrite(source)!, /without permission to write events/);
  await assert.rejects(w.sources.googleClient.put(source, input), /without permission to write events/);
  assert.equal(w.sources.googleClient.cannotWrite({ ...source, status: 'reconnect' }), 'Google sign-in expired. Connect again.');
  assert.equal(google.calls.some((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events')), false, 'nothing was sent');
});

test('with the scope granted cannotWrite is undefined', async () => {
  const { w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  assert.equal(w.sources.googleClient.cannotWrite(source), undefined);
});

test('a join URL in online goes into the place only; no conference is requested; a changed link replaces the old one', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=hidden';
  const times = { startAt: input.startAt, endAt: input.endAt };
  const posts = () => google.calls.filter((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events')).map((c) => JSON.parse(c.body!));
  const item = await written(w.sources.googleClient.put(source, { title: 'Zoom call', ...times, notes: 'Agenda', online: zoom }));
  const [first] = posts();
  assert.deepEqual([first.location, first.description, first.conferenceData], [zoom, 'Agenda', undefined]);
  assert.equal(item.meeting?.joinUrl, zoom, 'read back as the join link');
  await w.sources.googleClient.put(source, { title: 'With place', ...times, location: 'Room 4', online: zoom });
  assert.equal(posts()[1].location, 'Room 4 · ' + zoom, 'a given place stays; the link is added to it');
  const webex = 'https://acme.webex.com/meet/robin';
  await w.sources.googleClient.put(source, { title: 'With place', ...times, location: 'Room 4 · ' + zoom, online: webex });
  assert.equal(posts()[2].location, 'Room 4 · ' + webex, 'a new link takes the old one\'s place');
});

test('occurrenceOf finds a Zoom or Jitsi link in the place or the notes, only when no native link exists', () => {
  const base = timed('z', '2026-10-28', '10:00', '11:00');
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=abc';
  assert.equal(occurrenceOf({ ...base, location: zoom }, 'Europe/Vienna')!.meeting?.joinUrl, zoom);
  assert.equal(occurrenceOf({ ...base, location: 'Room 4', description: `<p>Join: <a href="${zoom}">${zoom}</a>.</p>` }, 'Europe/Vienna')!.meeting?.joinUrl, zoom, 'from the notes, HTML and the full stop gone');
  assert.equal(occurrenceOf({ ...base, description: 'see https://meet.jit.si/Daily and https://zoom.us/j/1' }, 'Europe/Vienna')!.meeting?.joinUrl, 'https://meet.jit.si/Daily', 'the first one');
  assert.equal(occurrenceOf({ ...base, location: zoom, hangoutLink: MEET_LINK }, 'Europe/Vienna')!.meeting?.joinUrl, MEET_LINK, 'a native link comes first');
  assert.equal(occurrenceOf({ ...base, location: 'https://example.com/zoom.us/j/1', description: 'http://zoom.us/j/2' }, 'Europe/Vienna')!.meeting?.joinUrl, undefined, 'no meeting host, no link');
});

test('occurrenceOf maps the meeting: only present fields, https links, the person\'s answer', () => {
  const base = timed('m', '2026-10-28', '10:00', '11:00');
  assert.equal(occurrenceOf(base, 'Europe/Vienna')!.meeting, undefined, 'nothing to say: no meeting');
  const viaEntry = occurrenceOf({ ...base, location: ' Room 4 ', conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:1' }, { entryPointType: 'video', uri: 'https://zoom.example/j/1' }] },
    organizer: { email: 'boss@example.com' }, attendees: [{ email: 'a@example.com', responseStatus: 'accepted' }, { email: 'me@example.com', self: true, responseStatus: 'tentative' }] }, 'Europe/Vienna')!;
  assert.deepEqual(viaEntry.meeting, { location: 'Room 4', joinUrl: 'https://zoom.example/j/1', organizer: 'boss@example.com', attendees: ['a@example.com', 'me@example.com'], response: 'tentative' });
  const unsafe = occurrenceOf({ ...base, hangoutLink: 'http://meet.example/x', conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'javascript:alert(1)' }] } }, 'Europe/Vienna')!;
  assert.equal(unsafe.meeting, undefined, 'no https link, no join url');
  assert.equal(occurrenceOf({ ...base, hangoutLink: MEET_LINK, organizer: { email: 'me@example.com', self: true }, attendees: [{ email: 'x@example.com' }] }, 'Europe/Vienna')!.meeting?.response, 'organizer');
  assert.equal(occurrenceOf({ ...base, creator: { self: true } }, 'Europe/Vienna')!.meeting?.response, 'organizer', 'an event without invitees the person made');
  assert.equal(occurrenceOf({ ...base, creator: { self: true }, attendees: [{ email: 'x@example.com' }] }, 'Europe/Vienna')!.meeting?.response, undefined);
  const many = occurrenceOf({ ...base, attendees: Array.from({ length: 80 }, (_, i) => ({ email: `p${i}@example.com`, responseStatus: 'needsAction' })) }, 'Europe/Vienna')!;
  assert.equal(many.meeting?.attendees?.length, 50);
  assert.equal(occurrenceOf({ ...base, attendees: [{ email: 'me@example.com', self: true, responseStatus: 'needsAction' }] }, 'Europe/Vienna')!.meeting?.response, 'invited');
});

test('a change and a delete refuse a version that moved on at Google (If-Match); nothing is overwritten', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('call', '2026-10-28', '10:00', '11:00'));
  const source = w.sources.repo.get((await connect()).source.id)!;
  const row = w.sources.rows.calendar.byExternal(source.id, 'call', 'primary')!;
  google.put(timed('call', '2026-10-28', '16:00', '17:00', { summary: 'moved at Google' }));
  await assert.rejects(w.sources.googleClient.put(source, { title: 'mine', startAt: row.startAt, endAt: row.endAt }, row), { code: 'conflict' });
  await assert.rejects(w.sources.googleClient.remove(source, row), { code: 'conflict' });
  assert.deepEqual([google.primary.get('call')!.summary, google.primary.get('call')!.status], ['moved at Google', 'confirmed']);
  for (const call of google.calls.filter((c) => c.method === 'PATCH' || c.method === 'DELETE')) assert.equal(call.headers['if-match'], row.etag);
});

test('a create that is tried again with its clientId makes one event', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const meeting = { title: 'Once', startAt: vienna('2026-10-28', '10:00'), endAt: vienna('2026-10-28', '11:00') };
  const first = await written(w.sources.googleClient.put(source, meeting, undefined, { clientId: 'draft-1' }));
  const again = await written(w.sources.googleClient.put(source, meeting, undefined, { clientId: 'draft-1' }));
  assert.equal(again.externalId, first.externalId);
  assert.match(first.externalId, /^[0-9a-f]{40}$/, 'an id Google takes (base32hex)');
  assert.equal([...google.primary.values()].filter((event) => event.summary === 'Once').length, 1);
});

test('an occurrence can be edited or deleted without touching the series; whole-series edits would risk its exceptions', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  google.put(timed('st', '2026-10-20', '10:00', '11:00', { summary: 'Standup', recurrence: ['RRULE:FREQ=WEEKLY'] }));
  google.put(timed('st_2', '2026-10-27', '10:00', '11:00', { summary: 'Standup', recurringEventId: 'st' }));
  const date = () => ({
    externalId: 'st_2', seriesId: 'st', calendarId: 'primary', etag: google.primary.get('st_2')!.etag, title: 'Standup', tz: 'Europe/Vienna',
    startAt: vienna('2026-10-27', '10:00'), endAt: vienna('2026-10-27', '11:00'),
  }) as CalendarEvent;
  await assert.rejects(w.sources.googleClient.put(source, { title: 'Whole series', startAt: date().startAt, endAt: date().endAt }, date(), { scope: 'all' }), { code: 'forbidden' });
  assert.equal(google.calls.some((c) => c.method === 'PATCH'), false, 'no partial rewrite of the master or its exceptions');

  // one date: the instance only
  await w.sources.googleClient.put(source, { title: 'Standup, short', startAt: vienna('2026-10-27', '10:00'), endAt: vienna('2026-10-27', '11:00') }, date(), { scope: 'this' });
  const one = google.calls.filter((c) => c.method === 'PATCH').at(-1)!;
  assert.deepEqual([new URL(one.url).pathname.split('/').at(-1), JSON.parse(one.body!)], ['st_2', { summary: 'Standup, short' }]);
  assert.deepEqual((await w.sources.googleClient.remove(source, date(), { scope: 'this' })).removals, ['st_2']);
  assert.deepEqual([google.primary.get('st_2')!.status, google.primary.get('st')!.status], ['cancelled', 'confirmed']);
});

test('deleting all dates deletes the series; a stale date is refused first', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  google.put(timed('st', '2026-10-20', '10:00', '11:00', { recurrence: ['RRULE:FREQ=WEEKLY'] }));
  google.put(timed('st_2', '2026-10-27', '10:00', '11:00', { recurringEventId: 'st' }));
  const date = (etag: string) => ({ externalId: 'st_2', seriesId: 'st', calendarId: 'primary', etag }) as CalendarEvent;
  await assert.rejects(w.sources.googleClient.remove(source, date('"old"'), { scope: 'all' }), { code: 'conflict' });
  assert.equal(google.primary.get('st')!.status, 'confirmed');
  const gone = await w.sources.googleClient.remove(source, date(google.primary.get('st_2')!.etag!), { scope: 'all' });
  assert.deepEqual([gone.removals, gone.reread, google.primary.get('st')!.status], [['st'], true, 'cancelled']);
});
