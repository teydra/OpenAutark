// The AI's writes through the sources service (round Kalender, 29.11.2026): which connected calendar takes an entry
// (the first that can write – a link calendar never; a named one; why none), the entry checked before anything is sent
// (title, times, addresses), the calendar's answer landing as that source's row at once (meeting facts included), a
// change, a cancellation and an answer routed to the calendar the row is a copy of, a row of the app's own calendar
// refused, and other people's free/busy without a calendar that can tell it. Google takes writes through the person's door
// only (humanCalendar): the contract's putMeeting/removeMeeting/replyMeeting refuse it (range-scheduler.test.ts).
// Owns: checks of CalendarSourcesImpl.writer/putMeeting/removeMeeting/replyMeeting/freeBusy/row. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { BOTH_SCOPES, MEET_LINK } from './google-fake.ts';
import { person, setup, timed } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';
import { CONNECT_TO_WRITE } from '../../../src/runtime/calendar/sources/writes.ts';

const meeting = { title: 'Kickoff', startAt: vienna('2026-10-28', '14:00'), endAt: vienna('2026-10-28', '15:00'), attendees: ['Ann@Example.com', 'ann@example.com', 'bob@example.com'], online: 'any' };

/** A calendar added by link, made before the Google one (it comes first in the list). */
function linkCalendar(w: Awaited<ReturnType<typeof setup>>['w']): string {
  w.sources.repo.insert({ id: 'cal_link', ownerId: HUMAN_ID, kind: 'ics', label: 'Holidays', visible: true, writable: false, status: 'ok', createdAt: 1 });
  return 'cal_link';
}

test('no connected calendar, or only a link: writer says why, and putMeeting sends nothing', async () => {
  const { w } = await setup();
  assert.deepEqual(w.sources.writer(HUMAN_ID), { reason: `No calendar can take appointments yet. ${CONNECT_TO_WRITE}` });
  linkCalendar(w);
  assert.deepEqual(w.sources.writer(HUMAN_ID), { reason: `Holidays is read only (added by link). ${CONNECT_TO_WRITE}` });
  assert.match(CONNECT_TO_WRITE, /^Connect Google, Microsoft or iCloud first: calendar\.connect with google, microsoft or caldav\.$/);
  assert.doesNotMatch(CONNECT_TO_WRITE, /https?:|\.ics|webcal|Save to calendar/i);
  assert.equal(w.sources.whyNot('cal_gone'), 'This calendar is no longer connected.');
  await assert.rejects(w.sources.putMeeting(HUMAN_ID, meeting), /read only \(added by link\)/);
  assert.deepEqual(w.sources.writer(HUMAN_ID, 'cal_nope'), { reason: 'No connected calendar with this id (calendar.connect list shows them).' });
});

test('the first calendar that can write takes the entry; its answer is the row at once, with the meeting facts', async () => {
  const { google, w, connect } = await setup({ rangeSync: true });
  linkCalendar(w);
  const { source } = await connect();
  const chosen = w.sources.writer(HUMAN_ID);
  assert.ok('source' in chosen && chosen.source.id === source.id, 'Google, not the link calendar before it');
  const row = await person(w).put(HUMAN_ID, meeting);
  const body = JSON.parse(google.calls.find((c) => c.method === 'POST' && c.url.includes('/calendars/primary/events'))!.body!);
  assert.deepEqual(body.attendees, [{ email: 'ann@example.com' }, { email: 'bob@example.com' }], 'addresses lower case, once each');
  assert.deepEqual([row.sourceId, row.title, row.startAt, row.endAt, row.readOnly], [source.id, 'Kickoff', meeting.startAt, meeting.endAt, true]);
  assert.deepEqual([row.meeting?.joinUrl, row.meeting?.response], [MEET_LINK, 'organizer']);
  assert.deepEqual(w.sources.row(row.id), row, 'stored: calendar.list shows it before the next sync');
});

test('an entry is checked before anything is sent', async () => {
  const { google, w, connect } = await setup({ rangeSync: true });
  await connect();
  const before = google.calls.length;
  await assert.rejects(person(w).put(HUMAN_ID, { ...meeting, title: '  ' }), /title/);
  await assert.rejects(person(w).put(HUMAN_ID, { ...meeting, endAt: meeting.startAt }), /end must be after the start/);
  await assert.rejects(person(w).put(HUMAN_ID, { ...meeting, attendees: ['not an address'] }), /is no e-mail address/);
  await assert.rejects(person(w).put(HUMAN_ID, { ...meeting, endAt: meeting.startAt + 40 * 86_400_000 }), /at most 31 days/);
  assert.equal(google.calls.length, before, 'nothing went to Google');
});

test('a change and a cancellation go to the calendar the row is a copy of; the rows follow at once', async () => {
  const { google, w, connect } = await setup({ rangeSync: true });
  await connect();
  const row = await person(w).put(HUMAN_ID, meeting);
  const later = await person(w).put(HUMAN_ID, { ...meeting, startAt: meeting.startAt + 3_600_000, endAt: meeting.endAt + 3_600_000 }, { rowId: row.id });
  assert.equal(google.calls.filter((c) => c.method === 'PATCH').length, 1);
  assert.deepEqual([later.id, later.externalId, later.startAt], [row.id, row.externalId, meeting.startAt + 3_600_000], 'the same row, moved');
  await person(w).remove(row.id);
  assert.equal(google.calls.filter((c) => c.method === 'DELETE').length, 1);
  assert.equal(w.sources.row(row.id), undefined, 'the row left with it');
});

test('an answer to an invitation: accepted updates the row, declined takes it out', async () => {
  const { google, w, connect } = await setup({ rangeSync: true });
  google.put(timed('invite', '2026-10-28', '10:00', '11:00', {
    organizer: { email: 'boss@example.com' },
    attendees: [{ email: 'boss@example.com', responseStatus: 'accepted' }, { email: 'robin@example.com', self: true, responseStatus: 'needsAction' }],
  }));
  const { source } = await connect();
  const row = w.sources.rows.calendar.byExternal(source.id, 'invite')!;
  assert.equal(row.meeting?.response, 'invited');
  const accepted = await person(w).reply(row.id, 'accepted', 'See you');
  assert.deepEqual([accepted?.id, accepted?.meeting?.response], [row.id, 'accepted']);
  assert.equal(await person(w).reply(row.id, 'declined'), undefined);
  assert.equal(w.sources.row(row.id), undefined, 'a declined invitation leaves the calendar');
});

test('the app\'s own rows and calendars without write permission are refused with the reason', async () => {
  const { google, w, connect } = await setup();
  google.grantedScope = `${BOTH_SCOPES} openid`; // the account is known (it always asks for openid): the missing write permission is the reason
  await connect();
  const reason = w.sources.writer(HUMAN_ID);
  assert.ok('reason' in reason && /without permission to write events/.test(reason.reason));
  w.sources.rows.calendar.insert({ id: 'cev_local', ownerId: HUMAN_ID, kind: 'event', title: 'Dentist', startAt: meeting.startAt, endAt: meeting.endAt, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: HUMAN_ID, rev: 0, createdAt: 1, updatedAt: 1 });
  await assert.rejects(w.sources.removeMeeting('cev_local'), /Autark's own calendar/);
  await assert.rejects(w.sources.replyMeeting('cev_missing', 'accepted'), /No calendar entry with this id/);
});

test('free/busy of other people without a calendar that can tell it: every address unknown with the reason', async () => {
  const { w, connect } = await setup();
  await connect();
  const answer = await w.sources.freeBusy(HUMAN_ID, ['ann@example.com'], meeting.startAt, meeting.endAt);
  assert.deepEqual(answer, [{ address: 'ann@example.com', unknown: 'No connected calendar here tells other people\'s free/busy (Outlook / Microsoft 365 does).' }]);
});
