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

test('the days of a view: the day, Monday to Sunday, six weeks around the month; ‹ › step through them', () => {
  assert.deepEqual(daysOf('day', '2026-12-16'), ['2026-12-16']);
  assert.deepEqual([daysOf('week', '2026-12-20')[0], daysOf('week', '2026-12-20')[6]], ['2026-12-14', '2026-12-20']);
  const month = daysOf('month', '2026-12-14');
  assert.deepEqual([month.length, month[0], month[41]], [42, '2026-11-30', '2027-01-10']);
  assert.equal(stepped('week', '2026-12-14', 1), '2026-12-21');
  assert.equal(stepped('month', '2026-01-31', 1), '2026-02-01');
  assert.equal(stepped('month', '2026-01-31', -1), '2025-12-01');
});

test('a day: whole-day entries apart, overlapping ones side by side, those of other days left out', () => {
  const { allDay, timed } = dayEntries([
    event('a', 9, 11), event('b', 10, 12), event('c', 13, 14), event('holiday', 0, 24, { allDay: true }), event('tomorrow', 30, 31),
  ], '2026-12-14', TZ);
  assert.deepEqual(allDay.map((row) => row.id), ['holiday']);
  assert.deepEqual(timed.map((item) => [item.row.id, item.from, item.to, item.lane, item.lanes]), [['a', 540, 660, 0, 2], ['b', 600, 720, 1, 2], ['c', 780, 840, 0, 1]]);
});

test('a short entry keeps its real end for its label; its drawn minimum size is made room for in the lanes', () => {
  const MIN = 60_000;
  const quarter = (id: string, from: number) => event(id, 0, 0, { startAt: DAY + 9 * H + from * MIN, endAt: DAY + 9 * H + (from + 15) * MIN });
  const lanes = (rows: CalendarEvent[]) => dayEntries(rows, '2026-12-14', TZ).timed.map((item) => [item.row.id, item.lane, item.lanes]);
  assert.deepEqual(dayEntries([event('five', 0, 0, { startAt: DAY + 9 * H, endAt: DAY + 9 * H + 5 * MIN })], '2026-12-14', TZ).timed.map((item) => [item.from, item.to]), [[540, 545]]);
  assert.deepEqual(dayEntries([event('late', 0, 0, { startAt: DAY + 23 * H + 55 * MIN, endAt: DAY + 24 * H })], '2026-12-14', TZ).timed.map((item) => [item.from, item.to]), [[1435, 1440]]);
  assert.deepEqual(lanes([quarter('a', 0), quarter('b', 15)]), [['a', 0, 2], ['b', 1, 2]]);
  assert.deepEqual(lanes([quarter('a', 0), quarter('b', 15), quarter('c', 30)]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2]]);
  assert.deepEqual(lanes([quarter('a', 0), quarter('b', 60)]), [['a', 0, 1], ['b', 0, 1]]);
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
