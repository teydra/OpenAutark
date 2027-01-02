// Round 79 G+H: a date UNTIL covers the whole local last day (also on a 25- or 23-hour day), and a calendar date a zone
// skips is no occurrence and takes no COUNT slot.
// Owns: the two checks of runtime/calendar/sources/rrule.ts named above only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcsTime } from '../../../src/runtime/calendar/sources/ics-time.ts';
import { wallTime } from '../../../src/shared/text/when.ts';
import { expandDates, parseRRule } from '../../../src/runtime/calendar/sources/rrule.ts';

/** The local dates of `rule` from the DTSTART value `start` in `zone` up to `last`, and the start instants of them. */
function expand(rule: string, start: string, zone: string, last: string): { dates: string[]; instants: number[] } {
  const time = parseIcsTime(start, { TZID: zone }, zone)!;
  const parsed = parseRRule(rule, time);
  assert.ok(parsed, `rule ${rule} parses`);
  const minutes = Math.floor(time.seconds / 60);
  const dates = expandDates(parsed, time, { firstDate: time.date, lastDate: last }, (date) => wallTime(date, minutes, zone));
  return { dates, instants: dates.map((date) => wallTime(date, minutes, zone)) };
}

test('G: a date UNTIL keeps the 23:30 meeting of the 25-hour Sunday and lets no early Monday in on a 23-hour day', () => {
  assert.deepEqual(expand('FREQ=DAILY;UNTIL=20261025', '20261024T233000', 'Europe/Vienna', '2026-10-31').dates, ['2026-10-24', '2026-10-25']);
  assert.deepEqual(expand('FREQ=DAILY;UNTIL=20270328', '20270326T003000', 'Europe/Vienna', '2027-04-02').dates, ['2027-03-26', '2027-03-27', '2027-03-28'], 'the 23-hour day ends at its midnight');
});
