// B-041 track G: the ICS reader – a Google Calendar export (weekly series with an EXDATE and a moved occurrence,
// monthly "last Friday" with COUNT, daily with UNTIL across the switch to winter time, an all-day holiday, a UTC event
// with escaped and folded text, a cancelled event), Outlook's Windows zone names, the content-line grammar, and the
// address rules of a calendar link.
// Owns: checks of runtime/calendar/sources/{ics,ics-parse,ics-time}.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { icsAddress, readIcs, withJoinLink } from '../../../src/runtime/calendar/sources/ics.ts';
import { firstMeetingUrl } from '../../../src/shared/model/meeting-addresses.ts';
import { parseDuration, parseLine, readCalendar, unescapeText, unfold } from '../../../src/runtime/calendar/sources/ics-parse.ts';
import { parseIcsTime, zoneOf } from '../../../src/runtime/calendar/sources/ics-time.ts';
import { FROM, GOOGLE_EXPORT, OUTLOOK_EVENT, TO, VIENNA, vienna } from './ics-fixtures.ts';

const read = (text = GOOGLE_EXPORT, from = FROM, to = TO) => readIcs(text, from, to, VIENNA);
const byId = (text = GOOGLE_EXPORT) => new Map(read(text).occurrences.map((item) => [item.externalId, item]));

test('a weekly series keeps 09:00 local across the DST switch, leaves out its EXDATE and shows the moved occurrence instead', () => {
  const items = read().occurrences.filter((item) => item.externalId.startsWith('standup@google.com'));
  assert.deepEqual(items.map((item) => [item.externalId, item.title, item.startAt, item.endAt]), [
    ['standup@google.com#20261019T070000Z', 'Standup', vienna('2026-10-19', '09:00'), vienna('2026-10-19', '09:30')],
    ['standup@google.com#20261022T070000Z', 'Standup', vienna('2026-10-22', '09:00'), vienna('2026-10-22', '09:30')],
    // 26 Oct is excluded (EXDATE); 29 Oct moved to 11:00 – its id is the ORIGINAL start (09:00 CET = 08:00Z)
    ['standup@google.com#20261029T080000Z', 'Standup (moved)', vienna('2026-10-29', '11:00'), vienna('2026-10-29', '11:30')],
    ['standup@google.com#20261102T080000Z', 'Standup', vienna('2026-11-02', '09:00'), vienna('2026-11-02', '09:30')],
  ]);
  assert.equal(new Date(items[0].startAt).toISOString(), '2026-10-19T07:00:00.000Z', 'summer time: UTC+2');
  assert.equal(new Date(items[3].startAt).toISOString(), '2026-11-02T08:00:00.000Z', 'winter time: UTC+1');
  assert.equal(items[0].tz, VIENNA);
  assert.equal(items[0].notes, 'Zoom\n\nDaily sync\nwith the team', 'location, then the unescaped description');
});

test('a monthly "last Friday" series with COUNT, an all-day holiday, a UTC event, and a cancelled one', () => {
  const items = byId();
  const review = [...items.values()].filter((item) => item.externalId.startsWith('review@'));
  assert.deepEqual(review.map((item) => item.startAt), [vienna('2026-10-30', '15:00')], 'the October occurrence (of 25 Sep, 30 Oct, 27 Nov)');
  const holiday = items.get('nationalfeiertag@google.com')!;
  assert.deepEqual([holiday.allDay, holiday.startAt, holiday.endAt, holiday.tz], [true, vienna('2026-10-26'), vienna('2026-10-27'), undefined]);
  const dinner = items.get('dinner@google.com')!;
  assert.equal(dinner.title, 'Abendessen, Oma');
  assert.equal(dinner.notes, 'Bring the photos from the summer and the recipe book that is still on the shelf', 'a folded line is one line');
  assert.equal(dinner.startAt, Date.UTC(2026, 9, 24, 17, 0));
  assert.equal(dinner.tz, 'UTC');
  assert.equal(items.has('lunch@google.com'), false, 'STATUS:CANCELLED is left out');
});

test('Outlook: Windows zone names and "(UTC+01:00) … Wien" labels; DURATION instead of DTEND', () => {
  const items = read(OUTLOOK_EVENT).occurrences;
  assert.deepEqual(items.map((item) => [item.externalId, item.startAt, item.endAt, item.tz]), [
    ['outlook-1', vienna('2026-10-28', '14:00'), vienna('2026-10-28', '15:00'), 'Europe/Berlin'],
    ['outlook-2', vienna('2026-10-30', '08:00'), vienna('2026-10-30', '08:45'), 'Europe/Berlin'],
  ]);
});

test('a one-day holiday stays on its profile day even when the feed names another zone; a floating time still uses the feed zone', () => {
  const feed = (...lines: string[]) => ['BEGIN:VCALENDAR', 'X-WR-TIMEZONE:America/New_York', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:S', ...lines, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const [holiday] = read(feed('DTSTART;VALUE=DATE:20261217', 'DTEND;VALUE=DATE:20261218'), vienna('2026-12-01'), vienna('2027-01-01')).occurrences;
  assert.deepEqual([holiday.startAt, holiday.endAt], [vienna('2026-12-17'), vienna('2026-12-18')]);
  const [floating] = read(feed('DTSTART:20261217T090000'), vienna('2026-12-01'), vienna('2027-01-01')).occurrences;
  assert.equal(floating.startAt, Date.UTC(2026, 11, 17, 14));
});

test('a broken feed: events without a start, an override with an unreadable RECURRENCE-ID, repeated UIDs, no UID', () => {
  const text = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:no start', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART:20261024T100000Z', 'SUMMARY:first', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART:20261024T110000Z', 'SUMMARY:second', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'RECURRENCE-ID:garbage', 'DTSTART:20261024T120000Z', 'SUMMARY:bad override', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20261024T130000Z', 'SUMMARY:no uid', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
  const calendar = readCalendar(text, VIENNA);
  assert.deepEqual(calendar.events.map((event) => event.title), ['first', 'second', 'no uid']);
  const items = readIcs(text, vienna('2026-10-24'), vienna('2026-10-25'), VIENNA).occurrences;
  assert.deepEqual(items.map((item) => item.title), ['second', 'no uid'], 'a repeated UID: the last one wins');
  assert.equal(items[0].endAt, items[0].startAt, 'no DTEND, no DURATION: it ends when it starts');
  assert.match(items[1].externalId, /^no-uid-/);
});

test('a cancelled exception without DTSTART stays cancelled, timed or all day; a live one without it replaces nothing', () => {
  const exception = (uid: string, ...rows: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, ...rows, 'END:VEVENT'];
  const text = ['BEGIN:VCALENDAR',
    ...exception('timed', 'DTSTART:20261027T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=3'),
    ...exception('timed', 'RECURRENCE-ID:20261103T090000Z', 'STATUS:CANCELLED'),
    ...exception('day', 'DTSTART;VALUE=DATE:20261028', 'RRULE:FREQ=WEEKLY;COUNT=3'),
    ...exception('day', 'RECURRENCE-ID;VALUE=DATE:20261104', 'STATUS:CANCELLED'),
    ...exception('live', 'DTSTART:20261029T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=2'),
    ...exception('live', 'RECURRENCE-ID:20261105T090000Z', 'SUMMARY:no start'),
    'END:VCALENDAR'].join('\r\n');
  const items = readIcs(text, vienna('2026-10-26'), vienna('2026-11-16'), VIENNA).occurrences;
  assert.deepEqual(items.map((item) => item.externalId), [
    'timed#20261027T090000Z', 'day#20261028', 'live#20261029T090000Z', 'live#20261105T090000Z', 'timed#20261110T090000Z', 'day#20261111',
  ]);
});

// 29.11.2026: meeting info – location, join link, organizer, attendees and (with the account's own address) the answer.
const meetingFeed = (...events: string[]) => `${['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n')}\r\n`;
const vevent = (uid: string, ...rows: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20261021T080000Z', 'DTEND:20261021T090000Z', `SUMMARY:${uid}`, ...rows, 'END:VEVENT'].join('\r\n');
const meetingRead = (text: string, me?: string) => new Map(readIcs(text, vienna('2026-10-19'), vienna('2026-11-02'), VIENNA, me).occurrences.map((item) => [item.title, item]));

test('meeting info with the account address: organizer, invited, accepted, tentative; a declined entry is left out', () => {
  const me = 'robin@x.org';
  const mine = (partstat: string) => `ATTENDEE;PARTSTAT=${partstat}:mailto:Robin@X.org`;
  const feed = meetingFeed(
    vevent('org', `ORGANIZER:mailto:${me}`, 'ATTENDEE:mailto:b@x.org'),
    vevent('new', 'ORGANIZER:mailto:boss@x.org', mine('NEEDS-ACTION')),
    vevent('yes', 'ORGANIZER:mailto:boss@x.org', mine('ACCEPTED')),
    vevent('maybe', 'ORGANIZER:mailto:boss@x.org', mine('TENTATIVE')),
    vevent('no', 'ORGANIZER:mailto:boss@x.org', mine('DECLINED')),
    vevent('odd', 'ORGANIZER:mailto:boss@x.org', mine('DELEGATED')),
    vevent('else', 'ORGANIZER:mailto:boss@x.org', 'ATTENDEE:mailto:other@x.org'),
  );
  const items = meetingRead(feed, me);
  assert.deepEqual([...items.keys()].sort(), ['else', 'maybe', 'new', 'odd', 'org', 'yes']);
  assert.deepEqual(['org', 'new', 'yes', 'maybe', 'odd'].map((key) => items.get(key)!.meeting!.response), ['organizer', 'invited', 'accepted', 'tentative', 'invited']);
  assert.equal(items.get('else')!.meeting!.response, undefined);
  assert.equal(meetingRead(feed).has('no'), true, 'without the address nothing is left out');
});
