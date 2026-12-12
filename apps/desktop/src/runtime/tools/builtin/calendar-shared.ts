// What calendar.list and calendar.meeting say and read the same way for every kind of calendar: the call's fields, the
// times and invitees of an entry, the online-meeting words and the one-line refusals. Used by tools/builtin/calendar.ts
// and calendar-google.ts.
// Owns: these pure helpers. Never: a calendar read or write.

import type { ToolOutput } from '../types.ts';
import { failure } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { DEFAULT_MINUTES, isLocalDate, MEETING_LIMITS, type CalendarEvent, type CalendarSource, type MeetingKind, type MeetingReply } from '../../../shared/model/calendar.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
import { addressOf } from '../../calendar/members.ts';
import { clip, parseWhen } from './util.ts';

export const DAY = 24 * 60 * 60_000;

export type MeetingArgs = {
  action: 'create' | 'change' | 'cancel' | 'answer'; id?: string; title?: string; start?: string; end?: string; minutes?: number; allDay?: boolean;
  where?: string; notes?: string; with?: string[]; without?: string[]; online?: string;
  answer?: MeetingReply; comment?: string; calendar?: string;
};

export const NO_LINK = "This calendar made no meeting link. Take a join URL from the person's connected app (Zoom, Webex …) or their personal meeting link and pass it as online (action change).";
export const SOMEONE_ELSES = "This is someone else's meeting: answer it (action answer).";

export type LinkAsk = 'any' | MeetingKind;
export const isLinkAsk = (value: string | undefined): value is LinkAsk => value === 'any' || value === 'meet' || value === 'teams';
/** Whether this account makes the link `ask` wants ('any': whichever kind it makes). */
export const makes = (source: CalendarSource | undefined, ask: LinkAsk) => (ask === 'any' ? !!source?.meetingKinds?.length : !!source?.meetingKinds?.includes(ask));
/** Why no calendar makes the link, with the way out; said before anything is sent. */
export const cannotMake = (ask: LinkAsk, named?: string) => `${named ? 'This calendar cannot' : 'None of the connected calendars that can write can'} make ${ask === 'any' ? 'an online meeting' : `a ${ask === 'meet' ? 'Meet' : 'Teams'} link`}. Put a link instead: online "<URL>" (a Zoom, Webex or Jitsi link from the person's connected app or personal meeting link)${named ? '' : ', or calendar.connect adds a Google or Microsoft calendar'}.`;

/** A refusal of the service as a tool result (its message is meant for the agent). */
export function refused(error: unknown): ToolOutput {
  if (error instanceof WorkforceError && ['conflict', 'bad_request', 'not_found', 'unavailable', 'forbidden'].includes(error.code)) return failure(error.message);
  throw error;
}

/** The invited addresses (lowercased, deduped), or why not. */
export function inviteesOf(list: readonly string[]): string[] | string {
  const found = new Set<string>();
  for (const item of list) {
    const address = addressOf(item);
    if (!address) return `"${clip(String(item), 60)}" is no e-mail address.`;
    found.add(address);
  }
  return found.size > MEETING_LIMITS.attendees ? `At most ${MEETING_LIMITS.attendees} people.` : [...found];
}

/** start, end and allDay of a create, or of a change on `row` (what is not given stays; a moved start keeps the length), or why not. */
export function timesOf(args: MeetingArgs, now: number, tz: string, row?: CalendarEvent): { startAt: number; endAt: number; allDay?: true } | string {
  const allDay = args.allDay ?? row?.allDay ?? false;
  const dateOf = (value: string): string | undefined => {
    const text = value.trim();
    const ms = isLocalDate(text) ? undefined : parseWhen(text, now, tz);
    return isLocalDate(text) ? text : ms === undefined ? undefined : wallOf(ms, tz).date;
  };
  if (allDay) {
    const first = args.start ? dateOf(args.start) : row ? wallOf(row.startAt, tz).date : undefined;
    if (!first) return args.start ? `I cannot read start "${clip(args.start, 60)}".` : 'Give start: the date of the all-day entry.';
    let end = addDays(first, row?.allDay ? Math.max(1, Math.round((row.endAt - row.startAt) / DAY)) : 1);
    if (args.end) {
      const last = dateOf(args.end);
      if (!last) return `I cannot read end "${clip(args.end, 60)}".`;
      end = addDays(last, 1);
    }
    return end > first ? { startAt: wallTime(first, 0, tz), endAt: wallTime(end, 0, tz), allDay: true } : 'end must not be before start.';
  }
  let startAt = row?.startAt;
  if (args.start) {
    if (isLocalDate(args.start.trim())) return 'A date without a time needs allDay true; or give a time.';
    startAt = parseWhen(args.start, now, tz);
    if (startAt === undefined) return `I cannot read start "${clip(args.start, 60)}".`;
  }
  if (startAt === undefined) return 'Give start.';
  let endAt = row && !row.allDay ? startAt + (row.endAt - row.startAt) : startAt + DEFAULT_MINUTES * 60_000;
  if (args.end) {
    const end = parseWhen(args.end, now, tz);
    if (end === undefined) return `I cannot read end "${clip(args.end, 60)}".`;
    endAt = end;
  } else if (args.minutes) endAt = startAt + args.minutes * 60_000;
  return endAt > startAt ? { startAt, endAt } : 'end must be after start.';
}
