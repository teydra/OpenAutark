// Events as Google's Calendar MCP server says them ↔ the rows agents see (google-mcp.ts, agent-google.ts). The server's
// event is the REST one with another shape of the meeting link and an `availability` field; times go in as local wall
// time without an offset, with the zone beside them.
// Owns: these pure mappings. Never: I/O, or a row that is stored.

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import { wallOf } from '../../shared/text/when.ts';
import { occurrenceOf, type GoogleEvent } from './sources/google-events.ts';

export type McpEvent = Omit<GoogleEvent, 'conferenceData'> & {
  conferenceData?: { videoEntryPoint?: { uri?: string } };
  conferenceUrl?: string;
  htmlLink?: string;
  availability?: string;
  transparency?: string;
};

/** An agent's id of a Google entry: the calendar connection and Google's event id. */
export const entryId = (sourceId: string, eventId: string): string => `g:${sourceId}:${eventId}`;
export function readEntryId(id: string): { sourceId: string; eventId: string } | undefined {
  const found = /^g:([A-Za-z0-9_-]+):(.+)$/.exec(id);
  return found ? { sourceId: found[1], eventId: found[2] } : undefined;
}

/** `2026-12-12T09:30:00` in `zone`: the server takes wall time without an offset. */
export function localTime(at: number, zone: string): string {
  const wall = wallOf(at, zone);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${wall.date}T${two(Math.floor(wall.minutes / 60))}:${two(wall.minutes % 60)}:00`;
}

/** Whether the event takes the person's time (not marked free, not declined by them). */
export const takesTime = (event: McpEvent): boolean => event.availability !== 'AVAILABILITY_FREE' && event.transparency !== 'transparent';

/**
 * Where the person opens this event to act on it himself (an agent cannot delete). Today Google's own page; C step 3
 * changes it to Autark's event sheet, where he deletes with one tap – this is the one place that decides.
 */
export const eventLink = (event: McpEvent): string | undefined => event.htmlLink;

/**
 * The event as a row of source `sourceId` (never stored); undefined: cancelled or without a readable time. A declined
 * invitation is a row too (`meeting.response: 'declined'`): the person can still answer it anew.
 */
export function rowOf(source: { id: string; ownerId: string }, event: McpEvent, zone: string): CalendarEvent | undefined {
  const declined = event.attendees?.some((one) => one.self && one.responseStatus === 'declined') === true;
  const video = event.conferenceData?.videoEntryPoint?.uri ?? event.conferenceUrl;
  const occurrence = occurrenceOf({
    ...event,
    attendees: declined ? event.attendees?.map((one) => (one.self ? { ...one, responseStatus: 'needsAction' } : one)) : event.attendees,
    conferenceData: video ? { entryPoints: [{ entryPointType: 'video', uri: video }] } : undefined,
  }, zone);
  if (!occurrence) return undefined;
  return {
    ...occurrence,
    ...(declined ? { meeting: { ...occurrence.meeting, response: 'declined' as const } } : {}),
    id: entryId(source.id, event.id), ownerId: source.ownerId, kind: 'event', sourceId: source.id, setBy: 'sync', state: 'planned',
    createdBy: SYSTEM_ID, rev: 0, createdAt: 0, updatedAt: 0,
  };
}
