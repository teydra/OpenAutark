// The Tasks page's words about time (src/ui/tasks/when-text.ts): a to-do's "when" on its row ("since Wed" when it is
// overdue, "Today 15:00–18:00", "Tomorrow 18:00", a day without a time just "Tomorrow"), "done 09:05", date steps and dictated words after typed text, a found phrase's chip – all in the person's zone; an agent's
// to-do never shows a time.
// Owns: these assertions only. Never: the DOM, rpc or a real clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayWord, doneText, joinSaid, momentText, phraseText, whenOf } from '../../../src/ui/tasks/when-text.ts';
import { addDays, weekdayOf } from '../../../src/shared/text/when.ts';
import { isDayOnly } from '../../../src/shared/model/day-settings.ts';

const TZ = 'Europe/Berlin';
const H = 3_600_000;
const MIDNIGHT = Date.UTC(2026, 10, 19, 23); // Fri 20 Nov 2026 00:00 in Berlin (+1)
const NOW = MIDNIGHT + 9 * H + 40 * 60_000; // Fri 09:40

test('a to-do\'s time: today and tomorrow with the clock, its end from 30 minutes on, a later day by weekday or date', () => {
  assert.deepEqual(whenOf({ at: MIDNIGHT + 15 * H, minutes: 180 }, NOW, TZ), { text: 'Today 15:00–18:00', late: false });
  assert.deepEqual(whenOf({ at: MIDNIGHT + 15 * H, minutes: 20 }, NOW, TZ), { text: 'Today 15:00', late: false }, 'a short one: no end');
  assert.deepEqual(whenOf({ at: MIDNIGHT + 42 * H }, NOW, TZ), { text: 'Tomorrow 18:00', late: false });
  assert.equal(whenOf({ at: MIDNIGHT + 4 * 24 * H + 11 * H, minutes: 30 }, NOW, TZ)?.text, 'Tue 11:00–11:30');
  assert.equal(whenOf({ at: Date.UTC(2027, 0, 11, 8) }, NOW, TZ)?.text, 'Mon 11 Jan 09:00');
  assert.equal(whenOf({}, NOW, TZ), undefined, 'no time: no words');
});

test('overdue: since a clock time today, since yesterday, since a weekday, since a date; a finished one is never late', () => {
  assert.deepEqual(whenOf({ at: MIDNIGHT + 9 * H }, NOW, TZ), { text: 'since 09:00', late: true });
  assert.deepEqual(whenOf({ at: MIDNIGHT - 7 * H }, NOW, TZ), { text: 'since yesterday', late: true });
  assert.deepEqual(whenOf({ at: MIDNIGHT - 2 * 24 * H + 17 * H }, NOW, TZ), { text: 'since Wed', late: true });
  assert.deepEqual(whenOf({ at: MIDNIGHT - 20 * 24 * H }, NOW, TZ), { text: 'since 31 Oct', late: true });
  assert.equal(whenOf({ at: MIDNIGHT + 9 * H, status: 'done' }, NOW, TZ)?.late, false);
});
