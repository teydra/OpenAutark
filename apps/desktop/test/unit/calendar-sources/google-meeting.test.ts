// Google writes into the person's main calendar (round Kalender, 29.11.2026): a meeting with invitees and a Meet link
// is created (sendUpdates=all, conference request), changed, removed, an invitation is answered accepted or declined,
// a connection without the events.owned scope says so, and the event's meeting facts (place, join link, organizer,
// invitees, the person's own answer) reach the row.
// Owns: checks of GoogleCalendar.put/remove/reply/cannotWrite and occurrenceOf's meeting mapping. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GoogleCalendar } from '../../../src/runtime/calendar/sources/google.ts';
import { occurrenceOf } from '../../../src/runtime/calendar/sources/google-events.ts';
import { world } from './fixture.ts';
import { BOTH_SCOPES, MEET_LINK } from './google-fake.ts';
import { CLIENT, setup, timed } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const input = { title: 'Kickoff', startAt: vienna('2026-10-28', '14:00'), endAt: vienna('2026-10-28', '15:00'), notes: 'Agenda', location: 'Room 4', attendees: ['ann@example.com', 'bob@example.com'], online: true };

test('put creates a meeting with invitees and a Meet link; the answer is the entry as Google has it', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const item = await w.sources.googleClient.put(source, input);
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
  const item = await w.sources.googleClient.put(source, { title: 'Offsite', startAt: vienna('2026-10-29'), endAt: vienna('2026-10-30'), allDay: true });
  const body = JSON.parse(google.calls.find((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events'))!.body!);
  assert.deepEqual([body.start, body.end, body.conferenceData, body.attendees], [{ date: '2026-10-29' }, { date: '2026-10-30' }, undefined, undefined]);
  assert.equal(item.allDay, true);
  assert.deepEqual(item.meeting, { organizer: 'robin@example.com', response: 'organizer' });
});

test('put with a row changes the event: PATCH with the new times and invitees; the conference is added once', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const made = await w.sources.googleClient.put(source, { ...input, online: false });
  w.sources.rows.change(source, [made], []);
  const row = w.sources.rows.calendar.byExternal(source.id, made.externalId)!;
  assert.equal(row.meeting?.joinUrl, undefined);
  const later = { ...input, startAt: input.startAt + 3_600_000, endAt: input.endAt + 3_600_000, attendees: ['carl@example.com'], online: true };
  const changed = await w.sources.googleClient.put(source, later, row);
  const call = google.calls.find((c) => c.method === 'PATCH')!;
  assert.equal(new URL(call.url).pathname, `/calendar/v3/calendars/primary/events/${made.externalId}`);
  assert.equal(new URL(call.url).searchParams.get('sendUpdates'), 'all');
  assert.ok(JSON.parse(call.body!).conferenceData, 'no link yet: the conference is requested');
  assert.deepEqual([changed.externalId, changed.startAt, changed.meeting?.joinUrl], [made.externalId, later.startAt, MEET_LINK]);
  assert.deepEqual(google.primary.get(made.externalId)!.attendees!.map((attendee) => attendee.email), ['carl@example.com'], 'the list is replaced');
  w.sources.rows.change(source, [changed], []);
  await w.sources.googleClient.put(source, later, w.sources.rows.calendar.byExternal(source.id, made.externalId)!);
  const second = JSON.parse(google.calls.filter((c) => c.method === 'PATCH')[1].body!);
  assert.equal(second.conferenceData, undefined, 'an event with a link gets no second one');
});

test('remove deletes with sendUpdates=all; an event that is gone already is fine', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const made = await w.sources.googleClient.put(source, input);
  w.sources.rows.change(source, [made], []);
  const row = w.sources.rows.calendar.byExternal(source.id, made.externalId)!;
  await w.sources.googleClient.remove(source, row);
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
  const row = w.sources.rows.calendar.byExternal(source.id, 'invite')!;
  assert.equal(row.meeting?.response, 'invited');
  const accepted = await w.sources.googleClient.reply(source, row, 'accepted', 'See you');
  const call = google.calls.find((c) => c.method === 'PATCH')!;
  assert.equal(new URL(call.url).searchParams.get('sendUpdates'), 'all');
  assert.deepEqual(JSON.parse(call.body!), { attendees: [{ email: 'boss@example.com', responseStatus: 'accepted' }, { email: 'robin@example.com', self: true, responseStatus: 'accepted', comment: 'See you' }] });
  assert.deepEqual([accepted?.meeting?.response, accepted?.meeting?.organizer], ['accepted', 'boss@example.com']);
  assert.equal(await w.sources.googleClient.reply(source, row, 'declined'), undefined, 'a declined entry is none');
  await assert.rejects(w.sources.googleClient.reply(source, w.sources.rows.calendar.byExternal(source.id, 'plain')!, 'accepted'), /no invitation/);
});

test('cannotWrite names a connection without the permission to write events, and an expired sign-in', async () => {
  const { google, w, connect } = await setup();
  google.grantedScope = BOTH_SCOPES;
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

test('a join link made elsewhere goes into the place (when none is given) and the first line of the notes; no conference is requested', async () => {
  const { google, w, connect } = await setup();
  const source = w.sources.repo.get((await connect()).source.id)!;
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=abc';
  const times = { startAt: input.startAt, endAt: input.endAt };
  const item = await w.sources.googleClient.put(source, { title: 'Zoom call', ...times, notes: 'Agenda', link: zoom });
  const [first] = google.calls.filter((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events')).map((c) => JSON.parse(c.body!));
  assert.deepEqual([first.location, first.description, first.conferenceData], [zoom, `${zoom}\n\nAgenda`, undefined]);
  assert.equal(item.meeting?.joinUrl, zoom, 'read back as the join link');
  await w.sources.googleClient.put(source, { title: 'With place', ...times, location: 'Room 4', link: zoom, notes: `see ${zoom}` });
  const second = google.calls.filter((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events')).map((c) => JSON.parse(c.body!))[1];
  assert.deepEqual([second.location, second.description], ['Room 4', `see ${zoom}`], 'a given place stays; notes that hold the link are kept as they are');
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

class WithBuiltIn extends GoogleCalendar {
  protected override builtIn() { return { id: 'built-in.apps.googleusercontent.com', secret: 'GOCSPX-built' }; }
}

test('the Google client: the person\'s own app in settings first, then the environment, then the built-in one (its secret only with its id)', async () => {
  assert.equal(world().sources.google().configured, false, 'no client is built in yet: Connect stays off');
  const bare = world();
  const built = new WithBuiltIn(bare.sources.googleClient.d);
  assert.equal(built.clientId(), 'built-in.apps.googleusercontent.com');
  assert.deepEqual(await built.client(), { clientId: 'built-in.apps.googleusercontent.com', clientSecret: 'GOCSPX-built' });

  const env = world({ env: { WORKFORCE_GOOGLE_CLIENT_ID: 'env-id', WORKFORCE_GOOGLE_CLIENT_SECRET: 'env-secret' } });
  const fromEnv = new WithBuiltIn(env.sources.googleClient.d);
  assert.equal(fromEnv.clientId(), 'env-id', 'the environment beats the built-in one');
  assert.deepEqual(await fromEnv.client(), { clientId: 'env-id', clientSecret: 'env-secret' });
  assert.deepEqual(await new WithBuiltIn(world({ env: { WORKFORCE_GOOGLE_CLIENT_ID: 'env-id' } }).sources.googleClient.d).client(), { clientId: 'env-id' }, 'the built-in secret never goes with another id');

  const own = world({ googleClientId: CLIENT, env: { WORKFORCE_GOOGLE_CLIENT_ID: 'env-id' } });
  const secret = await own.vault.save({ label: 'Google client secret', kind: 'api_key', value: 'GOCSPX-own', source: 'oauth2.googleapis.com' });
  own.settings.calendar.googleSecretId = secret.id;
  const mine = new WithBuiltIn(own.sources.googleClient.d);
  assert.equal(mine.clientId(), CLIENT, 'the person\'s own app wins');
  assert.deepEqual(await mine.client(), { clientId: CLIENT, clientSecret: 'GOCSPX-own' });

  const left = world();
  const old = await left.vault.save({ label: 'Google client secret', kind: 'api_key', value: 'GOCSPX-old', source: 'oauth2.googleapis.com' });
  left.settings.calendar.googleSecretId = old.id; // the person removed their own client id but its secret stayed
  assert.deepEqual(await new WithBuiltIn(left.sources.googleClient.d).client(), { clientId: 'built-in.apps.googleusercontent.com', clientSecret: 'GOCSPX-built' });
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
