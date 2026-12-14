// Calendar tools for agents (Quests round 20.11.2026; 29.11.2026: three, every kind of calendar). calendar.list reads the
// person's days – appointments from their connected calendars (untrusted data, marked like web results, with place, join
// link, organizer, invited addresses and the person's answer – calendar/agent-view.ts), their to-dos with a time, and with
// `minutes` the free gaps of that length within working hours, per day –; with `who` (B-078 D20: colleagues per_…,
// 'owner' on an employee's PC, rooms room:…, outside people by e-mail address, calendar/members.ts) the busy times and the
// gaps they share; titles go only to the one person who alone reads the turn (calendar/team.ts). calendar.meeting writes
// into the person's connected calendar (Outlook/Microsoft 365, Google, iCloud and other CalDAV): creates an appointment or
// meeting (the calendar sends the invitations and makes the Teams/Meet link), changes or cancels one the person
// organizes, answers an invitation. The person's own work block stays a to-do with a time (tasks.add), moved or removed
// with tasks.update. calendar.connect lists, adds, syncs or removes connected calendars (ICS, Google, Microsoft, CalDAV).
// Times in the person's zone (tools/builtin/util.ts parseWhen).
// Owns: these tool definitions. Never: touches the calendar's rows or an outside calendar itself (the sources service does),
// shows a password or an address of a calendar.

import type { ToolContext, ToolDef, ToolOutput } from '../types.ts';
import { WHEN_PROPERTY, failure, json } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { DEFAULT_MINUTES, isLocalDate, LOCAL_SOURCE_ID, MEETING_LIMITS, MEETING_REPLIES, type CalendarEvent, type CalendarSource, type MeetingInput, type MeetingKind, type MeetingReply } from '../../../shared/model/calendar.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
import '../../contracts/calendar.ts';
import { AGENT_GOOGLE_CHANGE, agentGoogleState, agentEntry, agentMayRead, agentMaySource, agentMustNotChange, agentRows, agentSource, spanText, turnPerson, UNTRUSTED_NOTE } from '../../calendar/agent-view.ts';
import { addressOf, resolveMember, roomId, rooms, whoList, type Member } from '../../calendar/members.ts';
import { freeTogether, membersBusy } from '../../calendar/team.ts';
import { clockText, fullDateTime, profileZone } from '../../context/time.ts';
import { GOOGLE_ICS_WAY } from '../../calendar/sources/google.ts';
import { firstMeetingUrl, isMeetingUrl } from '../../calendar/sources/ics.ts';
import { MICROSOFT_ICS_WAY } from '../../calendar/sources/microsoft/index.ts';
import { authorName, clip, defineTool, internal, parseWhen, readChat } from './util.ts';

const DAY = 24 * 60 * 60_000;
const MAX_LIST_DAYS = 31;
const MAX_GAP_DAYS = 7;
const MAX_FREE = 8;
const SIGN_IN_NOTE = 'I send this link to the person; the calendar appears once they confirm.';
const HANDLE_ONLY = /^secret:\/\/([A-Za-z0-9_-]{1,128})$/;
const WHO = {
  anyOf: [{ type: 'string', minLength: 1, maxLength: 100 }, { type: 'array', items: { type: 'string', minLength: 1, maxLength: 100 }, minItems: 1, maxItems: 12 }],
  description: '"human" (the person, default), a colleague\'s per_… id, "owner" (on an employee\'s PC: the CEO), a room:… id or an outside person\'s e-mail address (busy times only, when the person\'s Outlook / Microsoft 365 calendar can tell); one or a list.',
};

/** The members `who` names (default: the person), or why not. */
function membersOf(ctx: ToolContext, who: unknown): Member[] | ToolOutput {
  const ids = who === undefined ? [HUMAN_ID] : whoList(who);
  if (typeof ids === 'string') return failure(ids);
  return ids.map((id) => resolveMember(ctx.services, id, (person) => authorName(ctx, person)));
}

const isOutput = (value: unknown): value is ToolOutput => typeof value === 'object' && value !== null && 'content' in value;

/** A refusal of the service as a tool result (its message is meant for the agent). */
function refused(error: unknown): ToolOutput {
  if (error instanceof WorkforceError && ['conflict', 'bad_request', 'not_found', 'unavailable', 'forbidden'].includes(error.code)) return failure(error.message);
  throw error;
}

/** [from, to) the call names: from its start of day (default today), to the end of a bare date (default the day after from). */
function rangeOf(args: { from?: string; to?: string }, now: number, tz: string): { from: number; to: number } | string {
  const from = args.from?.trim() ? parseWhen(args.from, now, tz) : wallTime(wallOf(now, tz).date, 0, tz);
  if (from === undefined) return `I cannot read from "${clip(args.from ?? '', 60)}".`;
  const end = args.to?.trim();
  const to = !end ? wallTime(addDays(wallOf(from, tz).date, 2), 0, tz) : isLocalDate(end) ? wallTime(addDays(end, 1), 0, tz) : parseWhen(end, now, tz);
  if (to === undefined || to <= from) return 'Give to as a time after from.';
  if (to - from > MAX_LIST_DAYS * DAY) return `Read at most ${MAX_LIST_DAYS} days at once.`;
  return { from, to };
}

/** The free gaps of `minutes` on each day of the range (up to MAX_GAP_DAYS), for everyone named together. */
async function gapsOf(ctx: ToolContext, members: Member[], range: { from: number; to: number }, minutes: number, tz: string) {
  const now = ctx.services.clock.now();
  const days: Array<{ date: string; free: Array<{ start: string; end: string; when: string }> }> = [];
  const unreachable = new Map<string, string>();
  for (let date = wallOf(range.from, tz).date; wallTime(date, 0, tz) < range.to && days.length < MAX_GAP_DAYS; date = addDays(date, 1)) {
    const found = await freeTogether(ctx.services, members, date, minutes, now, tz, ctx.signal);
    found.unreachable.forEach((member) => unreachable.set(member.name, member.why));
    days.push({ date, free: found.free.slice(0, MAX_FREE).map((gap) => ({ start: new Date(gap.startAt).toISOString(), end: new Date(gap.endAt).toISOString(), when: spanText(gap.startAt, gap.endAt, tz) })) });
  }
  return { free: days, ...(unreachable.size ? { unreachable: [...unreachable].map(([name, why]) => `${name}: ${why}`) } : {}) };
}

const listCalendar = defineTool<{ from?: string; to?: string; who?: string | string[]; minutes?: number }>({
  name: 'calendar.list',
  description: "Reads the person's days: appointments from their connected calendars, to-dos with a time, and the free gaps of a given length.",
  inputSchema: {
    type: 'object',
    properties: {
      from: { ...WHEN_PROPERTY, description: `Default today's start. ${String(WHEN_PROPERTY.description)}` },
      to: { ...WHEN_PROPERTY, description: 'A bare date means its end; default the end of the day after from.' },
      who: WHO,
      minutes: { type: 'integer', minimum: 5, maximum: 720, description: 'The free gaps of this length within working hours, per day (for several people: the ones they share).' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: () => internal('Read the calendar'),
  async run(args, ctx) {
    const calendar = ctx.services.calendar;
    if (!calendar) return failure('The calendar is not available.');
    const tz = profileZone(ctx.services);
    const range = rangeOf(args, ctx.services.clock.now(), tz);
    if (typeof range === 'string') return failure(range);
    const members = membersOf(ctx, args.who);
    if (isOutput(members)) return members;
    const behind = await ctx.services.calendarSources?.freshen(members.flatMap((member) => (member.where === 'here' ? [member.ownerId] : [])));
    const stale = behind ? { stale: staleText(behind.since, ctx.services.clock.now(), tz) } : {};
    const gaps = args.minutes ? await gapsOf(ctx, members, range, args.minutes, tz) : {};
    const span = { tz, from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString() };
    const only = members.length === 1 ? members[0] : undefined;
    if (!only || only.where !== 'here' || only.ownerId !== turnPerson(ctx.services.db, readChat(ctx))) {
      const busy = await membersBusy(ctx.services, members, range.from, range.to, tz, ctx.signal);
      return json({ ...span, members: busy, ...gaps, note: 'Busy times: I read titles only of the person whose calendar it is, in a turn only they read.', ...stale });
    }
    const list = calendar.list(only.ownerId, range.from, range.to);
    const entries = agentRows(ctx.services.db, list.events).map((row) => {
      const task = row.taskId ? ctx.services.tasks.get(row.taskId) : undefined;
      return agentEntry(row, task, list.tz);
    });
    const untrusted = entries.some((entry) => entry.source === 'connected');
    return json({ ...span, tz: list.tz, entries, ...gaps, ...(untrusted ? { note: UNTRUSTED_NOTE } : {}),
      ...(list.staleSources.some((sourceId) => agentMaySource(ctx.services.db, sourceId)) ? { stale: 'A connected calendar was not synced for over a day; it may miss appointments.' } : {}), ...stale });
  },
});

/** Said when a connected calendar could not be read just now (calendar.list). */
function staleText(since: number | undefined, now: number, tz: string): string {
  if (since === undefined) return 'A connected calendar was not read yet; its appointments may be missing (calendar.connect list says why).';
  const at = wallOf(since, tz).date === wallOf(now, tz).date ? clockText(since, tz) : fullDateTime(since, tz);
  return `A connected calendar could not be read just now: its entries may be from ${at} (calendar.connect list says why).`;
}

/**
 * The person's connected calendars (ICS addresses, Google, Microsoft, CalDAV), set up by the agent: list them, add an ICS
 * address (Google's "secret address in iCal format" works too), remove one, sync now, start the Google or Microsoft
 * sign-in – its link goes to the person, who confirms in the browser –, or connect a CalDAV account with an app password
 * that comes as a secret:// handle (resolved here, never shown, never in a result or the action's summary) – an ICS address may
 * come as one too (06.12.2026). Never shows an
 * address or token. 'google' / 'microsoft' without a client of their own answer with the ICS way (GOOGLE_ICS_WAY,
 * MICROSOFT_ICS_WAY).
 */
const connectCalendar = defineTool<{ action: 'list' | 'add_ics' | 'remove' | 'sync' | 'google' | 'microsoft' | 'caldav' | 'writer'; pc?: string; cutOff?: boolean; url?: string; label?: string; sourceId?: string; room?: string; address?: string; password?: string; server?: string; user?: string }>({
  name: 'calendar.connect',
  description: "Lists, adds, syncs or removes the person's and the rooms' connected calendars; once added, a calendar shows on the Tasks page and calendar.list reads it (calendar.meeting writes into the ones that can). Which way: Outlook.com / Microsoft 365 / Teams – 'microsoft' (a sign-in link for the person), else the calendar's published ICS address; iCloud (an app-specific password from appleid.apple.com), Fastmail, Nextcloud, GMX, web.de, Posteo, mailbox.org – 'caldav'; Google – 'google' (a sign-in link) when this app has the person's own Google client, else the secret address in iCal format (Google Calendar › Settings › the calendar › Integrate calendar), which I read where that Google account is signed in – the person's pane or their Chrome; anything else – add_ics with its https ICS address (read only).",
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'add_ics', 'remove', 'sync', 'google', 'microsoft', 'caldav', 'writer'], description: "writer: which of the person's PCs writes to a Google calendar (sourceId; without pc it shows who writes and why this PC may not; with pc it chooses that PC – every PC of the person must be on; when a PC that wrote before is not linked any more, cutOff must be true, and only once the person removed Autark's access in the Google account at myaccount.google.com/permissions or confirmed that PC is wiped; removing Autark's access also ends the new writer's sign-in, so the new writer PC must connect Google again before it writes – same Google account, so nothing else changes). list (also room ids and, per calendar, meetingKinds: the links it makes – meet, teams; microsoft/google: configured, connected), add_ics, remove, sync, google or microsoft: a sign-in link for the person when this app can sign in there (list shows configured), or caldav: connect an account by address and app password." },
      url: { type: 'string', maxLength: 2000, description: "An https ICS address – Google's secret iCal address and Outlook's published one work –, or a secret://<id> handle that holds it." },
      label: { type: 'string', maxLength: 80 }, sourceId: { type: 'string', maxLength: 100, description: 'For remove or sync; sync without it: all.' },
      room: { type: 'string', minLength: 1, maxLength: 80, description: 'The room it belongs to.' },
      address: { type: 'string', maxLength: 254, description: "caldav: the account's e-mail address (or its login name when server is given)." },
      password: { type: 'string', maxLength: 200, description: "caldav: the app password as a secret://<id> handle only – the person (or secrets.save) stores it first; never the password itself." },
      server: { type: 'string', maxLength: 300, description: "caldav: the server when the address does not tell it (Nextcloud: https://cloud.example.com)." },
      user: { type: 'string', maxLength: 254, description: 'caldav: the login name when it is not the address.' },
      pc: { type: 'string', maxLength: 100, description: "writer: the PC that writes to Google – its name, or 'this' for the PC this runs on." },
      cutOff: { type: 'boolean', description: "writer: true only when the person said that a PC that wrote before and is not linked any more is cut off – Autark's access removed at myaccount.google.com/permissions, or that PC wiped." },
    },
    required: ['action'], additionalProperties: false,
  },
  category: 'write_local',
  needs: { gate: 'accounts' },
  hideArgs: ['url'], // a calendar's address is a secret: the journal never shows it
  describe: (args) => ({ summary: `Connected calendars: ${args.action}${args.label ? ` "${clip(args.label, 60)}"` : ''}`, reversible: true, external: args.action !== 'list' }),
  async run(args, ctx) {
    const sources = ctx.services.calendarSources;
    if (!sources) return failure('Connected calendars are not available.');
    const shown = (list: readonly CalendarSource[]) =>
      list.map((source) => agentSource(source)).map(({ id, kind, label, status, visible, writable, meetingKinds, lastSyncAt, error }) => ({ id, kind, label, status, visible, ...(status !== undefined ? { writable: writable === true } : {}), ...(meetingKinds?.length ? { meetingKinds } : {}), ...(lastSyncAt ? { lastSync: new Date(lastSyncAt).toISOString() } : {}), ...(error ? { error } : {}) }));
    try {
      switch (args.action) {
        case 'list': {
          const known = rooms(ctx.services.db).map((room) => ({ id: room.id, name: room.name, sources: shown(sources.list(room.id)) }));
          return json({ sources: shown(sources.list(HUMAN_ID)), ...(known.length ? { rooms: known } : {}), google: agentGoogleState(sources.google()), microsoft: sources.microsoft() });
        }
        case 'add_ics': {
          if (!args.url?.trim()) return failure('Give url: the calendar\'s https ICS address.');
          const room = args.room === undefined ? undefined : roomId(args.room);
          if (args.room !== undefined && !room) return failure('Give room as a name with letters or digits ("Meeting room 2").');
          // 06.12.2026 (feedback): a secret://<id> handle (Google's secret iCal address as the catalog keeps it) is resolved
          // here, only for the service, which keeps the address in its own vault entry – never in a result or a log.
          const handle = HANDLE_ONLY.exec(args.url.trim());
          const url = handle ? (await ctx.services.secrets.use(handle[1], ctx.agent.id)).trim() : args.url.trim();
          const input = { url, ...(args.label || args.room ? { label: args.label || args.room!.trim() } : {}), ...(room ? { room } : {}) };
          const source = await sources.addIcs(input, HUMAN_ID);
          return json({ ok: true, source: shown([source])[0], ...(room ? { room, note: 'Rooms are read-only ICS calendars here.' } : {}) });
        }
        case 'remove':
          if (!args.sourceId) return failure('Give sourceId (action "list" shows them).');
          if (agentMustNotChange(ctx.services.db, args.sourceId)) return failure(AGENT_GOOGLE_CHANGE); // a Google calendar is the person's own to remove
          await sources.remove(args.sourceId, HUMAN_ID);
          return json({ ok: true });
        case 'sync': return json({ ok: true, sources: shown(await sources.sync(args.sourceId, 'agent')) });
        case 'google':
          if (!sources.google().configured) return failure(`${GOOGLE_ICS_WAY} add_ics takes it.`);
          return json({ ok: true, link: (await sources.connectGoogle()).authUrl, note: SIGN_IN_NOTE });
        case 'microsoft':
          if (!sources.microsoft().configured) return failure(`${MICROSOFT_ICS_WAY} add_ics takes it.`);
          return json({ ok: true, link: (await sources.connectMicrosoft()).authUrl, note: SIGN_IN_NOTE });
        case 'writer': {
          if (!args.sourceId) return failure('Give sourceId of a Google calendar (action "list" shows them).');
          const pc = args.pc?.trim();
          if (pc && agentMustNotChange(ctx.services.db, args.sourceId)) return failure(AGENT_GOOGLE_CHANGE); // choosing which PC writes into Google is the person's own step
          const status = pc ? sources.chooseWriter(args.sourceId, pc.toLowerCase() === 'this' ? undefined : pc, args.cutOff === true) : sources.writerStatus(args.sourceId);
          return json({ ok: true, writer: status.writer?.name, thisPcWrites: status.canWrite, state: status.state, ...(status.reason ? { why: status.reason } : {}), pcs: status.pcs.map((one) => ({ name: one.name, thisPc: one.self, on: one.online })) });
        }
        case 'caldav': {
          const address = args.address?.trim();
          if (!address) return failure("Give address: the account's e-mail address (or its login name with server).");
          const handle = HANDLE_ONLY.exec(args.password?.trim() ?? '');
          if (!handle) return failure('Give password as a secret://<id> handle: the person (or secrets.save) stores the app password first; I never take it as text.');
          const password = await ctx.services.secrets.use(handle[1], ctx.agent.id);
          const source = await sources.addCaldav({ address, password, ...(args.server?.trim() ? { server: args.server.trim() } : {}), ...(args.user?.trim() ? { user: args.user.trim() } : {}), ...(args.label?.trim() ? { label: args.label.trim() } : {}) }, HUMAN_ID);
          return json({ ok: true, source: shown([source])[0] });
        }
      }
    } catch (error) { return refused(error); }
  },
});

type MeetingArgs = {
  action: 'create' | 'change' | 'cancel' | 'answer'; id?: string; title?: string; start?: string; end?: string; minutes?: number; allDay?: boolean;
  where?: string; notes?: string; with?: string[]; without?: string[]; online?: string;
  answer?: MeetingReply; comment?: string; calendar?: string;
};

const NO_LINK = "This calendar made no meeting link. Take a join URL from the person's connected app (Zoom, Webex …) or their personal meeting link and pass it as online (action change).";

type LinkAsk = 'any' | MeetingKind;
const isLinkAsk = (value: string | undefined): value is LinkAsk => value === 'any' || value === 'meet' || value === 'teams';
/** Whether this account makes the link `ask` wants ('any': whichever kind it makes). */
const makes = (source: CalendarSource | undefined, ask: LinkAsk) => (ask === 'any' ? !!source?.meetingKinds?.length : !!source?.meetingKinds?.includes(ask));
/** Why no calendar makes the link, with the way out; said before anything is sent. */
const cannotMake = (ask: LinkAsk, named?: string) => `${named ? 'This calendar cannot' : 'None of the connected calendars that can write can'} make ${ask === 'any' ? 'an online meeting' : `a ${ask === 'meet' ? 'Meet' : 'Teams'} link`}. Put a link instead: online "<URL>" (a Zoom, Webex or Jitsi link from the person's connected app or personal meeting link)${named ? '' : ', or calendar.connect adds a Google or Microsoft calendar'}.`;
/** The one resolver: the writable calendar (the one named, else the first) whose `meetingKinds` hold the link asked for, or why none. */
function linkCalendar(sources: NonNullable<ToolContext['services']['calendarSources']>, ask: LinkAsk, named?: string): { id: string } | { reason: string } {
  const found = sources.list(HUMAN_ID).find((source) => makes(source, ask) && (!named || source.id === named) && 'source' in sources.writer(HUMAN_ID, source.id));
  return found ? { id: found.id } : { reason: cannotMake(ask, named) };
}

/** The invited addresses (lowercased, deduped), or why not. */
function inviteesOf(list: readonly string[]): string[] | string {
  const found = new Set<string>();
  for (const item of list) {
    const address = addressOf(item);
    if (!address) return `"${clip(String(item), 60)}" is no e-mail address.`;
    found.add(address);
  }
  return found.size > MEETING_LIMITS.attendees ? `At most ${MEETING_LIMITS.attendees} people.` : [...found];
}

/** start, end and allDay of a create, or of a change on `row` (what is not given stays; a moved start keeps the length), or why not. */
function timesOf(args: MeetingArgs, now: number, tz: string, row?: CalendarEvent): { startAt: number; endAt: number; allDay?: true } | string {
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

/** A calendar added by link cannot take an entry: the one line names the fix – never a Save link or an .ics file. */

const SOMEONE_ELSES = "This is someone else's meeting: answer it (action answer).";

/**
 * calendar.meeting: an entry the AI writes into the person's connected calendar (Outlook/Microsoft 365, Google, iCloud and
 * other CalDAV). create and change go through the sources' writer; the calendar sends the invitations (`with`) and makes the
 * join link (`online`). A row of the app's own calendar or of a calendar by link is never written here; change and
 * cancel are the organizer's, answer the invited person's.
 */
const meeting = defineTool<MeetingArgs>({
  name: 'calendar.meeting',
  description: "Writes into the person's connected calendar (Outlook/Microsoft 365, Google, iCloud or another CalDAV calendar): create an appointment or meeting – `with` invites people, the calendar sends the invitations –, change one the person organizes (move it; `with` invites more, `without` takes people off), cancel it (`comment` is the reason, Outlook sends it to the invited), or answer an invitation (calendar.list shows `me: invited`). `online` adds the join link. A work block for the person's own to-do stays a to-do with a time (tasks.add).",
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'change', 'cancel', 'answer'] },
      id: { type: 'string', minLength: 1, maxLength: 100, description: "The entry's id from calendar.list (change, cancel, answer)." },
      title: { type: 'string', minLength: 1, maxLength: MEETING_LIMITS.title },
      start: { ...WHEN_PROPERTY, description: `A bare date with allDay: the whole day. ${String(WHEN_PROPERTY.description)}` },
      end: { ...WHEN_PROPERTY, description: 'Default start plus minutes. With allDay: the last day (a bare date).' },
      minutes: { type: 'integer', minimum: 5, maximum: 1440, description: `The length when there is no end (create: ${DEFAULT_MINUTES}; change: kept when only start moves).` },
      allDay: { type: 'boolean' },
      where: { type: 'string', maxLength: MEETING_LIMITS.location, description: 'A place or address.' },
      notes: { type: 'string', maxLength: MEETING_LIMITS.notes },
      with: { type: 'array', items: { type: 'string', maxLength: MEETING_LIMITS.address }, maxItems: MEETING_LIMITS.attendees, description: 'E-mail addresses of the people to invite (on change: in addition to those already invited).' },
      without: { type: 'array', items: { type: 'string', maxLength: MEETING_LIMITS.address }, maxItems: MEETING_LIMITS.attendees, description: 'Change: e-mail addresses to take off the list.' },
      online: { type: 'string', maxLength: MEETING_LIMITS.joinUrl, description: 'The join link: "any" = the calendar makes its own (Meet on Google, Teams on Microsoft; iCloud and other CalDAV calendars cannot), "meet" or "teams" = that kind, or an https join URL made elsewhere (Zoom, Webex, Jitsi … from the person\'s connected app or personal meeting link), which goes into the place. A calendar that cannot make the link asked for is refused before anything is sent.' },
      answer: { type: 'string', enum: [...MEETING_REPLIES], description: 'For action answer.' },
      comment: { type: 'string', maxLength: 500, description: 'A line that goes with the answer, or the reason of a cancellation.' },
      calendar: { type: 'string', maxLength: 100, description: "Create: a sourceId from calendar.connect list; default the person's first calendar that can write." },
    },
    required: ['action'], additionalProperties: false,
  },
  category: 'write_local',
  // An entry nobody is invited to stays the person's own; an invitation, a change, a cancellation or an answer reaches other people.
  needs: { more: (args) => (args.action !== 'create' || (Array.isArray(args.with) && args.with.length) ? [{ capability: 'message' }] : []) },
  describe: (args) => ({
    summary: `Calendar: ${args.action}${typeof args.title === 'string' && args.title ? ` "${clip(args.title, 60)}"` : ''}${Array.isArray(args.with) && args.with.length ? ` with ${args.with.length}` : ''}`,
    resource: 'calendar', external: true, reversible: args.action !== 'cancel',
  }),
  async run(args, ctx) {
    const sources = ctx.services.calendarSources;
    if (!sources) return failure('Connected calendars are not available.');
    const tz = profileZone(ctx.services);
    const now = ctx.services.clock.now();
    try {
      const checked = (list: string[] | undefined) => (list === undefined ? undefined : inviteesOf(list));
      const invited = checked(args.with);
      if (typeof invited === 'string') return failure(invited);
      const dropped = checked(args.without);
      if (typeof dropped === 'string') return failure(dropped);
      if (args.action === 'create' && args.without) return failure('without takes people off an existing entry; a new one takes with.');
      const online = args.online?.trim() || undefined;
      if (online && !isLinkAsk(online) && (online.length > MEETING_LIMITS.joinUrl || !isMeetingUrl(online))) return failure('online is "any", "meet", "teams" or the https join URL of a meeting (Zoom, Webex, Teams, Meet, Whereby, Jitsi).');
      const ask = isLinkAsk(online) ? online : undefined; // the calendar makes the link; else `online` is a URL
      const asked = invited?.length ? { invited: invited.length } : {};
      if (args.action === 'create') {
        if (!args.title?.trim()) return failure('Give title.');
        if (!args.start?.trim()) return failure('Give start.');
        const times = timesOf(args, now, tz);
        if (typeof times === 'string') return failure(times);
        let sourceId = args.calendar;
        if (ask) { // before anything is written: only a calendar whose meetingKinds hold the link can send it
          const found = linkCalendar(sources, ask, args.calendar);
          if ('reason' in found) return failure(found.reason);
          sourceId = found.id;
        }
        const writer = sources.writer(HUMAN_ID, sourceId);
        if ('reason' in writer) return failure(writer.reason); // the reason carries its way out (sources/writes.ts)
        const input: MeetingInput = { title: args.title.trim(), ...times, ...(args.notes?.trim() ? { notes: args.notes.trim() } : {}), ...(args.where?.trim() ? { location: args.where.trim() } : {}), ...(invited?.length ? { attendees: invited } : {}), ...(online ? { online } : {}) };
        const row = await sources.putMeeting(HUMAN_ID, input, { sourceId: writer.source.id });
        return json({ ok: true, entry: agentEntry(row, undefined, tz), ...asked, ...(ask && !row.meeting?.joinUrl ? { note: NO_LINK } : {}) });
      }
      const id = args.id?.trim();
      if (!id) return failure('Give id: the entry\'s id from calendar.list.');
      if (args.action !== 'change') await sources.freshen([HUMAN_ID]);
      const before = sources.row(id);
      if (before && !agentMayRead(ctx.services.db, before)) return failure('No calendar entry with this id (calendar.list shows them).');
      // A change sends the whole entry. Read its own calendar now, and merge from that fresh copy.
      if (args.action === 'change' && before && !before.readOnly && before.sourceId !== LOCAL_SOURCE_ID) {
        if (!await sources.refreshForWrite(before.sourceId)) return failure("I couldn't refresh this event's calendar. Nothing was changed. Try again after the calendar syncs.");
      }
      const row = sources.row(id);
      if (args.action === 'change' && row && row.sourceId !== before?.sourceId) return failure('The event changed calendars. Nothing was changed. Find it again with calendar.list.');
      if (!row) return failure('No calendar entry with this id (calendar.list shows them).');
      if (row.sourceId === LOCAL_SOURCE_ID) return failure("This entry is in Autark's own calendar: a to-do with a time moves with tasks.update, an appointment on the Tasks page.");
      const cannot = row.readOnly ? sources.whyNot(row.sourceId) : undefined;
      if (cannot) return failure(cannot);
      const response = row.meeting?.response;
      if (args.action === 'answer') {
        if (!args.answer) return failure('Give answer: accepted, tentative or declined.');
        if (response === 'organizer') return failure('The person organizes this one: change or cancel it.');
        const after = await sources.replyMeeting(id, args.answer, args.comment?.trim() || undefined);
        return json(after ? { ok: true, entry: agentEntry(after, undefined, tz) } : { ok: true, note: 'It left the calendar.' });
      }
      if (response && response !== 'organizer') return failure(SOMEONE_ELSES);
      if (args.action === 'cancel') {
        await sources.removeMeeting(id, args.comment?.trim() || undefined);
        return json({ ok: true });
      }
      const own = sources.list(HUMAN_ID).find((source) => source.id === row.sourceId);
      if (ask && !makes(own, ask)) return failure(cannotMake(ask, row.sourceId));
      const title = args.title?.trim() || row.title?.trim();
      if (!title) return failure('Give title.');
      const times = timesOf(args, now, tz, row);
      if (typeof times === 'string') return failure(times);
      const notes = args.notes !== undefined ? args.notes.trim() : row.notes;
      const location = args.where !== undefined ? args.where.trim() : row.meeting?.location;
      const kept = args.where !== undefined ? firstMeetingUrl(row.meeting?.location) : undefined; // a new place keeps the join link the old one held
      const base = (row.meeting?.attendees ?? []).map((one) => one.toLowerCase());
      const drop = new Set(dropped);
      const attendees = invited || dropped ? [...new Set([...base, ...(invited ?? [])])].filter((one) => !drop.has(one)) : row.meeting?.attendees;
      const input: MeetingInput = { title, ...times, ...(notes ? { notes } : {}), ...(location ? { location } : {}), ...(attendees ? { attendees } : {}), ...((online ?? kept) ? { online: online ?? kept } : {}) }; // an empty list is sent: it takes everyone off
      const changed = await sources.putMeeting(HUMAN_ID, input, { rowId: id });
      return json({ ok: true, entry: agentEntry(changed, undefined, tz), ...asked, ...(ask && !changed.meeting?.joinUrl ? { note: NO_LINK } : {}) });
    } catch (error) { return refused(error); }
  },
});

export const calendarTools: ToolDef[] = [listCalendar, connectCalendar, meeting];
