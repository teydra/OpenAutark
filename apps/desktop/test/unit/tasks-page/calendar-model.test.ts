// The calendar's arithmetic (src/ui/tasks/calendar-model.ts): the days of a view, stepping through them, a day's entries
// with overlaps side by side, where a dragged entry lands and which entries can be dragged.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { wallTime } from '../../../src/shared/text/when.ts';
import { chipOf, dayEntries, daysOf, movable, movedTo, stepped } from '../../../src/ui/tasks/calendar-model.ts';

const TZ = 'Europe/Berlin';
const H = 3_600_000;
const DAY = Date.UTC(2026, 11, 13, 23); // 2026-12-14 00:00 in Berlin

function event(id: string, from: number, to: number, patch: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, ownerId: 'human', kind: 'event', startAt: DAY + from * H, endAt: DAY + to * H, sourceId: 'local', setBy: 'person', state: 'planned',
    createdBy: 'human', rev: 1, createdAt: 1, updatedAt: 1, ...patch };
}

test('a day: whole-day entries apart, overlapping ones side by side, those of other days left out', () => {
  const { allDay, timed } = dayEntries([
    event('a', 9, 11), event('b', 10, 12), event('c', 13, 14), event('holiday', 0, 24, { allDay: true }), event('tomorrow', 30, 31),
  ], '2026-12-14', TZ);
  assert.deepEqual(allDay.map((row) => row.id), ['holiday']);
  assert.deepEqual(timed.map((item) => [item.row.id, item.from, item.to, item.lane, item.lanes]), [['a', 540, 660, 0, 2], ['b', 600, 720, 1, 2], ['c', 780, 840, 0, 1]]);
});

test('an all-day entry dropped across a clock change still covers whole local days; a timed one keeps its elapsed length', () => {
  const zone = 'Europe/Vienna';
  const midnight = (date: string) => wallTime(date, 0, zone);
  const one = event('a', 0, 24, { allDay: true, startAt: midnight('2026-03-20'), endAt: midnight('2026-03-21') });
  assert.deepEqual(movedTo(one, '2026-03-29', 0, zone), { startAt: midnight('2026-03-29'), endAt: midnight('2026-03-30') });
  const three = event('b', 0, 72, { allDay: true, startAt: midnight('2026-10-20'), endAt: midnight('2026-10-23') });
  assert.deepEqual(movedTo(three, '2026-10-25', undefined, zone), { startAt: midnight('2026-10-25'), endAt: midnight('2026-10-28') });
  const timed = event('c', 9, 10, { startAt: midnight('2026-03-20') + 9 * H, endAt: midnight('2026-03-20') + 10 * H });
  assert.equal(movedTo(timed, '2026-03-29', 9 * 60, zone).endAt - movedTo(timed, '2026-03-29', 9 * 60, zone).startAt, H);
});

test('a drag keeps the length, and the time of day when only the day changes; only own entries move', () => {
  const row = event('a', 9, 10.5);
  assert.deepEqual(movedTo(row, '2026-12-16', undefined, TZ), { startAt: DAY + 57 * H, endAt: DAY + 58.5 * H });
  assert.deepEqual(movedTo(row, '2026-12-14', 14 * 60, TZ), { startAt: DAY + 14 * H, endAt: DAY + 15.5 * H });
  assert.deepEqual([movable(row), movable(event('b', 1, 2, { sourceId: 'cal_1' })), movable(event('c', 1, 2, { state: 'done' }))], [true, false, false]);
  const chips = (shared: boolean) => [row, event('d', 1, 2, { ownerId: 'company' }), event('e', 1, 2, { sourceId: 'cal_1' })].map((one) => chipOf(one, shared));
  assert.deepEqual(chips(true), ['mine', 'company', 'cal_1']);
  assert.deepEqual(chips(false), ['mine', 'mine', 'cal_1'], 'alone in the company, its entries are the person’s own');
});
