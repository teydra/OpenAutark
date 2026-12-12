// What Google, Microsoft and CalDAV share when they read calendars and change entries (rebuild C): which failure of one
// calendar stops the whole read, which fields an edit really changes against the version the editor saw (only those go to
// the provider, so nothing else there is touched), and how a whole series moves when one of its dates was moved.
// Owns: these rules. Never: I/O.

import { WorkforceError } from '../../../shared/errors.ts';
import type { CalendarEvent, MeetingInput } from '../../../shared/model/calendar.ts';
import { wallOf } from '../../../shared/text/when.ts';
import { HttpFailure } from './http.ts';
import { daysBetween } from './ics-time.ts';
import { ReconnectNeeded } from './oauth-account.ts';

const THROTTLED = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED']);

/** The provider asks to slow down (the scheduler backs off). */
export function throttled(error: unknown): boolean {
  if (error instanceof WorkforceError) return error.code === 'rate_limited';
  return error instanceof HttpFailure && (error.status === 429 || error.status === 503 || (error.status === 403 && THROTTLED.has(error.code ?? '')));
}

/** A failure of the account, not of one calendar: reading on would only fail again. */
export const stopsRead = (error: unknown): boolean => error instanceof ReconnectNeeded || throttled(error)
  || (error instanceof WorkforceError && (error.details as { network?: boolean } | undefined)?.network === true);

/** The entry is no longer the version the editor saw. */
export const changedMeanwhile = (where: string): WorkforceError => new WorkforceError('conflict', `This entry changed in ${where} meanwhile. Look at it again before changing it.`);

/** What an edit changes. A field the input leaves out stays; an empty one is cleared. */
export interface EntryChanges {
  title?: string;
  notes?: string;
  location?: string;
  attendees?: string[];
  /** Start, end or all-day changed (both times go together). */
  times: boolean;
}

const people = (list: readonly string[] | undefined): string => [...(list ?? [])].map((one) => one.toLowerCase()).sort().join(',');

export function entryChanges(input: MeetingInput, row: CalendarEvent): EntryChanges {
  const changes: EntryChanges = { times: input.startAt !== row.startAt || input.endAt !== row.endAt || Boolean(input.allDay) !== Boolean(row.allDay) };
  if (input.title !== (row.title ?? '')) changes.title = input.title;
  if (input.notes !== undefined && input.notes !== (row.notes ?? '')) changes.notes = input.notes;
  if (input.location !== undefined && input.location !== (row.meeting?.location ?? '')) changes.location = input.location;
  if (input.attendees !== undefined && people(input.attendees) !== people(row.meeting?.attendees)) changes.attendees = input.attendees;
  return changes;
}

/**
 * A whole series changes its time of day and its length only: another day would have to rewrite the repeat rule, which
 * stays the provider's. The wall-clock move in minutes (in `zone`) and the new length, timed (ms) and all-day (days).
 */
export function seriesMove(row: Pick<CalendarEvent, 'startAt' | 'allDay'>, input: MeetingInput, zone: string, where: string): { minutes: number; length: number; days: number } {
  const from = wallOf(row.startAt, zone);
  const to = wallOf(input.startAt, zone);
  if (from.date !== to.date || Boolean(row.allDay) !== Boolean(input.allDay)) {
    throw new WorkforceError('bad_request', `To move a whole series to another day, or to or from all day, do it in ${where}. Here you can move this one date.`);
  }
  return { minutes: to.minutes - from.minutes, length: input.endAt - input.startAt, days: Math.max(1, daysBetween(to.date, wallOf(input.endAt, zone).date)) };
}

/** The wall time `text` ("2027-03-22T09:00:00.000" or "20270322T090000", with or without Z) moved by `minutes`, in the same form. */
export function movedWall(text: string, minutes: number): string {
  const m = /^(\d{4})(-?)(\d{2})-?(\d{2})T(\d{2})(:?)(\d{2}):?(\d{2})(?:\.\d+)?(Z?)$/.exec(text);
  if (!m) return text;
  const [, year, dash, month, day, hour, colon, minute, second, z] = m;
  const moved = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute) + minutes, Number(second))).toISOString();
  return `${moved.slice(0, 4)}${dash}${moved.slice(5, 7)}${dash}${moved.slice(8, 10)}T${moved.slice(11, 13)}${colon}${moved.slice(14, 16)}${colon}${moved.slice(17, 19)}${z}`;
}

/** Of the dates of a series read back after a change, the one the person edited: the closest to where they put it. */
export function nearest<T extends { startAt: number }>(items: readonly T[], at: number): T | undefined {
  return [...items].sort((a, b) => Math.abs(a.startAt - at) - Math.abs(b.startAt - at))[0];
}
