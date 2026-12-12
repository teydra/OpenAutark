// calendar.meeting on a Google calendar: through the agents' door (calendar/google-mcp.ts) and nothing else – never the
// sources' writer, which is the person's own sync client. An entry an agent may name is one the door just read
// ('g:<calendar>:<event>'); a change sends only the fields given; nothing is deleted (Google's server has no such tool).
// Owns: that route. Never: reads or writes the synced rows of a Google calendar.

import type { ToolContext, ToolOutput } from '../types.ts';
import { failure, json } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { CalendarSource } from '../../../shared/model/calendar.ts';
import { agentEntry } from '../../calendar/agent-view.ts';
import { turnOf } from '../../calendar/consent.ts';
import { entryId, eventLink, localTime, readEntryId, rowOf, type McpEvent } from '../../calendar/google-mcp-events.ts';
import type { EventFields, GoogleAgentDoor } from '../../calendar/google-mcp.ts';
import { firstMeetingUrl, withJoinLink } from '../../calendar/sources/ics.ts';
import { cannotMake, makes, NO_LINK, refused, SOMEONE_ELSES, timesOf, type LinkAsk, type MeetingArgs } from './calendar-shared.ts';

/** What calendar.meeting has checked already: the addresses and the join link asked for. */
export interface Checked { invited?: string[]; dropped?: string[]; online?: string; ask?: LinkAsk }

type Sources = NonNullable<ToolContext['services']['calendarSources']>;

const NO_DOOR = 'Agents cannot write into Google Calendar here: ask the person to add it there.';
export const NO_DELETE = 'Agents cannot delete in Google Calendar: ask the person to delete it there.';

/** Where a new entry goes: a Google calendar, or (by id, for the sources' writer) another one; undefined: the writer says. */
function targetOf(sources: Sources, ask: LinkAsk | undefined, named: string | undefined): { google: CalendarSource } | { other: string | undefined } {
  const list = sources.list(HUMAN_ID);
  if (named) {
    const source = list.find((one) => one.id === named);
    return source?.kind === 'google' ? { google: source } : { other: named };
  }
  let hidden: CalendarSource | undefined;
  for (const source of list) {
    if (source.kind === 'google') {
      if (ask === 'teams') continue;
      if (source.visible) return { google: source };
      hidden ??= source;
    } else if ('source' in sources.writer(HUMAN_ID, source.id) && (!ask || makes(source, ask))) return { other: source.id };
  }
  // A hidden Google calendar still goes through the door: the sources' writer would pick it and use the sync client.
  return hidden ? { google: hidden } : { other: undefined };
}

/** The entry as the agent reads it, with where it came from. */
function entry(source: CalendarSource, event: McpEvent, tz: string, origin: string) {
  const row = rowOf(source, event, tz);
  return { row, entry: row ? { ...agentEntry(row, undefined, tz), origin } : { id: entryId(source.id, event.id), origin } };
}

const done = (origin: string, value: Record<string, unknown>): ToolOutput => ({ ...json(value), origins: [origin] });

async function create(door: GoogleAgentDoor, source: CalendarSource, args: MeetingArgs, checked: Checked, tz: string, now: number, ctx: ToolContext): Promise<ToolOutput> {
  if (!args.title?.trim()) return failure('Give title.');
  if (!args.start?.trim()) return failure('Give start.');
  if (checked.ask === 'teams') return failure(cannotMake('teams', source.id));
  const times = timesOf(args, now, tz);
  if (typeof times === 'string') return failure(times);
  const link = checked.ask ? undefined : checked.online;
  const location = link ? withJoinLink({ location: args.where?.trim(), online: link }).location : args.where?.trim();
  const made = await door.create(turnOf(ctx), source.id, {
    summary: args.title.trim(), startTime: localTime(times.startAt, tz), endTime: localTime(times.endAt, tz), timeZone: tz,
    ...(times.allDay ? { allDay: true } : {}), ...(args.notes?.trim() ? { description: args.notes.trim() } : {}), ...(location ? { location } : {}),
    ...(checked.invited?.length ? { attendees: checked.invited } : {}), ...(checked.ask ? { addGoogleMeetUrl: true } : {}),
  }, ctx.signal);
  const after = entry(source, made.event, tz, made.origin);
  return done(made.origin, { ok: true, entry: after.entry, ...(checked.invited?.length ? { invited: checked.invited.length } : {}), ...(checked.ask && !after.row?.meeting?.joinUrl ? { note: NO_LINK } : {}) });
}

async function change(door: GoogleAgentDoor, source: CalendarSource, eventId: string, args: MeetingArgs, checked: Checked, tz: string, now: number, ctx: ToolContext): Promise<ToolOutput> {
  if (args.action === 'answer' && !args.answer) return failure('Give answer: accepted, tentative or declined.');
  if (args.action === 'change' && checked.ask === 'teams') return failure(cannotMake('teams', source.id));
  const turn = turnOf(ctx);
  const read = await door.event(turn, source.id, eventId, ctx.signal);
  const row = rowOf(source, read.event, tz);
  if (!row) return failure('This entry is cancelled or has no time. Read the calendar again with calendar.list.');
  const response = row.meeting?.response;
  if (args.action === 'answer') {
    if (response === 'organizer') return failure('The person organizes this one: change it (action change).');
    if (!response) return failure('There is no invitation to answer on this entry.');
    const answered = await door.respond(turn, source.id, eventId, args.answer!, args.comment?.trim() || undefined, ctx.signal);
    return done(answered.origin, { ok: true, entry: entry(source, answered.event, tz, answered.origin).entry });
  }
  if ((response && response !== 'organizer') || (!response && read.event.organizer && !read.event.organizer.self)) return failure(SOMEONE_ELSES);
  // The agents' server has no delete tool: the person cancels it there, one tap from the entry's link.
  if (args.action === 'cancel') {
    const link = eventLink(read.event);
    return { ...failure(link ? `${NO_DELETE} It is here: ${link}` : NO_DELETE), origins: [read.origin] };
  }
  const fields: EventFields & { invite?: string[]; remove?: string[] } = {};
  if (args.title?.trim()) fields.summary = args.title.trim();
  if (args.notes !== undefined) fields.description = args.notes.trim();
  const where = args.where?.trim();
  if (checked.online && !checked.ask) fields.location = withJoinLink({ location: where ?? row.meeting?.location, online: checked.online }).location;
  else if (where !== undefined) { // a new place keeps the join link the old one held
    const kept = firstMeetingUrl(row.meeting?.location);
    fields.location = kept ? withJoinLink({ location: where, online: kept }).location : where;
  }
  if (checked.ask && !row.meeting?.joinUrl) fields.addGoogleMeetUrl = true;
  if (args.start || args.end || args.minutes || args.allDay !== undefined) {
    const times = timesOf(args, now, tz, row);
    if (typeof times === 'string') return failure(times);
    Object.assign(fields, { startTime: localTime(times.startAt, tz), endTime: localTime(times.endAt, tz), allDay: times.allDay === true, timeZone: tz });
  }
  if (checked.invited?.length) fields.invite = checked.invited;
  if (checked.dropped?.length) fields.remove = checked.dropped;
  if (!Object.keys(fields).length) return failure('Nothing to change: give title, start, end, where, notes, with, without or online.');
  const changed = await door.update(turn, source.id, eventId, fields, ctx.signal);
  const after = entry(source, changed.event, tz, changed.origin);
  return done(changed.origin, { ok: true, entry: after.entry, ...(checked.invited?.length ? { invited: checked.invited.length } : {}), ...(checked.ask && !after.row?.meeting?.joinUrl ? { note: NO_LINK } : {}) });
}

/**
 * The call, when it is about a Google calendar; else what the sources' path needs: the calendar a new entry goes into
 * (`other`; undefined: let the writer choose or say why).
 */
export async function googleMeeting(args: MeetingArgs, checked: Checked, tz: string, now: number, ctx: ToolContext, sources: Sources): Promise<{ output: ToolOutput } | { other: string | undefined }> {
  let source: CalendarSource | undefined;
  let eventId = '';
  if (args.action === 'create') {
    const target = targetOf(sources, checked.ask, args.calendar);
    if ('other' in target) return target;
    source = target.google;
  } else {
    const id = args.id?.trim() ?? '';
    const ref = readEntryId(id);
    const google = sources.list(HUMAN_ID).filter((one) => one.kind === 'google');
    if (!ref) {
      const synced = id ? sources.row(id) : undefined;
      if (synced && google.some((one) => one.id === synced.sourceId)) return { output: failure('This is the id of a synced copy of a Google entry. Read it again with calendar.list and use that id.') };
      return { other: undefined };
    }
    source = google.find((one) => one.id === ref.sourceId);
    eventId = ref.eventId;
    if (!source) return { output: failure('No calendar entry with this id (calendar.list shows them).') };
  }
  const door = ctx.services.calendarAgents;
  if (!door) return { output: failure(NO_DOOR) };
  try {
    return { output: args.action === 'create' ? await create(door, source, args, checked, tz, now, ctx) : await change(door, source, eventId, args, checked, tz, now, ctx) };
  } catch (error) {
    // Google did not answer a write: it may or may not be made.
    if (error instanceof WorkforceError && error.details?.unsure === true) return { output: { ...failure(error.message), effect: { status: 'unknown' } } };
    return { output: refused(error) };
  }
}
