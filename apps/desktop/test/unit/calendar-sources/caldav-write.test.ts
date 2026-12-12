// 29.11.2026: the pure ICS writer for CalDAV – escaping, 75-octet folding (never inside a character), a new entry read
// back by the ICS reader, in-place edits that keep everything else, and the answer on the ATTENDEE line.
// Owns: checks of runtime/calendar/sources/caldav/ics-write.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEvent, changeDate, escapeText, excludeDate, foldLine, isSeries, rewriteEvent, setPartstat } from '../../../src/runtime/calendar/sources/caldav/ics-write.ts';
import { readIcs } from '../../../src/runtime/calendar/sources/ics.ts';
import { unfold } from '../../../src/runtime/calendar/sources/ics-parse.ts';
import { vienna, VIENNA } from './ics-fixtures.ts';

const NOW = Date.UTC(2026, 9, 24, 7);
const input = { title: 'Plan; "Q4", part 1', startAt: vienna('2026-10-26', '14:00'), endAt: vienna('2026-10-26', '15:00') };

test('escaping and folding: ; , \\ and line breaks; lines of at most 75 octets, no character split, unfolding gives the line back', () => {
  assert.equal(escapeText('a;b,c\\d\r\ne\nf'), 'a\\;b\\,c\\\\d\\ne\\nf');
  const long = `NOTE:${'äöü€😀'.repeat(40)}`;
  const folded = foldLine(long).split('\r\n');
  assert.ok(folded.length > 3);
  for (const line of folded) assert.ok(Buffer.byteLength(line) <= 75);
  assert.ok(folded.slice(1).every((line) => line.startsWith(' ')));
  assert.equal(unfold(folded.join('\r\n'))[0], long);
  assert.equal(foldLine('SHORT:x'), 'SHORT:x');
});

test('a new entry: reads back as the same entry; invitation lines only with an organizer; hostile text cannot add lines', () => {
  const text = buildEvent({ ...input, notes: 'x\r\nATTENDEE:mailto:evil@x.org', attendees: ['A@x.org', 'a@x.org\r\nX:y', 'me@x.org'] }, 'autark-1', 'me@x.org', VIENNA, NOW);
  assert.ok(!/\r\nATTENDEE:mailto:evil/.test(text));
  assert.equal(text.match(/^ATTENDEE/gm)!.length, 1, 'only the one valid other address');
  const read = readIcs(text, input.startAt - 1, input.endAt + 1, VIENNA, 'me@x.org').occurrences;
  assert.equal(read.length, 1);
  assert.equal(read[0].title, 'Plan; "Q4", part 1');
  assert.equal(read[0].externalId, 'autark-1');
  assert.deepEqual(read[0].meeting, { organizer: 'me@x.org', attendees: ['a@x.org'], response: 'organizer' });
  const alone = buildEvent(input, 'autark-2', 'me@x.org', VIENNA, NOW);
  assert.ok(!alone.includes('ORGANIZER'), 'no invitation, no organizer');
  assert.ok(alone.includes('SEQUENCE:0'));
});

test('an all-day entry: dates in the zone, the end is the exclusive next day; an end before the start is one day', () => {
  const text = buildEvent({ title: 'Off', startAt: vienna('2026-10-26'), endAt: vienna('2026-10-26'), allDay: true }, 'u', undefined, VIENNA, NOW);
  assert.ok(text.includes('DTSTART;VALUE=DATE:20261026\r\nDTEND;VALUE=DATE:20261027\r\n'));
  const read = readIcs(text, vienna('2026-10-25'), vienna('2026-10-30'), VIENNA).occurrences[0];
  assert.equal(read.allDay, true);
  assert.equal(read.endAt, vienna('2026-10-27'));
});

const SERVER = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple//EN', 'BEGIN:VEVENT', 'UID:srv-1', 'DTSTAMP:20260101T000000Z', 'SEQUENCE:4', 'DTSTART;TZID=Europe/Vienna:20261026T140000',
  'DTEND;TZID=Europe/Vienna:20261026T150000', 'SUMMARY:Old', 'DESCRIPTION:Old notes', 'X-APPLE-TRAVEL:keep', 'ORGANIZER;CN="Me, Myself":mailto:me@x.org',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@x.org', 'ATTENDEE;CN="Ben";PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:Ben@x.org', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Alarm', 'END:VALARM',
  'END:VEVENT', 'END:VCALENDAR',
].join('\r\n') + '\r\n';

test('rewriting: the given props are replaced, SEQUENCE + 1, DTSTAMP now; UID, unknown props and the alarm stay; attendees keep their answers', () => {
  const out = unfold(rewriteEvent(SERVER, { title: 'New', notes: '', startAt: vienna('2026-10-27', '09:00'), endAt: vienna('2026-10-27', '10:00'), attendees: ['anna@x.org', 'cy@x.org'] }, NOW, VIENNA, 'me@x.org'));
  assert.ok(out.includes('UID:srv-1') && out.includes('SEQUENCE:5') && out.includes('DTSTAMP:20261024T070000Z') && out.includes('SUMMARY:New'));
  assert.ok(out.includes('X-APPLE-TRAVEL:keep') && out.includes('DESCRIPTION:Alarm') && out.includes('PRODID:-//Apple//EN'));
  assert.ok(!out.some((line) => line.startsWith('DESCRIPTION:Old') || line.startsWith('DTSTART;TZID')), 'cleared notes and the old times are gone');
  assert.ok(out.includes('DTSTART:20261027T080000Z') && out.includes('DTEND:20261027T090000Z'));
  assert.ok(out.includes('ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@x.org'), 'a kept attendee keeps the answer');
  assert.ok(!out.some((line) => /Ben@x.org/i.test(line)), 'a dropped attendee is gone');
  assert.ok(out.some((line) => line.endsWith('mailto:cy@x.org') && line.includes('NEEDS-ACTION')));
  assert.ok(out.some((line) => line.startsWith('ORGANIZER;CN="Me, Myself"')), 'the organizer line is untouched');
  assert.equal(rewriteEvent(SERVER, {}, NOW).includes('SUMMARY:Old'), true, 'an empty patch changes nothing but the counters');
});

test('the answer: PARTSTAT set on the matching ATTENDEE only (case-insensitive), RSVP dropped, quoted params kept; none: undefined', () => {
  const out = unfold(setPartstat(SERVER, 'ben@X.org', 'declined')!);
  assert.ok(out.includes('ATTENDEE;CN=Ben;PARTSTAT=DECLINED:mailto:Ben@x.org'));
  assert.ok(out.includes('ATTENDEE;PARTSTAT=ACCEPTED:mailto:anna@x.org'));
  assert.equal(setPartstat(SERVER, 'nobody@x.org', 'accepted'), undefined);
  assert.equal(setPartstat(SERVER.replace('BEGIN:VALARM', 'BEGIN:VALARM\r\nATTENDEE:mailto:zed@x.org'), 'zed@x.org', 'accepted'), undefined, 'an alarm\'s attendee is not the invitation');
});

test('series are told apart: the master carries the rule; a lone exception is an entry of its own', () => {
  assert.equal(isSeries(SERVER), false);
  assert.equal(isSeries(SERVER.replace('SUMMARY:Old', 'RRULE:FREQ=DAILY\r\nSUMMARY:Old')), true);
  assert.equal(isSeries(SERVER.replace('SUMMARY:Old', 'RECURRENCE-ID:20261026T120000Z\r\nSUMMARY:Old')), false);
});

test('an all-day series: one date changed stays a date, one date out is a date EXDATE', () => {
  const series = SERVER.replace(/DTSTART[^\r]*/, 'DTSTART;VALUE=DATE:20261026\r\nRRULE:FREQ=WEEKLY;COUNT=3').replace(/DTEND[^\r]*/, 'DTEND;VALUE=DATE:20261027');
  const date = { startAt: vienna('2026-11-02'), endAt: vienna('2026-11-03'), allDay: true };
  const changed = unfold(changeDate(series, '20261102', date, { title: 'Longer', startAt: vienna('2026-11-02'), endAt: vienna('2026-11-04'), allDay: true }, NOW, VIENNA)!);
  assert.ok(changed.includes('RECURRENCE-ID;VALUE=DATE:20261102') && changed.includes('DTSTART;VALUE=DATE:20261102') && changed.includes('DTEND;VALUE=DATE:20261104'), changed.join('\n'));
  const read = readIcs(changed.join('\r\n'), vienna('2026-10-25'), vienna('2026-11-20'), VIENNA).occurrences.sort((a, b) => a.startAt - b.startAt);
  assert.deepEqual(read.map((one) => [one.startAt, one.endAt, one.title]), [
    [vienna('2026-10-26'), vienna('2026-10-27'), 'Old'], [vienna('2026-11-02'), vienna('2026-11-04'), 'Longer'], [vienna('2026-11-09'), vienna('2026-11-10'), 'Old'],
  ]);
  const without = unfold(excludeDate(series, '20261102', NOW, VIENNA)!);
  assert.ok(without.includes('EXDATE;VALUE=DATE:20261102'));
  assert.equal(readIcs(without.join('\r\n'), vienna('2026-10-25'), vienna('2026-11-20'), VIENNA).occurrences.length, 2);
});
