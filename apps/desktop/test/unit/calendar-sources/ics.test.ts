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

test('a Google export: the calendar name, every occurrence of the window once, in start order', () => {
  const result = read();
  assert.equal(result.name, 'Robin');
  const starts = result.occurrences.map((item) => item.startAt);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  assert.equal(new Set(result.occurrences.map((item) => item.externalId)).size, result.occurrences.length);
  assert.equal(result.occurrences.length, 15);
});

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

test('a daily series with UNTIL stops on its last day; 07:30 stays 07:30 on the 23-hour day', () => {
  const items = read().occurrences.filter((item) => item.externalId.startsWith('pills@'));
  assert.equal(items.length, 8, '20 … 27 Oct');
  assert.equal(items[0].startAt, vienna('2026-10-20', '07:30'));
  assert.equal(items.at(-1)!.startAt, vienna('2026-10-27', '07:30'));
  const sunday = items.find((item) => item.externalId === 'pills@google.com#20261025T063000Z')!;
  assert.equal(sunday.startAt, vienna('2026-10-25', '07:30'));
  assert.equal(sunday.endAt - sunday.startAt, 15 * 60_000);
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

test('only occurrences overlapping the window are returned; an old series is expanded near the window, not from its start', () => {
  const oneDay = read(GOOGLE_EXPORT, vienna('2026-10-26'), vienna('2026-10-27')).occurrences;
  assert.deepEqual(oneDay.map((item) => item.externalId), ['nationalfeiertag@google.com', 'pills@google.com#20261026T063000Z']);
  const old = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:old', 'DTSTART;TZID=Europe/Vienna:19900101T080000', 'DTEND;TZID=Europe/Vienna:19900101T081500',
    'RRULE:FREQ=DAILY', 'SUMMARY:Daily since 1990', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const started = performance.now();
  const items = readIcs(old, vienna('2026-10-24'), vienna('2026-10-26'), VIENNA).occurrences;
  assert.ok(performance.now() - started < 200, 'no walk over 36 years of days');
  assert.deepEqual(items.map((item) => item.startAt), [vienna('2026-10-24', '08:00'), vienna('2026-10-25', '08:00')]);
});

test('Outlook: Windows zone names and "(UTC+01:00) … Wien" labels; DURATION instead of DTEND', () => {
  const items = read(OUTLOOK_EVENT).occurrences;
  assert.deepEqual(items.map((item) => [item.externalId, item.startAt, item.endAt, item.tz]), [
    ['outlook-1', vienna('2026-10-28', '14:00'), vienna('2026-10-28', '15:00'), 'Europe/Berlin'],
    ['outlook-2', vienna('2026-10-30', '08:00'), vienna('2026-10-30', '08:45'), 'Europe/Berlin'],
  ]);
});

test('zones: IANA names, vendor prefixes, Windows names; an unknown TZID or a floating time uses the calendar zone', () => {
  assert.equal(zoneOf('Europe/Vienna', 'UTC'), 'Europe/Vienna');
  assert.equal(zoneOf('/mozilla.org/20050126_1/Europe/Vienna', 'UTC'), 'Europe/Vienna');
  assert.equal(zoneOf('/Vendor/Asia/Tokyo', 'UTC'), 'Asia/Tokyo', 'an unknown vendor prefix before a valid zone');
  assert.equal(zoneOf('America/Argentina/Buenos_Aires', 'UTC'), 'America/Argentina/Buenos_Aires', 'three components stay whole');
  assert.equal(zoneOf('"Pacific Standard Time"', 'UTC'), 'America/Los_Angeles');
  assert.equal(zoneOf('Custom zone 4', VIENNA), VIENNA);
  assert.equal(parseIcsTime('20261024T090000', {}, VIENNA)!.at, vienna('2026-10-24', '09:00'), 'floating');
  assert.equal(parseIcsTime('20261024T090000', { TZID: 'Mars/Olympus' }, VIENNA)!.at, vienna('2026-10-24', '09:00'));
  assert.equal(parseIcsTime('20260230', {}, VIENNA), undefined, 'no 30 February');
  assert.equal(parseIcsTime('2026-10-24', {}, VIENNA), undefined);
  // 02:30 on 29 March 2026 does not exist in Vienna: it moves on by the gap
  assert.equal(parseIcsTime('20260329T023000', { TZID: VIENNA }, 'UTC')!.at, Date.UTC(2026, 2, 29, 1, 30));
  assert.equal(parseIcsTime('20261217T090000', { TZID: '/Vendor/Asia/Tokyo' }, VIENNA)!.at, Date.UTC(2026, 11, 17), '09:00 Tokyo is 00:00 UTC');
});

test('a one-day holiday stays on its profile day even when the feed names another zone; a floating time still uses the feed zone', () => {
  const feed = (...lines: string[]) => ['BEGIN:VCALENDAR', 'X-WR-TIMEZONE:America/New_York', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:S', ...lines, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const [holiday] = read(feed('DTSTART;VALUE=DATE:20261217', 'DTEND;VALUE=DATE:20261218'), vienna('2026-12-01'), vienna('2027-01-01')).occurrences;
  assert.deepEqual([holiday.startAt, holiday.endAt], [vienna('2026-12-17'), vienna('2026-12-18')]);
  const [floating] = read(feed('DTSTART:20261217T090000'), vienna('2026-12-01'), vienna('2027-01-01')).occurrences;
  assert.equal(floating.startAt, Date.UTC(2026, 11, 17, 14));
});

test('the content-line grammar: folding, quoted parameters with colons, TEXT escapes, DURATION values', () => {
  assert.deepEqual(unfold('A:1\r\n 2\r\nB:3\n\tx\n'), ['A:12', 'B:3x']);
  assert.deepEqual(parseLine('DTSTART;TZID="(UTC+01:00) Wien: Zeit";VALUE=DATE-TIME:20261024T090000'),
    { name: 'DTSTART', params: { TZID: '(UTC+01:00) Wien: Zeit', VALUE: 'DATE-TIME' }, value: '20261024T090000' });
  assert.equal(parseLine('no colon here'), undefined);
  assert.equal(unescapeText('a\\, b\\; c\\nd\\\\e'), 'a, b; c\nd\\e');
  assert.deepEqual(parseDuration('PT1H30M'), { days: 0, ms: 5_400_000 });
  assert.deepEqual(parseDuration('P1W2D'), { days: 9, ms: 0 });
  assert.equal(parseDuration('P'), undefined);
  assert.equal(parseDuration('PT'), undefined);
  assert.equal(parseDuration('1H'), undefined);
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

test('calendar link addresses: https and http, webcal read as https, nothing else, no credentials in it', () => {
  assert.deepEqual(icsAddress('webcal://calendar.google.com/calendar/ical/x%40gmail.com/private-abc/basic.ics'),
    { url: 'https://calendar.google.com/calendar/ical/x%40gmail.com/private-abc/basic.ics', host: 'calendar.google.com' });
  assert.equal(icsAddress(' https://example.com/a.ics ')!.url, 'https://example.com/a.ics');
  assert.equal(icsAddress('http://intranet.example/cal.ics')!.host, 'intranet.example');
  assert.equal(icsAddress('ftp://example.com/a.ics'), undefined);
  assert.equal(icsAddress('file:///C:/cal.ics'), undefined);
  assert.equal(icsAddress('https://user:pw@example.com/a.ics'), undefined);
  assert.equal(icsAddress('not a url'), undefined);
});

// 29.11.2026: meeting info – location, join link, organizer, attendees and (with the account's own address) the answer.
const meetingFeed = (...events: string[]) => `${['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n')}\r\n`;
const vevent = (uid: string, ...rows: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20261021T080000Z', 'DTEND:20261021T090000Z', `SUMMARY:${uid}`, ...rows, 'END:VEVENT'].join('\r\n');
const meetingRead = (text: string, me?: string) => new Map(readIcs(text, vienna('2026-10-19'), vienna('2026-11-02'), VIENNA, me).occurrences.map((item) => [item.title, item]));

test('meeting info: location, organizer and attendees lowercased; join link from the conference property, URL, LOCATION or DESCRIPTION; only meeting hosts count', () => {
  const feed = meetingFeed(
    vevent('google', 'LOCATION:Room 1\\, 2nd floor', 'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij', 'ORGANIZER;CN=Boss:mailto:Boss@Example.org', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:A@x.org', 'ATTENDEE:mailto:b@x.org', 'ATTENDEE;CN=No Address:urn:x'),
    vevent('teams', 'DESCRIPTION:Join now: https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y.\\nBye'),
    vevent('zoom', 'LOCATION:https://us02web.zoom.us/j/12345?pwd=abc'),
    vevent('skype', 'X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.live.com/meet/9876'),
    vevent('urlprop', 'URL:https://acme.webex.com/meet/robin'),
    vevent('plain', 'URL:https://example.com/agenda', 'DESCRIPTION:see https://example.com/zoom.us/j/1 and http://zoom.us/j/2 and https://zoom.us/pricing'),
    vevent('whereby', 'DESCRIPTION:https://whereby.com/room, https://meet.jit.si/x'),
    vevent('none'),
  );
  const items = meetingRead(feed);
  assert.deepEqual(items.get('google')!.meeting, { location: 'Room 1, 2nd floor', joinUrl: 'https://meet.google.com/abc-defg-hij', organizer: 'boss@example.org', attendees: ['a@x.org', 'b@x.org'] });
  assert.equal(items.get('teams')!.meeting!.joinUrl, 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y');
  assert.equal(items.get('zoom')!.meeting!.joinUrl, 'https://us02web.zoom.us/j/12345?pwd=abc');
  assert.equal(items.get('skype')!.meeting!.joinUrl, 'https://teams.live.com/meet/9876');
  assert.equal(items.get('urlprop')!.meeting!.joinUrl, 'https://acme.webex.com/meet/robin');
  assert.equal(items.get('plain')!.meeting, undefined, 'no meeting host, no meeting (the notes still hold the text)');
  assert.equal(items.get('whereby')!.meeting!.joinUrl, 'https://whereby.com/room');
  assert.equal(items.get('none')!.meeting, undefined);
  assert.ok(!('response' in items.get('google')!.meeting!), 'a calendar read by link does not know who the person is');
});

test('firstMeetingUrl: the first link of a known meeting host in free text, trailing punctuation cut; withJoinLink puts a join URL into the place once, replacing an old one', () => {
  assert.equal(firstMeetingUrl('Join (https://us02web.zoom.us/j/12345?pwd=abc), thanks'), 'https://us02web.zoom.us/j/12345?pwd=abc');
  assert.equal(firstMeetingUrl('https://example.com/a https://meet.jit.si/x.'), 'https://meet.jit.si/x');
  assert.deepEqual([firstMeetingUrl('http://zoom.us/j/2 and https://zoom.us/pricing'), firstMeetingUrl(''), firstMeetingUrl(undefined)], [undefined, undefined, undefined]);
  const link = 'https://acme.webex.com/meet/robin';
  assert.deepEqual(withJoinLink({ online: link }), { online: link, location: link }, 'the place when none is given');
  assert.deepEqual(withJoinLink({ online: link, location: 'Room 1' }), { online: link, location: `Room 1 · ${link}` }, 'the place stays, the link joins it');
  const old = 'https://us02web.zoom.us/j/12345?pwd=hidden';
  assert.deepEqual(withJoinLink({ online: link, location: `Room 1 · ${old}` }), { online: link, location: `Room 1 · ${link}` }, 'a changed link takes the old one\'s place: one link, the new one');
  assert.deepEqual(withJoinLink({ online: link, location: old }), { online: link, location: link });
  const room = 'https://meet.jit.si/Board';
  assert.equal(firstMeetingUrl(`${room}(West)`), `${room}(West)`, 'a bracket pair inside the link stays');
  assert.equal(firstMeetingUrl(`Join (${room}(West)).`), `${room}(West)`, 'a closing bracket without a partner in the link ends it');
  assert.equal(firstMeetingUrl(`Join (${room}).`), room);
  const literal = `${room}?k=a$&b=2$$c`;
  assert.deepEqual(withJoinLink({ online: literal, location: `Hall ${room}Old` }), { online: literal, location: `Hall ${literal}` }, '$ in a new link is written as it is');
  for (const online of ['any', 'meet', 'teams', undefined]) {
    const plain = { online, location: 'Room 1' };
    assert.equal(withJoinLink(plain), plain, `${online}: not a URL, the same entry`);
  }
});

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

test('meeting info of a series: every occurrence has it; an override has its own; a declined override leaves that occurrence out', () => {
  const me = 'robin@x.org';
  const feed = meetingFeed(
    ['BEGIN:VEVENT', 'UID:s', 'DTSTART:20261020T080000Z', 'DTEND:20261020T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:S', 'LOCATION:A', `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${me}`, 'END:VEVENT'].join('\r\n'),
    ['BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID:20261027T080000Z', 'DTSTART:20261027T090000Z', 'DTEND:20261027T100000Z', 'SUMMARY:S moved', 'LOCATION:B', `ATTENDEE;PARTSTAT=TENTATIVE:mailto:${me}`, 'END:VEVENT'].join('\r\n'),
  );
  const list = readIcs(feed, vienna('2026-10-19'), vienna('2026-11-10'), VIENNA, me).occurrences;
  assert.deepEqual(list.map((item) => [item.title, item.meeting!.location, item.meeting!.response]), [['S', 'A', 'accepted'], ['S moved', 'B', 'tentative'], ['S', 'A', 'accepted']]);
  const declined = feed.replace('PARTSTAT=TENTATIVE', 'PARTSTAT=DECLINED');
  assert.deepEqual(readIcs(declined, vienna('2026-10-19'), vienna('2026-11-10'), VIENNA, me).occurrences.map((item) => item.title), ['S', 'S']);
});

test('meeting info is clipped to its limits', () => {
  const many = Array.from({ length: 80 }, (_unused, i) => `ATTENDEE:mailto:p${i}@x.org`);
  const item = meetingRead(meetingFeed(vevent('big', `LOCATION:${'L'.repeat(500)}`, ...many)))?.get('big')!;
  assert.equal(item.meeting!.location!.length, 200);
  assert.equal(item.meeting!.attendees!.length, 50);
});