// What Google, Microsoft and CalDAV share when they read calendars and change entries (rebuild C): which failure of one
// calendar stops the whole read, which fields an edit really changes against the version the editor saw (only those go to
// the provider, so nothing else there is touched), and where a whole series moves to when one of its occurrences was moved.
// Owns: these rules. Never: I/O.

import { WorkforceError } from '../../../shared/errors.ts';
import type { CalendarEvent, MeetingInput } from '../../../shared/model/calendar.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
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
 * The series' new first start and length after its occurrence `row` became `input` ("all events"): the same move in wall
 * time of the series' zone, so 09:00 stays 09:00 across a daylight-saving change.
 */
export function shiftSeries(master: { startAt: number }, row: Pick<CalendarEvent, 'startAt'>, input: MeetingInput, zone: string): { startAt: number; endAt: number } {
  const from = wallOf(row.startAt, zone);
  const to = wallOf(input.startAt, zone);
  const first = wallOf(master.startAt, zone);
  const days = daysBetween(from.date, to.date);
  if (input.allDay) {
    const date = addDays(first.date, days);
    const length = Math.max(1, daysBetween(to.date, wallOf(input.endAt, zone).date));
    return { startAt: wallTime(date, 0, zone), endAt: wallTime(addDays(date, length), 0, zone) };
  }
  const startAt = wallTime(addDays(first.date, days), first.minutes + (to.minutes - from.minutes), zone);
  return { startAt, endAt: startAt + Math.max(0, input.endAt - input.startAt) };
}
