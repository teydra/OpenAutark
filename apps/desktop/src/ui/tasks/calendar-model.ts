// What the calendar shows, as plain data: the days of the month, week or day view, each day's entries (all day and timed,
// timed ones side by side in lanes where they overlap), where an entry goes when it is dropped on another day or time,
// and the heading. All in the person's zone.
// Owns: that arithmetic. Never: renders, reads signals or calls anything.

import { COMPANY_CALENDAR, LOCAL_SOURCE_ID, type CalendarEvent } from '../../shared/model/calendar.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';

export type CalendarMode = 'day' | 'week' | 'month';
export const CALENDAR_MODES: readonly CalendarMode[] = ['day', 'week', 'month'];
export const DAY_MINUTES = 24 * 60;
/** What a drop or a click snaps to. */
export const SNAP_MINUTES = 15;
/** The shortest an entry is drawn: 18 px of the 40 px hour, rounded up (Calendar.tsx draws it at least this tall). */
export const MIN_ENTRY_MINUTES = 27;

const asUtc = (date: string) => new Date(`${date}T00:00:00Z`);
const words = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(asUtc(date));

/** The Monday of `date`'s week. */
export function mondayOf(date: string): string {
  return addDays(date, -((asUtc(date).getUTCDay() + 6) % 7));
}

/** The days a view shows: one, Monday to Sunday, or six whole weeks around the month. */
export function daysOf(mode: CalendarMode, date: string): string[] {
  const first = mode === 'day' ? date : mondayOf(mode === 'month' ? `${date.slice(0, 7)}-01` : date);
  return Array.from({ length: mode === 'day' ? 1 : mode === 'week' ? 7 : 42 }, (_, i) => addDays(first, i));
}

/** ‹ and ›: the next or previous day, week or month. */
export function stepped(mode: CalendarMode, date: string, by: 1 | -1): string {
  if (mode !== 'month') return addDays(date, mode === 'week' ? 7 * by : by);
  const first = `${date.slice(0, 7)}-01`;
  return `${addDays(first, by > 0 ? 31 : -1).slice(0, 7)}-01`;
}

export function headingOf(mode: CalendarMode, date: string): string {
  if (mode === 'month') return words(date, { month: 'long', year: 'numeric' });
  if (mode === 'day') return words(date, { weekday: 'short', day: 'numeric', month: 'long' });
  const days = daysOf('week', date);
  return `${words(days[0], { day: 'numeric', month: 'short' })} – ${words(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export const weekdayOf = (date: string) => words(date, { weekday: 'short' });

export const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
/** "09:30" → minutes after midnight; undefined when it is no time. */
export function minuteOf(value: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  const minute = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  return minute >= 0 && minute < DAY_MINUTES ? minute : undefined;
}

export const snapped = (minute: number) => Math.min(DAY_MINUTES - SNAP_MINUTES, Math.max(0, Math.round(minute / SNAP_MINUTES) * SNAP_MINUTES));

/** Which chip an entry belongs to: the person's own, the company's, or a connected calendar (its source id). */
export function chipOf(row: Pick<CalendarEvent, 'ownerId' | 'sourceId'>, shared: boolean): string {
  if (shared && row.ownerId === COMPANY_CALENDAR) return 'company';
  return row.sourceId === LOCAL_SOURCE_ID ? 'mine' : row.sourceId;
}

/** Changed here: the app's own entries and open to-dos (a connected calendar's entry is changed there). */
export const movable = (row: CalendarEvent) => row.sourceId === LOCAL_SOURCE_ID && !row.readOnly && row.state !== 'done';

export interface Placed { row: CalendarEvent; from: number; to: number; lane: number; lanes: number }

/** One day's entries: those of the whole day, and the timed ones placed in lanes. */
export function dayEntries(rows: readonly CalendarEvent[], date: string, tz: string): { allDay: CalendarEvent[]; timed: Placed[] } {
  const start = wallTime(date, 0, tz);
  const end = wallTime(addDays(date, 1), 0, tz);
  const inDay = rows.filter((row) => row.startAt < end && row.endAt > start).sort((a, b) => a.startAt - b.startAt || b.endAt - a.endAt || a.id.localeCompare(b.id));
  const whole = (row: CalendarEvent) => row.allDay === true || (row.startAt <= start && row.endAt >= end);
  const timed: Placed[] = inDay.filter((row) => !whole(row)).map((row) => {
    const from = row.startAt <= start ? 0 : wallOf(row.startAt, tz).minutes;
    const to = row.endAt >= end ? DAY_MINUTES : wallOf(row.endAt, tz).minutes;
    return { row, from, to, lane: 0, lanes: 1 };
  });
  // A short entry is drawn at least MIN_ENTRY_MINUTES tall, so that is the room it takes in a lane; its `to` stays its real end.
  const drawnEnd = (item: Placed) => Math.max(item.to, item.from + MIN_ENTRY_MINUTES);
  let group: Placed[] = [];
  let ends: number[] = [];
  const close = () => { for (const item of group) item.lanes = ends.length; group = []; ends = []; };
  for (const item of timed) {
    if (ends.length && item.from >= Math.max(...ends)) close();
    const free = ends.findIndex((until) => until <= item.from);
    item.lane = free < 0 ? ends.length : free;
    ends[item.lane] = drawnEnd(item);
    group.push(item);
  }
  close();
  return { allDay: inDay.filter(whole), timed };
}

/** An entry dropped on `date` at `minute` (none: at the time of day it had): its new start and end, the length kept –
 *  a whole-day entry the same number of local days, however long a clock change makes them. */
export function movedTo(row: Pick<CalendarEvent, 'startAt' | 'endAt' | 'allDay'>, date: string, minute: number | undefined, tz: string): { startAt: number; endAt: number } {
  if (row.allDay) {
    const days = Math.round((asUtc(wallOf(row.endAt - 1, tz).date).getTime() - asUtc(wallOf(row.startAt, tz).date).getTime()) / 864e5) + 1;
    return { startAt: wallTime(date, 0, tz), endAt: wallTime(addDays(date, days), 0, tz) };
  }
  const startAt = wallTime(date, minute ?? wallOf(row.startAt, tz).minutes, tz);
  return { startAt, endAt: startAt + (row.endAt - row.startAt) };
}
