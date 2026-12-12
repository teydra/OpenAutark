// Microsoft Graph events ↔ the calendar's rows (29.11.2026): an event of the person's Outlook calendar becomes an
// occurrence (all-day dates in the profile zone, timed ones as UTC instants – the calls ask for UTC; cancelled
// entries and ones the person declined are none) with what the calendar says of the meeting (place, Teams link,
// organizer, invited addresses, the person's own answer), and a meeting the AI writes becomes the body of the create
// or change call. Everything from outside is data: clipped, links must be https.
// Owns: these pure mappings. Never: I/O.

import { isOnlineUrl, MEETING_LIMITS, type MeetingInfo, type MeetingInput, type MeetingResponse } from '../../../../shared/model/calendar.ts';
import { addDays, wallOf, wallTime } from '../../../../shared/text/when.ts';
import type { SourceOccurrence } from '../apply.ts';
import type { EntryChanges } from '../edit.ts';
import { firstMeetingUrl, withJoinLink } from '../ics.ts';
import { ICS_TEXT_LIMITS } from '../ics-parse.ts';

export interface GraphTime { dateTime?: string; timeZone?: string }
interface GraphAddress { emailAddress?: { address?: string; name?: string } }

export interface GraphEvent {
  id: string;
  '@odata.etag'?: string;
  subject?: string;
  bodyPreview?: string;
  body?: { content?: string };
  /** An occurrence or exception: its series and which of it. */
  seriesMasterId?: string | null;
  originalStart?: string | null;
  /** The zone the entry was made in (a Windows or IANA name); only asked for on a single entry. */
  originalStartTimeZone?: string;
  start?: GraphTime;
  end?: GraphTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  location?: { displayName?: string };
  isOnlineMeeting?: boolean;
  onlineMeeting?: { joinUrl?: string } | null;
  onlineMeetingUrl?: string | null;
  organizer?: GraphAddress;
  attendees?: GraphAddress[];
  responseStatus?: { response?: string };
}

/** The fields every read asks for. */
export const EVENT_FIELDS = 'id,subject,bodyPreview,start,end,isAllDay,isCancelled,location,isOnlineMeeting,onlineMeeting,onlineMeetingUrl,organizer,attendees,responseStatus,isOrganizer,type,body,seriesMasterId,originalStart';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Graph's UTC wall time ("2026-10-26T09:00:00.0000000") as an instant; NaN when unreadable. */
export function utcInstant(time: GraphTime | undefined): number {
  const text = time?.dateTime;
  if (!text) return NaN;
  const trimmed = text.replace(/(\.\d{3})\d+/, '$1');
  return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed}Z`);
}

const date = (time: GraphTime | undefined): string | undefined => {
  const day = time?.dateTime?.slice(0, 10);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
};

const RESPONSES: Readonly<Record<string, MeetingResponse>> = { accepted: 'accepted', tentativelyAccepted: 'tentative', declined: 'declined' };

const addresses = (list: GraphAddress[] | undefined): string[] =>
  (list ?? []).map((one) => one.emailAddress?.address?.trim().slice(0, MEETING_LIMITS.address)).filter((one): one is string => Boolean(one)).slice(0, MEETING_LIMITS.attendees);

/** What the calendar says of the meeting (only fields it has; undefined: nothing). */
export function meetingOf(event: GraphEvent): MeetingInfo | undefined {
  const meeting: MeetingInfo = {};
  const place = event.location?.displayName?.trim();
  if (place) meeting.location = clip(place, MEETING_LIMITS.location);
  const link = (event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl ?? '').trim();
  if (/^https:\/\//i.test(link)) meeting.joinUrl = clip(link, MEETING_LIMITS.joinUrl);
  else {
    const written = firstMeetingUrl(place) ?? firstMeetingUrl(event.bodyPreview); // a Zoom or Jitsi link in the place or the start of the notes
    if (written && written.length <= MEETING_LIMITS.joinUrl) meeting.joinUrl = written;
  }
  const organizer = (event.organizer?.emailAddress?.address ?? event.organizer?.emailAddress?.name)?.trim();
  if (organizer) meeting.organizer = clip(organizer, MEETING_LIMITS.organizer);
  const invited = addresses(event.attendees);
  if (invited.length) meeting.attendees = invited;
  const response: MeetingResponse = event.isOrganizer ? 'organizer' : RESPONSES[event.responseStatus?.response ?? ''] ?? 'invited';
  if (event.isOrganizer || event.responseStatus?.response) meeting.response = response;
  return Object.keys(meeting).length ? meeting : undefined;
}

/** The occurrence a Graph event is in the calendar (undefined: cancelled, declined by the person, or no readable time). */
export function occurrenceOf(event: GraphEvent, zone: string): SourceOccurrence | undefined {
  if (!event.id || event.isCancelled) return undefined;
  if (!event.isOrganizer && event.responseStatus?.response === 'declined') return undefined;
  let startAt: number;
  let endAt: number;
  const allDay = Boolean(event.isAllDay);
  if (allDay) {
    const from = date(event.start);
    if (!from) return undefined;
    const to = date(event.end);
    startAt = wallTime(from, 0, zone);
    endAt = wallTime(to && to > from ? to : addDays(from, 1), 0, zone);
  } else {
    startAt = utcInstant(event.start);
    if (!Number.isFinite(startAt)) return undefined;
    const end = utcInstant(event.end);
    endAt = Number.isFinite(end) && end >= startAt ? end : startAt;
  }
  const title = event.subject?.trim();
  const notes = (event.body?.content ?? event.bodyPreview)?.replace(/\r\n/g, '\n').trim(); // the calls ask for text bodies
  const meeting = meetingOf(event);
  return {
    externalId: event.id, startAt, endAt,
    ...(event.seriesMasterId ? { seriesId: event.seriesMasterId, seriesKey: event.originalStart ?? event.start?.dateTime ?? event.id } : {}),
    ...(title ? { title: clip(title, ICS_TEXT_LIMITS.title) } : {}), ...(notes ? { notes: clip(notes, ICS_TEXT_LIMITS.notes) } : {}),
    ...(allDay ? { allDay: true } : {}), ...(event['@odata.etag'] ? { etag: event['@odata.etag'] } : {}), ...(meeting ? { meeting } : {}),
  };
}

const utc = (at: number) => new Date(at).toISOString().slice(0, 19);

/** Of a create body (eventBody) only the fields the edit changes; invited people who stay keep their entry and answer. */
export function changedBody(full: Record<string, unknown>, changes: EntryChanges, current?: GraphEvent): Record<string, unknown> {
  const pick = (...names: string[]) => Object.fromEntries(names.filter((name) => name in full).map((name) => [name, full[name]]));
  const known = new Map((current?.attendees ?? []).map((one) => [one.emailAddress?.address?.toLowerCase() ?? '', one]));
  return {
    ...(changes.title !== undefined ? pick('subject') : {}),
    ...(changes.notes !== undefined ? pick('body') : {}),
    ...(changes.location !== undefined ? pick('location') : {}),
    ...(changes.times ? pick('start', 'end', 'isAllDay') : {}),
    ...(changes.attendees ? { attendees: changes.attendees.map((address) => known.get(address) ?? { emailAddress: { address }, type: 'required' }) } : {}),
    ...pick('isOnlineMeeting', 'onlineMeetingProvider'),
  };
}

/**
 * The body of a create or change call. A wanted link (`online`) the entry has none of yet is asked for with
 * isOnlineMeeting; the provider goes along only for Teams for work (`meetingProvider`) – a personal account takes no
 * provider and may answer without a link (the tool then says so). A join URL in `online` goes into the place.
 */
export function eventBody(given: MeetingInput, zone: string, meetingProvider?: string, hasLink = false): Record<string, unknown> {
  const input = withJoinLink(given);
  let start: string;
  let end: string;
  if (input.allDay) {
    const from = wallOf(input.startAt, zone).date;
    const to = wallOf(input.endAt, zone).date;
    start = `${from}T00:00:00`;
    end = `${to > from ? to : addDays(from, 1)}T00:00:00`;
  } else {
    start = utc(input.startAt);
    end = utc(Math.max(input.endAt, input.startAt));
  }
  const body: Record<string, unknown> = {
    subject: clip(input.title.trim(), MEETING_LIMITS.title),
    body: { contentType: 'text', content: clip(input.notes ?? '', MEETING_LIMITS.notes) },
    isAllDay: Boolean(input.allDay),
    start: { dateTime: start, timeZone: 'UTC' },
    end: { dateTime: end, timeZone: 'UTC' },
    location: { displayName: clip(input.location?.trim() ?? '', MEETING_LIMITS.location) },
  };
  if (input.attendees) body.attendees = input.attendees.slice(0, MEETING_LIMITS.attendees).map((address) => ({ emailAddress: { address }, type: 'required' }));
  if (input.online && !isOnlineUrl(input.online) && !hasLink) {
    body.isOnlineMeeting = true;
    if (meetingProvider === 'teamsForBusiness') body.onlineMeetingProvider = meetingProvider;
  }
  return body;
}
