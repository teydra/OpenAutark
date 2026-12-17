// Round 56 D + I (src/shared/text/when.ts): an English "am" after a clock is a.m. even before an English weekday, German
// "am Montag" stays German; a full stop after "Uhr" keeps the clock, "ab 1.10." stays a date.
// Owns: these assertions only. Never: a real clock (now is fixed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTimes, wallOf } from '../../../src/shared/text/when.ts';

const TZ = 'Europe/Vienna';
const NOW = Date.UTC(2026, 11, 17, 9, 0); // Thu 17.12.2026, 10:00 in Vienna

/** The phrases of `text` as "[text] → date time" lines (a day without a time ends in " day"). */
function read(text: string): string[] {
  return findTimes(text, NOW, TZ).map((phrase) => {
    const wall = wallOf(phrase.at, TZ);
    const clock = `${String(Math.floor(wall.minutes / 60)).padStart(2, '0')}:${String(wall.minutes % 60).padStart(2, '0')}`;
    return `[${phrase.text}] ${wall.date}${phrase.allDay ? ' day' : ` ${clock}`}`;
  });
}

test('D: English "12 am" keeps its meridiem in both word orders, German "am Montag" stays German', () => {
  assert.deepEqual(read('Friday at 12 am'), ['[Friday at 12 am] 2026-12-18 00:00']);
  assert.deepEqual(read('at 12 am Friday'), ['[at 12 am Friday] 2026-12-18 00:00'], 'midnight, not noon');
  assert.deepEqual(read('at 9 pm Friday'), ['[at 9 pm Friday] 2026-12-18 21:00']);
  assert.deepEqual(read('at 12 am Monday'), ['[at 12 am Monday] 2026-12-21 00:00']);
  assert.deepEqual(read('um 12 am Montag'), ['[um 12 am Montag] 2026-12-21 12:00'], 'German "am Montag": noon');
  assert.deepEqual(read('10 Uhr am Freitag'), ['[10 Uhr am Freitag] 2026-12-18 10:00']);
});

test('I: a full stop after "Uhr" keeps the clock, "ab 1.10." is still a date', () => {
  assert.deepEqual(read('Arzt um 9.00 Uhr'), ['[um 9.00 Uhr] 2026-12-18 09:00']);
  assert.deepEqual(read('Arzt um 9.00 Uhr.'), ['[um 9.00 Uhr] 2026-12-18 09:00']);
  assert.deepEqual(read('Arzt 9.00 Uhr.'), ['[9.00 Uhr] 2026-12-18 09:00']);
  assert.deepEqual(read('ab 1.10. geht es los'), ['[1.10.] 2027-10-01 day']);
});
