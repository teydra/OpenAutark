// Round 79 E+F: one unrepresentable DURATION must not abort a feed, and clipping text never splits a surrogate pair.
// Owns: checks of runtime/calendar/sources/ics-parse.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readIcs } from '../../../src/runtime/calendar/sources/ics.ts';
import { readCalendar } from '../../../src/runtime/calendar/sources/ics-parse.ts';

const ZONE = 'Europe/Vienna';
const feed = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');
const event = (uid: string, start: string, ...extra: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${start}`, ...extra, 'END:VEVENT'].join('\r\n');
const FROM = Date.UTC(2026, 0, 1);
const TO = Date.UTC(2027, 0, 1);

test('E: an unrepresentable duration is dropped and the rest of the feed still reads', () => {
  const text = feed(
    event('huge', '20260610T090000Z', 'SUMMARY:Huge', 'DURATION:P999999999D'),
    event('noon', '20260610T120000Z', 'SUMMARY:Noon', 'DURATION:PT45M'),
  );
  const result = readIcs(text, FROM, TO, ZONE);
  assert.deepEqual(result.occurrences.map((item) => item.title), ['Huge', 'Noon']);
  const noon = result.occurrences.find((item) => item.title === 'Noon')!;
  assert.equal(noon.endAt - noon.startAt, 45 * 60_000, 'the ordinary duration is unchanged');
  assert.equal(readCalendar(text, ZONE).events[0].duration, undefined);
});

test('F: clipping a title never leaves half an emoji', () => {
  const title = `${'a'.repeat(198)}🚀!`;
  const clipped = readCalendar(feed(event('e', '20260610T090000Z', `SUMMARY:${title}`)), ZONE).events[0].title!;
  assert.ok(clipped.isWellFormed(), 'well-formed UTF-16');
  assert.equal(clipped, `${'a'.repeat(198)}…`);
  assert.ok(clipped.length <= 200);
  const short = readCalendar(feed(event('e', '20260610T090000Z', 'SUMMARY:Short 🚀')), ZONE).events[0].title;
  assert.equal(short, 'Short 🚀');
});
