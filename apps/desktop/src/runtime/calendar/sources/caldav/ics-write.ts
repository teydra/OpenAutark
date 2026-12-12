// Writing an ICS entry for a CalDAV server (29.11.2026): a new VCALENDAR with one VEVENT from a meeting input (RFC 5545
// text escaping, 75-octet folding, CRLF), the line edits that change an existing entry in place (props replaced, SEQUENCE
// + 1, everything else kept as the server has it), the same for a series – one date of it (an override with its
// RECURRENCE-ID, or an EXDATE) or all of them (the master; a new time of day moves EXDATEs and RECURRENCE-IDs along) –
// and the person's answer on their ATTENDEE line. Pure text in, text out.
// Owns: these writers and the series check. Never: I/O, a clock or a zone of its own, or a change to a nested
// component (VALARM) of an entry.

import type { MeetingInput, MeetingReply } from '../../../../shared/model/calendar.ts';
import { addDays, wallOf } from '../../../../shared/text/when.ts';
import { movedWall } from '../edit.ts';
import { parseLine, readCalendar, unfold, type IcsProp } from '../ics-parse.ts';
import { occurrenceKey, parseIcsTime, zoneOf } from '../ics-time.ts';

const PRODID = '-//Autark//Calendar//EN';
const ADDRESS = /^[^\s<>"',;:\\@]+@[^\s<>"',;:\\@]+$/;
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

/** The addresses worth inviting: valid, lowercase, once, not the organizer. */
function addresses(list: readonly string[] | undefined, me?: string): string[] {
  return [...new Set((list ?? []).map((value) => value.trim().replace(/^mailto:/i, '').toLowerCase()).filter((value) => ADDRESS.test(value) && value.length <= 254 && value !== me))];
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

/** Whether the entry is a series with its master: a VEVENT with an RRULE or RDATE (a lone exception is an entry of its own). */
export function isSeries(text: string): boolean {
  return unfold(text).some((line) => /^(?:RRULE|RDATE)[;:]/i.test(line));
}

/** The text's lines, each VEVENT (with what is nested in it) as one block. */
type Segment = string | { event: string[] };

function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let block: string[] | undefined;
  let depth = 0;
  for (const line of unfold(text)) {
    if (!line) continue;
    if (!block) {
      if (/^BEGIN:VEVENT\s*$/i.test(line)) block = [line]; else out.push(line);
      continue;
    }
    block.push(line);
    if (/^BEGIN:/i.test(line)) depth++;
    else if (/^END:/i.test(line)) { if (depth === 0) { out.push({ event: block }); block = undefined; } else depth--; }
  }
  if (block) out.push(...block);
  return out;
}

const textOf = (parts: readonly Segment[]) => join(parts.flatMap((part) => (typeof part === 'string' ? [part] : part.event)));

/** A VEVENT's own property line `name` (not one of a VALARM in it). */
function own(event: readonly string[], name: string): string | undefined {
  let depth = 0;
  for (const line of event.slice(1, -1)) {
    if (/^BEGIN:/i.test(line)) depth++;
    else if (/^END:/i.test(line)) depth--;
    else if (depth === 0 && /^[^;:]*/.exec(line)![0].toUpperCase() === name) return line;
  }
  return undefined;
}

const patched = (event: readonly string[], patch: EventPatch, now: number, zone: string, me?: string): string[] =>
  unfold(rewriteEvent(join(event), patch, now, zone, me)).filter(Boolean);

/** What only the master carries: not copied onto the override of one date. */
const MASTER_ONLY = /^(?:RRULE|RDATE|EXDATE|EXRULE|DTSTART|DTEND|DURATION|SEQUENCE)[;:]/i;

/** Which date of the series a VEVENT replaces (undefined: it is the master). */
function replaces(event: readonly string[], zone: string): string | undefined {
  const line = own(event, 'RECURRENCE-ID');
  const prop = line ? parseLine(line) : undefined;
  const time = prop ? parseIcsTime(prop.value, prop.params, zone) : undefined;
  return time ? occurrenceKey(time) : undefined;
}

const compactWall = (at: number, zone: string) => {
  const { date, minutes } = wallOf(at, zone);
  return `${date.replace(/-/g, '')}T${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}00`;
};

/** `name` for the date `key` of a series, written the way the master writes its DTSTART (date, UTC, a zone or floating). */
function onSeries(name: string, master: readonly string[], key: string, zone: string): string {
  if (key.length === 8) return `${name};VALUE=DATE:${key}`;
  const start = parseLine(own(master, 'DTSTART') ?? '');
  if (!start || /Z$/.test(start.value.trim())) return `${name}:${key}`;
  const at = Date.parse(`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T${key.slice(9, 11)}:${key.slice(11, 13)}:${key.slice(13, 15)}Z`);
  const tzid = start.params.TZID;
  return `${name}${tzid ? `;${param('TZID', tzid)}` : ''}:${compactWall(at, zoneOf(tzid, zone))}`;
}

function parsed(text: string, zone: string): { parts: Segment[]; master: { event: string[] }; zone: string } | undefined {
  const parts = segments(text);
  const master = parts.find((part): part is { event: string[] } => typeof part !== 'string' && !own(part.event, 'RECURRENCE-ID'));
  return master ? { parts, master, zone: readCalendar(text, zone).zone } : undefined;
}

/** The series without its date `key`: an EXDATE on the master, and the override of that date gone. */
export function excludeDate(text: string, key: string, now: number, zone: string): string | undefined {
  const series = parsed(text, zone);
  if (!series) return undefined;
  const { parts, master } = series;
  const exdate = onSeries('EXDATE', master.event, key, series.zone);
  const kept = parts.filter((part) => typeof part === 'string' || part === master || replaces(part.event, series.zone) !== key);
  const next = patched(master.event, {}, now, zone);
  next.splice(next.length - 1, 0, exdate);
  return textOf(kept.map((part) => (part === master ? { event: next } : part)));
}

/**
 * The series with its date `key` changed: that date's override (made from the master when it has none) gets the patch.
 * `date`: when the date is now.
 */
export function changeDate(text: string, key: string, date: { startAt: number; endAt: number; allDay?: boolean }, patch: EventPatch, now: number, zone: string, me?: string): string | undefined {
  const series = parsed(text, zone);
  if (!series) return undefined;
  const { parts, master } = series;
  const at = parts.findIndex((part) => typeof part !== 'string' && part !== master && replaces(part.event, series.zone) === key);
  if (at >= 0) return textOf(parts.map((part, i) => (i === at ? { event: patched((part as { event: string[] }).event, patch, now, zone, me) } : part)));
  let depth = 0;
  const copy = master.event.filter((line) => {
    if (/^BEGIN:/i.test(line) && !/^BEGIN:VEVENT/i.test(line)) depth++;
    else if (/^END:/i.test(line) && !/^END:VEVENT/i.test(line)) { depth--; return true; }
    return depth > 0 || !MASTER_ONLY.test(line);
  });
  copy.splice(1, 0, onSeries('RECURRENCE-ID', master.event, key, series.zone), ...timeLines(date.startAt, date.endAt, date.allDay, zone));
  const override = { event: patched(copy, patch, now, zone, me) };
  const after = parts.indexOf(master) + 1;
  return textOf([...parts.slice(0, after), override, ...parts.slice(after)]);
}

/** How a whole series moves: its time of day by `minutes`, and how long each date now is. */
export interface SeriesMove { minutes: number; length: number; days: number }

/** The master with its own start moved and its new length, its EXDATEs, RDATEs and UNTIL moved along; in its own time form. */
function movedMaster(event: readonly string[], move: SeriesMove): string[] {
  const start = parseLine(own(event, 'DTSTART') ?? '');
  if (!start) return [...event];
  const value = start.value.trim();
  const allDay = value.length === 8;
  const first = allDay ? value : movedWall(value, move.minutes);
  const end = allDay
    ? addDays(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`, move.days).replace(/-/g, '')
    : movedWall(first, Math.max(1, Math.round(move.length / 60_000)));
  const shift = (line: string) => line.replace(/\d{8}T\d{6}Z?/g, (time) => movedWall(time, move.minutes));
  let depth = 0;
  return event.flatMap((line, i) => {
    if (i > 0 && /^BEGIN:/i.test(line)) depth++;
    else if (/^END:/i.test(line) && i < event.length - 1) { depth--; return [line]; }
    if (depth > 0) return [line];
    const name = /^[^;:]*/.exec(line)![0].toUpperCase();
    const head = line.slice(0, line.length - (/:([^:]*)$/.exec(line)?.[1].length ?? 0));
    if (name === 'DTSTART') return [`${head}${first}`, `${head.replace(/^DTSTART/i, 'DTEND')}${end}`];
    if (name === 'DTEND' || name === 'DURATION') return [];
    if (name === 'EXDATE' || name === 'RDATE') return [shift(line)];
    if (name === 'RRULE') return [line.replace(/(UNTIL=)(\d{8}T\d{6}Z?)/i, (_, key, time) => `${key}${movedWall(time, move.minutes)}`)];
    return [line];
  });
}

/** The series with the patch on every date (master and overrides); `move`: a new time of day or length of the whole series. */
export function changeSeries(text: string, patch: EventPatch, move: SeriesMove | undefined, now: number, zone: string, me?: string): string | undefined {
  const series = parsed(text, zone);
  if (!series) return undefined;
  const { parts, master } = series;
  return textOf(parts.map((part) => {
    if (typeof part === 'string') return part;
    const event = patched(part.event, patch, now, zone, me);
    if (!move) return { event };
    if (part === master) return { event: movedMaster(event, move) };
    // an exception keeps its own time; which date it stands for moves with the series
    return { event: event.map((line) => (/^RECURRENCE-ID[;:]/i.test(line) ? line.replace(/\d{8}T\d{6}Z?/g, (time) => movedWall(time, move.minutes)) : line)) };
  }));
}

/** What `rewriteEvent` changes: an undefined field stays as it is; '' clears a text; the times change together (startAt and endAt). */
export type EventPatch = Partial<Pick<MeetingInput, 'title' | 'startAt' | 'endAt' | 'allDay' | 'notes' | 'location' | 'attendees'>>;

/**
 * The first VEVENT of `text` with the patched props replaced, SEQUENCE + 1 and DTSTAMP now; UID and every other line are kept.
 * Attendees: those still listed keep their answers, new ones are invited, the others are dropped (needs `me` for a new ORGANIZER).
 */
export function rewriteEvent(text: string, patch: EventPatch, now: number, zone = 'UTC', me?: string): string {
  const parts = scope(text);
  if (!parts) return text;
  const replace = new Set<string>(['DTSTAMP', 'SEQUENCE']);
  const add: string[] = [];
  const text1 = (name: string, value: string | undefined) => { if (value === undefined) return; replace.add(name); if (value) add.push(`${name}:${escapeText(value)}`); };
  text1('SUMMARY', patch.title);
  text1('DESCRIPTION', patch.notes);
  text1('LOCATION', patch.location);
  if (patch.startAt !== undefined && patch.endAt !== undefined) {
    for (const name of ['DTSTART', 'DTEND', 'DURATION']) replace.add(name);
    add.push(...timeLines(patch.startAt, patch.endAt, patch.allDay, zone));
  }
  const sequence = Number(/^SEQUENCE[^:]*:\s*(\d+)/im.exec(parts.event.filter((item) => item.top).map((item) => item.line).join('\n'))?.[1] ?? 0);
  add.push(`SEQUENCE:${sequence + 1}`, `DTSTAMP:${stamp(now)}`);
  let kept = parts.event;
  if (patch.attendees) {
    const wanted = new Set(addresses(patch.attendees, me));
    const have = new Set<string>();
    kept = kept.filter((item) => {
      if (!item.top || item.name !== 'ATTENDEE') return true;
      const address = mailtoOf(item.line);
      if (address && address === me) return true; // the organizer's own line stays
      if (address && wanted.has(address)) { have.add(address); return true; }
      return false;
    });
    const fresh = [...wanted].filter((address) => !have.has(address));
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
