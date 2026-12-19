// Google Calendar events ↔ the calendar's rows (B-041 track G): an event of the person's calendar becomes a read-only
// occurrence (all-day dates in the profile zone, timed ones by their RFC 3339 instant; cancelled ones, ones the
// person declined and the app's own mirrors are none – they would show twice) with what the calendar says of the
// meeting (place, join link, organizer, invited people, the person's own answer), and a local row (a to-do block or an
// event made in the app) becomes the body of its mirror in the "Workforce" calendar: the to-do's title ("Only me" ones
// too), "✓ " once done, and
// extendedProperties.private {eventId, taskId, autark} to know it again. Its Google id is derived from the row id alone
// (base32hex-safe hex) – not from the PC that wrote it – so no mapping table is needed, a retry never makes a second copy
// and the writer changing to another PC finds the same event.
// Owns: these pure mappings. Never: I/O, or task text beyond the title of the to-do a block belongs to.

import { createHash } from 'node:crypto';
import { COMPANY_CALENDAR, MEETING_LIMITS, type CalendarEvent, type MeetingInfo, type MeetingResponse } from '../../../shared/model/calendar.ts';
import type { SourceOccurrence } from './apply.ts';
import { firstMeetingUrl } from '../../../shared/model/meeting-addresses.ts';
import { clip, ICS_TEXT_LIMITS } from './ics-parse.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';

export interface GoogleTime { date?: string; dateTime?: string; timeZone?: string }
export interface GoogleAttendee { email?: string; self?: boolean; responseStatus?: string; comment?: string }
export interface GoogleEvent {
  id: string;
  status?: string;
  etag?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  recurringEventId?: string;
  attendees?: GoogleAttendee[];
  organizer?: { email?: string; self?: boolean };
  creator?: { email?: string; self?: boolean };
  hangoutLink?: string;
  transparency?: 'opaque' | 'transparent';
  conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
  extendedProperties?: { private?: Record<string, string> };
}
export interface GoogleEventBody {
  summary: string;
  start: GoogleTime;
  end: GoogleTime;
  extendedProperties: { private: Record<string, string> };
  transparency?: 'opaque' | 'transparent';
}

/** The summary of the app's own calendar in Google. */
export const WORKFORCE_CALENDAR = 'Autark';
const DONE_MARK = '✓ ';

/** Google's HTML descriptions as plain text (line breaks kept, tags and the common entities gone). */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** The app's Google event id for a local row (lower-case hex is valid base32hex): the same on every PC. */
export function mirrorId(rowId: string): string {
  return createHash('sha256').update(`row:${rowId}`).digest('hex').slice(0, 40);
}

/** Whether the event is one of the app's own mirrors (`pcId` marks the ones an older version made, which carried the PC in their id). */
export function isMirror(event: GoogleEvent): boolean {
  const props = event.extendedProperties?.private;
  return Boolean(props?.eventId && (props.autark || props.pcId));
}

function instant(time: GoogleTime | undefined, zone: string): { at: number; date?: string } | undefined {
  if (time?.date && /^\d{4}-\d{2}-\d{2}$/.test(time.date)) return { at: wallTime(time.date, 0, zone), date: time.date };
  const local = time?.timeZone ? OFFSETLESS.exec(time.dateTime ?? '') : null; // no offset: the clock reads in the zone Google names, not the PC's
  const at = local ? wallTime(local[1]!, Number(local[2]) * 60 + Number(local[3]), time!.timeZone) + Number(local[4] ?? 0) * 1000 + Number((local[5] ?? '').padEnd(3, '0')) : time?.dateTime ? Date.parse(time.dateTime) : NaN;
  return Number.isFinite(at) ? { at } : undefined;
}
const OFFSETLESS = /^(\d{4}-\d{2}-\d{2})[Tt]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3})\d*)?)?$/;

const RESPONSES: Record<string, MeetingResponse> = { needsAction: 'invited', accepted: 'accepted', tentative: 'tentative', declined: 'declined' };

/** What Google says of the meeting beyond its time (only the fields present; text from outside, clipped). */
export function meetingOf(event: GoogleEvent): MeetingInfo | undefined {
  const meeting: MeetingInfo = {};
  const location = event.location?.trim();
  if (location) meeting.location = clip(location, MEETING_LIMITS.location);
  const video = event.conferenceData?.entryPoints?.find((point) => point.entryPointType === 'video' && point.uri?.startsWith('https://'))?.uri;
  const native = event.hangoutLink?.startsWith('https://') ? event.hangoutLink : video;
  const join = native ?? firstMeetingUrl(location) ?? firstMeetingUrl(event.description ? plainText(event.description) : undefined); // a Zoom or Jitsi link the person or an add-on wrote into the place or notes
  if (join && join.length <= MEETING_LIMITS.joinUrl) meeting.joinUrl = join;
  const organizer = event.organizer?.email?.trim();
  if (organizer) meeting.organizer = clip(organizer, MEETING_LIMITS.organizer);
  const people = (event.attendees ?? []).map((attendee) => attendee.email?.trim()).filter((email): email is string => Boolean(email && email.length <= MEETING_LIMITS.address));
  if (people.length) meeting.attendees = people.slice(0, MEETING_LIMITS.attendees);
  const own = event.attendees?.find((attendee) => attendee.self);
  if (event.organizer?.self) meeting.response = 'organizer';
  else if (own) { const answer = RESPONSES[own.responseStatus ?? '']; if (answer) meeting.response = answer; }
  else if (!event.attendees?.length && event.creator?.self) meeting.response = 'organizer';
  return Object.keys(meeting).length ? meeting : undefined;
}

/** The occurrence a Google event is in the calendar (undefined: cancelled, declined, a mirror of the app, or no readable time). */
export function occurrenceOf(event: GoogleEvent, zone: string): SourceOccurrence | undefined {
  if (!event.id || event.status === 'cancelled' || isMirror(event)) return undefined;
  if (event.attendees?.some((attendee) => attendee.self && attendee.responseStatus === 'declined')) return undefined;
  const start = instant(event.start, zone);
  const end = instant(event.end, zone);
  if (!start) return undefined;
  const allDay = start.date !== undefined;
  const endAt = end && end.at >= start.at ? end.at : allDay ? wallTime(addDays(start.date!, 1), 0, zone) : start.at;
  const notes = [event.location?.trim(), event.description ? plainText(event.description) : ''].filter(Boolean).join('\n\n');
  const title = event.summary?.trim();
  const meeting = meetingOf(event);
  return {
    externalId: event.id, startAt: start.at, endAt,
    ...(title ? { title: clip(title, ICS_TEXT_LIMITS.title) } : {}), ...(notes ? { notes: clip(notes, ICS_TEXT_LIMITS.notes) } : {}),
    ...(allDay ? { allDay: true } : event.start?.timeZone ? { tz: event.start.timeZone } : {}), ...(event.etag ? { etag: event.etag } : {}),
    ...(meeting ? { meeting } : {}),
  };
}

/** Whether a local row is mirrored to Google: the app's own rows (to-do blocks and events), not mirrored ones. */
export function mirrored(row: Pick<CalendarEvent, 'sourceId' | 'readOnly'>): boolean {
  return row.sourceId === 'local' && !row.readOnly;
}

/**
 * The mirror's body: `title` is the to-do's title for a block (undefined: it was removed), the row's own title for an
 * event. A company entry takes nobody's time (CalendarService.busy), so Google shows it as free.
 */
export function mirrorBody(row: CalendarEvent, input: { title?: string; zone: string }): GoogleEventBody {
  const base = row.kind === 'todo' ? input.title?.trim() || 'To-do' : row.title?.trim() || 'Busy';
  const summary = clip(`${row.state === 'planned' ? '' : DONE_MARK}${base}`, 200);
  const tz = row.tz || input.zone;
  const start: GoogleTime = row.allDay ? { date: wallOf(row.startAt, input.zone).date } : { dateTime: new Date(row.startAt).toISOString(), timeZone: tz };
  const endDate = row.allDay ? wallOf(row.endAt, input.zone).date : undefined;
  const end: GoogleTime = row.allDay ? { date: endDate! > start.date! ? endDate! : addDays(start.date!, 1) } : { dateTime: new Date(Math.max(row.endAt, row.startAt)).toISOString(), timeZone: tz };
  const props: Record<string, string> = { eventId: row.id, autark: '1' };
  if (row.taskId) props.taskId = row.taskId;
  return { summary, start, end, extendedProperties: { private: props }, transparency: row.ownerId === COMPANY_CALENDAR ? 'transparent' : 'opaque' };
}

/** Whether the remote event already shows what `body` says (same title and times). */
export function sameMirror(remote: GoogleEvent, body: GoogleEventBody): boolean {
  if (remote.status === 'cancelled' || (remote.summary ?? '') !== body.summary) return false;
  const same = (a: GoogleTime | undefined, b: GoogleTime) => (b.date ? a?.date === b.date : Boolean(a?.dateTime) && Date.parse(a!.dateTime!) === Date.parse(b.dateTime!));
  return (remote.transparency ?? 'opaque') === (body.transparency ?? 'opaque') && same(remote.start, body.start) && same(remote.end, body.end);
}
