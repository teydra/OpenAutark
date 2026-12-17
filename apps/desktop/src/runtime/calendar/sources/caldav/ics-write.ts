// Writing an ICS entry for a CalDAV server (29.11.2026): a new VCALENDAR with one VEVENT from a meeting input (RFC 5545
// text escaping, 75-octet folding, CRLF), the line edits that change an existing entry in place (props replaced, SEQUENCE
// + 1, everything else kept as the server has it) and the person's answer on their ATTENDEE line. Pure text in, text out.
// Owns: these three writers and the series check. Never: I/O, a clock or a zone of its own, or a change to a nested
// component (VALARM) of an entry.

import { firstMeetingUrl, isMeetingUrl, meetingOf, withJoinLink } from '../ics.ts';
import { readCalendar } from '../ics-parse.ts';
import { isOnlineUrl, type MeetingInput, type MeetingReply } from '../../../../shared/model/calendar.ts';
import { addDays, wallOf } from '../../../../shared/text/when.ts';
import { parseLine, unfold, type IcsProp } from '../ics-parse.ts';
import { WorkforceError } from '../../../../shared/errors.ts';

const PRODID = '-//Autark//Calendar//EN';
const ADDRESS = /^[^\s<>",;:\\@]+@[^\s<>",;:\\@]+$/;
const PARTSTAT: Record<MeetingReply, string> = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' };

/** TEXT escaping: backslash, semicolon, comma, line breaks. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n');
}

/** One content line folded at 75 octets (UTF-8 characters are never split), continuation lines start with a space. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let size = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    if (size + bytes > limit) { out.push(current); current = ' '; size = 1; limit = 75; }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n');
}

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');

/** The addresses to invite: lowercase, once, not the organizer; one this entry cannot carry refuses the write. */
function addresses(list: readonly string[] | undefined, me?: string): string[] {
  const out = [...new Set((list ?? []).map((value) => value.trim().replace(/^mailto:/i, '').toLowerCase()).filter((value) => value !== me))];
  const wrong = out.find((value) => !ADDRESS.test(value) || value.length > 254);
  if (wrong !== undefined) throw new WorkforceError('bad_request', `"${wrong.slice(0, 80)}" cannot be invited through this calendar. Nothing was sent.`);
  return out;
}

const attendeeLine = (address: string) => `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${address}`;

/** DTSTART and DTEND lines: UTC instants, or dates in `zone` for an all-day entry (DTEND is the exclusive next day). */
function timeLines(startAt: number, endAt: number, allDay: boolean | undefined, zone: string): string[] {
  if (!allDay) return [`DTSTART:${stamp(startAt)}`, `DTEND:${stamp(endAt > startAt ? endAt : startAt + 3_600_000)}`];
  const first = wallOf(startAt, zone).date;
  const last = wallOf(endAt, zone).date;
  const compact = (date: string) => date.replace(/-/g, '');
  return [`DTSTART;VALUE=DATE:${compact(first)}`, `DTEND;VALUE=DATE:${compact(last > first ? last : addDays(first, 1))}`];
}

/** A new VCALENDAR with one VEVENT. `me` is the organizer when attendees are invited. */
export function buildEvent(input: MeetingInput, uid: string, me: string | undefined, zone: string, now: number): string {
  const invited = me ? addresses(input.attendees, me) : [];
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${PRODID}`, 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${stamp(now)}`, ...timeLines(input.startAt, input.endAt, input.allDay, zone), 'SEQUENCE:0',
    `SUMMARY:${escapeText(input.title)}`,
    ...(input.notes ? [`DESCRIPTION:${escapeText(input.notes)}`] : []),
    ...(input.location ? [`LOCATION:${escapeText(input.location)}`] : []),
    ...(invited.length && me ? [`ORGANIZER:mailto:${me}`, ...invited.map(attendeeLine)] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** The unfolded content lines with their names and whether each sits directly in the first VEVENT (not in a VALARM). */
interface Scoped { line: string; name: string; top: boolean }

function scope(text: string): { before: string[]; event: Scoped[]; after: string[] } | undefined {
  const lines = unfold(text);
  const begin = lines.findIndex((line) => /^BEGIN:VEVENT\s*$/i.test(line));
  if (begin < 0) return undefined;
  let depth = 0;
  let end = -1;
  const event: Scoped[] = [];
  for (let i = begin + 1; i < lines.length; i++) {
    const name = /^[^;:]*/.exec(lines[i])![0].toUpperCase();
    if (name === 'BEGIN') depth++;
    else if (name === 'END') { if (depth === 0) { end = i; break; } depth--; }
    event.push({ line: lines[i], name, top: depth === 0 && name !== 'BEGIN' && name !== 'END' });
  }
  if (end < 0) return undefined;
  return { before: lines.slice(0, begin + 1), event, after: lines.slice(end) };
}

const join = (lines: readonly string[]) => `${lines.map(foldLine).join('\r\n')}\r\n`;

/** Whether the entry is (part of) a series: an RRULE, RDATE or RECURRENCE-ID on a VEVENT (a VTIMEZONE has rules of its own). */
export function isSeries(text: string): boolean {
  let inEvent = false;
  return unfold(text).some((line) => {
    if (/^(?:BEGIN|END):VEVENT\s*$/i.test(line)) inEvent = /^BEGIN/i.test(line);
    return inEvent && /^(?:RRULE|RDATE|RECURRENCE-ID)[;:]/i.test(line);
  });
}

/** What `rewriteEvent` changes: an undefined field stays as it is; '' clears a text; the times change together (startAt and endAt). */
export type EventPatch = Partial<Pick<MeetingInput, 'title' | 'startAt' | 'endAt' | 'allDay' | 'notes' | 'location' | 'attendees' | 'online'>>;

/**
 * The first VEVENT of `text` with the patched props replaced, SEQUENCE + 1 and DTSTAMP now; UID and every other line are kept.
 * The patch comes from the row, a capped reading copy, so what it only repeats of that copy stays whole. Attendees: those
 * the row showed and the patch leaves out are dropped, new ones are invited (needs `me` for a new ORGANIZER).
 */
export function rewriteEvent(text: string, patch: EventPatch, now: number, zone = 'UTC', me?: string): string {
  const parts = scope(text);
  if (!parts) return text;
  const replace = new Set<string>(['DTSTAMP', 'SEQUENCE']);
  const add: string[] = [];
  const text1 = (name: string, value: string | undefined) => { if (value === undefined) return; replace.add(name); if (value) add.push(`${name}:${escapeText(value)}`); };
  text1('SUMMARY', patch.title);
  text1('DESCRIPTION', patch.notes);
  const event = readCalendar(text, zone).events[0];
  const shown = (event && meetingOf(event, undefined).meeting) || {};
  const online = isOnlineUrl(patch.online) ? patch.online : undefined;
  const place = shown.location?.trim();
  const samePlace = patch.location === withJoinLink({ location: place, online }).location;
  text1('LOCATION', samePlace ? online && withJoinLink({ location: event?.location, online }).location : patch.location);
  // A changed link (a new place only takes the old one along) must be the one a read finds: what outranks the place goes.
  if (online && online !== shown.joinUrl && (samePlace || online !== firstMeetingUrl(place))) {
    if (event?.conference.some((link) => /^https:/i.test(link))) throw new WorkforceError('bad_request', 'This meeting link belongs to the calendar service and cannot be replaced here; change it in the calendar app.');
    if (event?.url && isMeetingUrl(event.url)) replace.add('URL');
  }
  if (patch.startAt !== undefined && patch.endAt !== undefined) {
    for (const name of ['DTSTART', 'DTEND', 'DURATION']) replace.add(name);
    add.push(...timeLines(patch.startAt, patch.endAt, patch.allDay, zone));
  }
  const sequence = Number(/^SEQUENCE[^:]*:\s*(\d+)/im.exec(parts.event.filter((item) => item.top).map((item) => item.line).join('\n'))?.[1] ?? 0);
  add.push(`SEQUENCE:${sequence + 1}`, `DTSTAMP:${stamp(now)}`);
  let kept = parts.event;
  if (patch.attendees) {
    const gone = new Set(shown.attendees?.filter((address) => address !== me && !patch.attendees!.includes(address))); // the organizer's own line stays
    const have = new Set<string>();
    kept = kept.filter((item) => {
      if (!item.top || item.name !== 'ATTENDEE') return true;
      const address = mailtoOf(item.line) ?? '';
      have.add(address);
      return !gone.has(address);
    });
    const fresh = addresses(patch.attendees.filter((address) => !have.has(address)), me);
    if (fresh.length && me && !kept.some((item) => item.top && item.name === 'ORGANIZER')) add.push(`ORGANIZER:mailto:${me}`);
    if (me) add.push(...fresh.map(attendeeLine));
  }
  const rest = kept.filter((item) => !(item.top && replace.has(item.name))).map((item) => item.line);
  return join([...parts.before, ...rest, ...add, ...parts.after]);
}

function mailtoOf(line: string): string | undefined {
  const prop = parseLine(line);
  const m = prop && /^mailto:\s*([^\s?]+)/i.exec(prop.value.trim());
  return m ? m[1].toLowerCase() : undefined;
}

const param = (key: string, value: string) => `${key}=${/[;:,]/.test(value) ? `"${value}"` : value}`;

/** `text` with the PARTSTAT of the ATTENDEE `address` (every VEVENT of it) set to the answer and RSVP dropped; undefined when it has no such attendee. */
export function setPartstat(text: string, address: string, answer: MeetingReply): string | undefined {
  const target = address.trim().toLowerCase();
  let depth = 0;
  let inEvent = false;
  let found = false;
  const out = unfold(text).map((line) => {
    const name = /^[^;:]*/.exec(line)![0].toUpperCase();
    const value = /^[^:]*:(.*)$/.exec(line)?.[1]?.trim().toLowerCase() ?? '';
    if (name === 'BEGIN') { if (inEvent) depth++; else if (/^vevent$/.test(value)) inEvent = true; return line; }
    if (name === 'END') { if (inEvent && depth === 0) inEvent = false; else if (depth > 0) depth--; return line; }
    if (!inEvent || depth !== 0 || name !== 'ATTENDEE' || mailtoOf(line) !== target) return line;
    const prop = parseLine(line) as IcsProp;
    found = true;
    const params: Record<string, string> = { ...prop.params, PARTSTAT: PARTSTAT[answer] };
    delete params.RSVP;
    return `${[prop.name, ...Object.entries(params).map(([key, v]) => param(key, v))].join(';')}:${prop.value}`;
  });
  return found ? join(out) : undefined;
}
