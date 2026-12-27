// Calendar tools for agents, three: calendar.list reads the person's days – their own appointments, the company
// calendar's, connected calendars' (untrusted data, marked like web results, with place, join link, organizer, invited
// addresses and the person's answer – calendar/agent-view.ts) and their to-dos with a time, with `minutes` also the free
// gaps within working hours. calendar.save writes an entry – new without id; with id changed, cancelled or answered
// (calendar.meeting with its `action` until 0.3.70): into the company calendar, into the person's connected calendar
// (Outlook/Microsoft 365, Google, iCloud and other CalDAV: the calendar sends the invitations and makes the join link),
// else into Autark's own private calendar. The person's own work block stays a to-do with a time (tasks.save).
// calendar.connect lists, adds, syncs or removes connected calendars (ICS, Google, Microsoft, CalDAV). Times in the
// person's zone.
// Owns: these tool definitions. Never: touches an outside calendar itself (the sources service does), shows a password
// or an address of a calendar.

import type { ToolContext, ToolDef, ToolOutput } from '../types.ts';
import { WHEN_PROPERTY, failure, json } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { COMPANY_CALENDAR, DEFAULT_MINUTES, isLocalDate, LOCAL_SOURCE_ID, MEETING_LIMITS, MEETING_REPLIES, type CalendarEvent, type CalendarSource, type MeetingInput, type MeetingKind, type MeetingReply } from '../../../shared/model/calendar.ts';
import { daySettingsOf } from '../../../shared/model/day-settings.ts';
import { addDays, wallOf, wallTime } from '../../../shared/text/when.ts';
import '../../contracts/calendar.ts';
import { agentEntry, spanText, turnPerson, UNTRUSTED_NOTE, workHours } from '../../calendar/agent-view.ts';
import { freeGaps } from '../../calendar/rules.ts';
import { shutForAgent } from '../../calendar/meetings.ts';
import { clockText, fullDateTime, profileZone } from '../../context/time.ts';
import { GOOGLE_ICS_WAY } from '../../calendar/sources/google.ts';
import { firstMeetingUrl, isMeetingUrl, meetingLink } from '../../../shared/model/meeting-addresses.ts';
import { MICROSOFT_ICS_WAY } from '../../calendar/sources/microsoft/index.ts';
import { clip, defineTool, internal, parseWhen, readChat } from './util.ts';

const DAY = 24 * 60 * 60_000;
const MAX_LIST_DAYS = 31;
const MAX_GAP_DAYS = 7;
const MAX_FREE = 8;
const SIGN_IN_NOTE = 'I send this link to the person; the calendar appears once they confirm.';
const HANDLE_ONLY = /^secret:\/\/([A-Za-z0-9_-]{1,128})$/;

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
  const start = wallOf(from, tz);
  if (to > wallTime(addDays(start.date, MAX_LIST_DAYS), start.minutes, tz) + from % 60_000) return `Read at most ${MAX_LIST_DAYS} days at once.`; // local days, not 24 h each: clocks change
  return { from, to };
}

/** The person's free gaps of `minutes` inside the range and working hours, from now on, per day (up to MAX_GAP_DAYS). */
function gapsOf(ctx: ToolContext, range: { from: number; to: number }, minutes: number, tz: string) {
  const calendar = ctx.services.calendar!;
  const now = ctx.services.clock.now();
  const settings = ctx.services.settings.get();
  const { bufferMin } = daySettingsOf(settings), pad = bufferMin * 60_000; // busy is read this much wider: what touches an edge keeps its buffer
  const days: Array<{ date: string; free: Array<{ start: string; end: string; when: string }> }> = [];
  for (let date = wallOf(range.from, tz).date; wallTime(date, 0, tz) < range.to && days.length < MAX_GAP_DAYS; date = addDays(date, 1)) {
    const hours = workHours(settings, date, tz);
    const from = Math.max(now, hours.from, range.from), to = Math.min(hours.to, range.to);
    const free = from < to ? freeGaps(calendar.busy(HUMAN_ID, from - pad, to + pad), from, to, minutes, bufferMin) : [];
    days.push({ date, free: free.slice(0, MAX_FREE).map((gap) => ({ start: new Date(gap.startAt).toISOString(), end: new Date(gap.endAt).toISOString(), when: spanText(gap.startAt, gap.endAt, tz) })) });
  }
  return days;
}

/** Said when a connected calendar could not be read just now (calendar.list). */
function staleText(since: number | undefined, now: number, tz: string): string {
  if (since === undefined) return 'A connected calendar was not read yet; its appointments may be missing (calendar.connect list says why).';
  const at = wallOf(since, tz).date === wallOf(now, tz).date ? clockText(since, tz) : fullDateTime(since, tz);
  return `A connected calendar could not be read just now: its entries may be from ${at} (calendar.connect list says why).`;
}

const listCalendar = defineTool<{ from?: string; to?: string; minutes?: number }>({
  name: 'calendar.list',
  description: "Reads the person's days. They hold their appointments, the company calendar, connected calendars, to-dos with a time, and the free gaps of a given length. Their own meeting addresses (Teams, Zoom, Google Meet …) come along where they saved some.",
  inputSchema: {
    type: 'object',
    properties: {
      from: { ...WHEN_PROPERTY, description: `Default the start of today. ${String(WHEN_PROPERTY.description)}` },
      to: { ...WHEN_PROPERTY, description: 'A bare date means its end; default the end of the day after from.' },
      minutes: { type: 'integer', minimum: 5, maximum: 720, description: 'Also the free gaps of this length within working hours, per day.' },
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
    const behind = await ctx.services.calendarSources?.freshen([HUMAN_ID]);
    const span = { tz, from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString() };
    const free = args.minutes ? { free: gapsOf(ctx, range, args.minutes, tz) } : {};
    if (turnPerson(ctx.services.db, readChat(ctx)) !== HUMAN_ID) {
      const busy = calendar.busy(HUMAN_ID, range.from, range.to).map(({ startAt, endAt }) => ({ start: new Date(startAt).toISOString(), end: new Date(endAt).toISOString(), when: spanText(startAt, endAt, tz) }));
      return json({ ...span, busy, ...free, note: 'Busy times only: others read along here, so I read no titles.' });
    }
    const list = calendar.list(HUMAN_ID, range.from, range.to);
    const entries = list.events.filter((row) => !row.meetingId || !shutForAgent(ctx.services.db, row.meetingId, ctx.agent.id)).map((row) => agentEntry(row, row.taskId ? ctx.services.tasks.get(row.taskId) : undefined, list.tz));
    const untrusted = entries.some((entry) => entry.source === 'connected');
    const stale = behind ? staleText(behind.since, ctx.services.clock.now(), tz)
      : list.staleSources.length ? 'A connected calendar was not synced for over a day; it may miss appointments.' : undefined;
    const own = ctx.services.settings.get().meetings?.addresses ?? []; // only here: the person's own chat, past the check above
    const meetingAddresses = own.map((entry) => { const link = meetingLink(entry); return { ...entry, ...(link && link !== entry.address ? { link } : {}) }; });
    return json({ ...span, tz: list.tz, entries, ...free, ...(own.length ? { meetingAddresses } : {}), ...(untrusted ? { note: UNTRUSTED_NOTE } : {}), ...(stale ? { stale } : {}) });
  },
});

/**
 * The person's connected calendars (ICS addresses, Google, Microsoft, CalDAV), set up by the agent. A password comes as a
 * secret:// handle only (resolved here, never shown); an ICS address may come as one too. Never shows an address or token.
 */
const connectCalendar = defineTool<{ action: 'list' | 'add_ics' | 'remove' | 'sync' | 'google' | 'microsoft' | 'caldav' | 'writer'; pc?: string; cutOff?: boolean; url?: string; label?: string; sourceId?: string; address?: string; password?: string; server?: string; user?: string }>({
  name: 'calendar.connect',
  description: "Lists, adds, syncs or removes the person's connected calendars. Once added, a calendar shows on the Tasks page, calendar.list reads it and calendar.save writes into those that can. Which way fits: Outlook.com, Microsoft 365 or Teams take microsoft (a sign-in link for the person), else the calendar's published ICS address. iCloud (with an app-specific password from appleid.apple.com), Fastmail, Nextcloud, GMX, web.de, Posteo and mailbox.org take caldav. Google takes google (a sign-in link) when this app has the person's own Google client, else the calendar's secret address in iCal format (Google Calendar › Settings › the calendar › Integrate calendar), which I read where that Google account is signed in. Anything else: add_ics with its https ICS address, read only.",
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'add_ics', 'remove', 'sync', 'google', 'microsoft', 'caldav', 'writer'], description: "list shows each calendar with the links it can make (meet, teams) and whether google and microsoft are configured and connected. google and microsoft return a sign-in link for the person. writer shows or chooses which of the person's PCs writes to a Google calendar." },
      url: { type: 'string', maxLength: 2000, description: "add_ics: an https ICS address (Google's secret iCal address and Outlook's published one work), or a secret://<id> handle that holds it." },
      label: { type: 'string', maxLength: 80 }, sourceId: { type: 'string', maxLength: 100, description: 'remove, sync, writer: the calendar; sync without it takes all.' },
      address: { type: 'string', maxLength: 254, description: "caldav: the account's e-mail address, or its login name when server is given." },
      password: { type: 'string', maxLength: 200, description: 'caldav: the app password as a secret://<id> handle, which the person or secrets.save stores first. Only a handle is taken, so the password reaches no chat or log.' },
      server: { type: 'string', maxLength: 300, description: "caldav: the server when the address does not tell it (Nextcloud: https://cloud.example.com)." },
      user: { type: 'string', maxLength: 254, description: 'caldav: the login name when it is not the address.' },
      pc: { type: 'string', maxLength: 100, description: 'writer: the PC that writes to Google from now on, by its name, or "this". Without it the answer shows who writes and why this PC may not. Every PC of the person is on for the change.' },
      cutOff: { type: 'boolean', description: "writer: true once the person has said that a PC which wrote before and is no longer linked is cut off: Autark's access removed at myaccount.google.com/permissions, or that PC wiped. Removing the access also ends the new writer's sign-in, so that PC connects Google again before it writes; it is the same Google account, so nothing else changes." },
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
    const shown = (list: readonly { id: string; kind: string; label: string; status: string; visible: boolean; writable?: boolean; meetingKinds?: string[]; lastSyncAt?: number; error?: string }[]) =>
      list.map(({ id, kind, label, status, visible, writable, meetingKinds, lastSyncAt, error }) => ({ id, kind, label, status, visible, writable: writable === true, ...(meetingKinds?.length ? { meetingKinds } : {}), ...(lastSyncAt ? { lastSync: new Date(lastSyncAt).toISOString() } : {}), ...(error ? { error } : {}) }));
    try {
      switch (args.action) {
        case 'list': return json({ sources: shown(sources.list(HUMAN_ID)), google: sources.google(), microsoft: sources.microsoft() });
        case 'add_ics': {
          if (!args.url?.trim()) return failure('Give url: the calendar\'s https ICS address.');
          // A secret://<id> handle (Google's secret iCal address as the catalog keeps it) is resolved here, only for the
          // service, which keeps the address in its own vault entry – never in a result or a log.
          const handle = HANDLE_ONLY.exec(args.url.trim());
          const url = handle ? (await ctx.services.secrets.use(handle[1], ctx.agent.id)).trim() : args.url.trim();
          const source = await sources.addIcs({ url, ...(args.label ? { label: args.label } : {}) }, HUMAN_ID);
          return json({ ok: true, source: shown([source])[0] });
        }
        case 'remove':
          if (!args.sourceId) return failure('Give sourceId (action "list" shows them).');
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
  id?: string; title?: string; start?: string; end?: string; minutes?: number; allDay?: boolean;
  where?: string; notes?: string; with?: string[]; without?: string[]; online?: string; company?: boolean;
  cancel?: boolean; answer?: MeetingReply; comment?: string; calendar?: string;
};

type Intent = 'create' | 'change' | 'cancel' | 'answer';

/** What a call of calendar.save does: without id it writes a new entry; with id it changes one, unless it cancels or answers. */
const intentOf = (args: { id?: unknown; cancel?: unknown; answer?: unknown }): Intent =>
  (args.cancel === true ? 'cancel' : args.answer !== undefined ? 'answer' : args.id !== undefined ? 'change' : 'create');

const omit = (args: Record<string, unknown>, ...keys: string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).filter(([key]) => !keys.includes(key)));

/**
 * A call of calendar.meeting (until 0.3.70) in today's form: its `action` becomes what calendar.save reads from the fields.
 * create leaves id and answer out (it never read them); change and cancel leave answer out; an id they lacked, or an answer
 * the answer lacked, becomes '' – refused as before, never read as another intent. An unknown action, or one beside
 * today's `cancel`, stays: the schema refuses `action`.
 */
function todaysMeeting(args: Record<string, unknown>): Record<string, unknown> {
  if (!Object.hasOwn(args, 'action') || Object.hasOwn(args, 'cancel')) return args;
  const rest = omit(args, 'action');
  switch (args.action) {
    case 'create': return omit(rest, 'id', 'answer');
    case 'change': return { ...omit(rest, 'answer'), id: rest.id ?? '' };
    case 'cancel': return { ...omit(rest, 'answer'), id: rest.id ?? '', cancel: true };
    case 'answer': return { ...rest, id: rest.id ?? '', answer: rest.answer ?? '' };
    default: return args;
  }
}

const NO_LINK = "This calendar made no meeting link. Take a join URL from the person's connected app (Zoom, Webex …) or their own one (calendar.list meetingAddresses) and pass it as online, with the entry's id.";

type LinkAsk = 'any' | MeetingKind;
const isLinkAsk = (value: string | undefined): value is LinkAsk => value === 'any' || value === 'meet' || value === 'teams';
/** Whether this account makes the link `ask` wants ('any': whichever kind it makes). */
const makes = (source: CalendarSource | undefined, ask: LinkAsk) => (ask === 'any' ? !!source?.meetingKinds?.length : !!source?.meetingKinds?.includes(ask));
/** Why no calendar makes the link, with the way out; said before anything is sent. */
const cannotMake = (ask: LinkAsk, named?: string) => `${named ? 'This calendar cannot' : 'None of the connected calendars that can write can'} make ${ask === 'any' ? 'an online meeting' : `a ${ask === 'meet' ? 'Meet' : 'Teams'} link`}. Put a link instead: online "<URL>" (a Zoom, Webex or Jitsi link from the person's connected app, or their own one in calendar.list meetingAddresses)${named ? '' : ', or calendar.connect adds a Google or Microsoft calendar'}.`;
/** The one resolver: the writable calendar (the one named, else the first) whose `meetingKinds` hold the link asked for, or why none. */
function linkCalendar(sources: NonNullable<ToolContext['services']['calendarSources']>, ask: LinkAsk, named?: string): { id: string } | { reason: string } {
  const found = sources.list(HUMAN_ID).find((source) => makes(source, ask) && (!named || source.id === named) && 'source' in sources.writer(HUMAN_ID, source.id));
  return found ? { id: found.id } : { reason: cannotMake(ask, named) };
}

/** An e-mail address, lowercased, else undefined. */
function addressOf(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(text) ? text : undefined;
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

const SOMEONE_ELSES = "This is someone else's meeting: I can only answer it (answer: accepted, tentative or declined).";

/**
 * calendar.save (calendar.meeting until 0.3.70). An entry of the company calendar (`company`) or of Autark's own private
 * calendar (no connected calendar can write and nobody is invited) is a plain local row. Everything else goes through the
 * sources' writer into a connected calendar, which sends the invitations (`with`) and makes the join link (`online`); there
 * a change and a cancellation are the organizer's, an answer the invited person's.
 */
const meeting = defineTool<MeetingArgs>({
  name: 'calendar.save',
  description: "Writes a calendar entry. Without id it is new; with id it changes one, cancels it or answers an invitation. company: true puts it into the company calendar everyone sees, which is also where a short entry for finished work worth remembering goes. Otherwise it goes into the person's connected calendar (Outlook or Microsoft 365, Google, iCloud or another CalDAV calendar): with invites people and the calendar sends the invitations, online adds a join link. With no calendar that can write and nobody invited, it goes into the person's private Autark calendar. A work block for the person's own to-do stays a to-do with a time (tasks.save).",
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', maxLength: 100, description: "The entry's id from calendar.list, to change, cancel or answer it; without it the entry is new." },
      title: { type: 'string', minLength: 1, maxLength: MEETING_LIMITS.title },
      start: { ...WHEN_PROPERTY, description: `A bare date with allDay is the whole day. ${String(WHEN_PROPERTY.description)}` },
      end: { ...WHEN_PROPERTY, description: 'Default start plus minutes. With allDay: the last day, as a bare date.' },
      minutes: { type: 'integer', minimum: 5, maximum: 1440, description: `The length when there is no end: ${DEFAULT_MINUTES} for a new entry; kept when only the start moves.` },
      allDay: { type: 'boolean' },
      company: { type: 'boolean', description: 'true, for a new entry: the company calendar.' },
      where: { type: 'string', maxLength: MEETING_LIMITS.location, description: 'A place or address.' },
      notes: { type: 'string', maxLength: MEETING_LIMITS.notes },
      with: { type: 'array', items: { type: 'string', maxLength: MEETING_LIMITS.address }, maxItems: MEETING_LIMITS.attendees, description: 'E-mail addresses of the people to invite; on a change, in addition to those already invited.' },
      without: { type: 'array', items: { type: 'string', maxLength: MEETING_LIMITS.address }, maxItems: MEETING_LIMITS.attendees, description: 'On a change: e-mail addresses to take off the list.' },
      online: { type: 'string', maxLength: MEETING_LIMITS.joinUrl, description: 'The join link: "any" lets the calendar make its own (Meet on Google, Teams on Microsoft; iCloud and other CalDAV calendars cannot), "meet" or "teams" asks for that kind, or an https join URL made elsewhere (Zoom, Webex, Jitsi …, from the person\'s connected app or their own in calendar.list), which goes into the place. A calendar that cannot make the link asked for refuses before anything is sent.' },
      cancel: { type: 'boolean', description: 'true, with id: the entry is cancelled.' },
      answer: { type: 'string', enum: [...MEETING_REPLIES], description: 'With id: my reply to an invitation (calendar.list shows me: invited).' },
      comment: { type: 'string', maxLength: 500, description: 'A line that goes with the answer, or the reason of a cancellation.' },
      calendar: { type: 'string', maxLength: 100, description: "For a new entry: a sourceId from calendar.connect; default the person's first calendar that can write." },
    },
    additionalProperties: false,
  },
  replaces: { 'calendar.meeting': true },
  // The old `action` values are still taken.
  shape: todaysMeeting,
  category: 'write_local',
  // An entry nobody is invited to stays the person's own; an invitation, a change, a cancellation or an answer reaches other people.
  needs: { more: (args) => (intentOf(args) !== 'create' || (Array.isArray(args.with) && args.with.length) ? [{ capability: 'message' }] : []) },
  describe: (args) => ({
    summary: `Calendar: ${intentOf(args)}${typeof args.title === 'string' && args.title ? ` "${clip(args.title, 60)}"` : ''}${Array.isArray(args.with) && args.with.length ? ` with ${args.with.length}` : ''}`,
    resource: 'calendar', external: true, reversible: intentOf(args) !== 'cancel',
  }),
  async run(args, ctx) {
    const sources = ctx.services.calendarSources;
    const calendar = ctx.services.calendar;
    if (!sources || !calendar) return failure('The calendar is not available.');
    if (args.cancel === true && args.answer !== undefined) return failure('Either cancel: true or answer – not both.');
    const intent = intentOf(args);
    const tz = profileZone(ctx.services);
    const now = ctx.services.clock.now();
    try {
      const checked = (list: string[] | undefined) => (list === undefined ? undefined : inviteesOf(list));
      const invited = checked(args.with);
      if (typeof invited === 'string') return failure(invited);
      const dropped = checked(args.without);
      if (typeof dropped === 'string') return failure(dropped);
      if (intent === 'create' && args.without) return failure('without takes people off an existing entry; a new one takes with.');
      const online = args.online?.trim() || undefined;
      if (online && !isLinkAsk(online) && (online.length > MEETING_LIMITS.joinUrl || !isMeetingUrl(online))) return failure('online is "any", "meet", "teams" or the https join URL of a meeting (Zoom, Webex, Teams, Meet, Whereby, Jitsi).');
      const ask = isLinkAsk(online) ? online : undefined; // the calendar makes the link; else `online` is a URL
      const asked = invited?.length ? { invited: invited.length } : {};
      if (intent === 'create') {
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
        const writer = args.company ? undefined : sources.writer(HUMAN_ID, sourceId);
        if (!writer || 'reason' in writer) { // a local entry: nobody outside is told
          if (writer && (invited?.length || ask || args.calendar)) return failure(writer.reason); // the reason carries its way out (sources/writes.ts)
          if (args.company && (invited?.length || ask)) return failure('A company calendar entry invites nobody and makes no link; write it into a connected calendar for that.');
          const notes = [...new Set([args.where?.trim(), online, args.notes?.trim()])].filter(Boolean).join('\n'); // a local entry's place and link are lines of its notes
          const event = calendar.create({ ownerId: args.company ? COMPANY_CALENDAR : HUMAN_ID, title: args.title.trim(), notes, ...times }, ctx.agent.id);
          return json({ ok: true, entry: agentEntry(event, undefined, tz) });
        }
        const input: MeetingInput = { title: args.title.trim(), ...times, ...(args.notes?.trim() ? { notes: args.notes.trim() } : {}), ...(args.where?.trim() ? { location: args.where.trim() } : {}), ...(invited?.length ? { attendees: invited } : {}), ...(online ? { online } : {}) };
        const row = await sources.putMeeting(HUMAN_ID, input, { sourceId: writer.source.id });
        return json({ ok: true, entry: agentEntry(row, undefined, tz), ...asked, ...(ask && !row.meeting?.joinUrl ? { note: NO_LINK } : {}) });
      }
      const id = args.id?.trim();
      if (!id) return failure('Give id: the entry\'s id from calendar.list.');
      if (intent !== 'change') await sources.freshen([HUMAN_ID]);
      const before = sources.row(id);
      // A change sends the whole entry. Read its own calendar now, and merge from that fresh copy.
      if (intent === 'change' && before && before.sourceId !== LOCAL_SOURCE_ID && !sources.whyNot(before.sourceId)) {
        if (!await sources.refreshForWrite(before.sourceId)) return failure("I couldn't refresh this event's calendar. Nothing was changed. Try again after the calendar syncs.");
      }
      const row = sources.row(id);
      if (intent === 'change' && row && row.sourceId !== before?.sourceId) return failure('The event changed calendars. Nothing was changed. Find it again with calendar.list.');
      if (!row) return failure('No calendar entry with this id (calendar.list shows them; a to-do with a time moves with tasks.save).');
      if (row.sourceId === LOCAL_SOURCE_ID) {
        if (row.ownerId !== HUMAN_ID && row.ownerId !== COMPANY_CALENDAR) return failure('This entry is not the person\'s.');
        if (intent === 'answer') return failure('This entry has no invitation to answer.');
        if (intent === 'cancel') { calendar.remove(id, ctx.agent.id); return json({ ok: true }); }
        // ok only for what move stores: a to-do block takes its time, a local entry also title and notes.
        if (row.kind === 'todo' && (args.title || args.notes !== undefined || args.where !== undefined || online)) return failure('This is a to-do: only its time moves here. Change its text with tasks.save.');
        if (invited?.length || dropped?.length || ask) return failure("This entry is only in Autark's calendar: it invites nobody and makes no link. For that, create the meeting in a connected calendar, then cancel this entry.");
        if (args.where !== undefined || online) return failure('This entry keeps place and link in its notes: pass notes with the whole new text, place and link included (it replaces the old notes).');
        const times = timesOf(args, now, tz, row);
        if (typeof times === 'string') return failure(times);
        const changed = calendar.move(id, times.startAt, times.endAt, row.rev, ctx.agent.id,
          { title: args.title?.trim() || undefined, notes: args.notes?.trim(), allDay: times.allDay === true });
        return json({ ok: true, entry: agentEntry(changed, undefined, tz) });
      }
      const cannot = row.readOnly ? sources.whyNot(row.sourceId) : undefined;
      if (cannot) return failure(cannot);
      const response = row.meeting?.response;
      if (intent === 'answer') {
        if (!args.answer) return failure('Give answer: accepted, tentative or declined.');
        if (response === 'organizer') return failure('The person organizes this one: change or cancel it.');
        const comment = args.comment?.trim() || undefined;
        if (comment && sources.list(HUMAN_ID).some((source) => source.id === row.sourceId && source.kind === 'caldav')) return failure('This CalDAV calendar cannot send a message with an answer; answer again without a comment.');
        const after = await sources.replyMeeting(id, args.answer, comment);
        return json(after ? { ok: true, entry: agentEntry(after, undefined, tz) } : { ok: true, note: 'It left the calendar.' });
      }
      if (response && response !== 'organizer') return failure(SOMEONE_ELSES);
      if (intent === 'cancel') {
        await sources.removeMeeting(id, args.comment?.trim() || undefined);
        return json({ ok: true });
      }
      const own = sources.list(HUMAN_ID).find((source) => source.id === row.sourceId);
      if (ask && !makes(own, ask)) return failure(cannotMake(ask, row.sourceId));
      const title = args.title?.trim() || row.title?.trim();
      if (!title) return failure('Give title.');
      const times = timesOf(args, now, tz, row);
      if (typeof times === 'string') return failure(times);
      const notes = args.notes?.trim(); // never the row's: that is a reading copy (Outlook's preview, place + description)
      const location = args.where !== undefined ? args.where.trim() : online ? row.meeting?.location : undefined; // the row's place is a clipped copy: it goes back only to carry a new link, else the calendar keeps its own
      const kept = args.where !== undefined ? firstMeetingUrl(row.meeting?.location) : undefined; // a new place keeps the join link the old one held
      const base = (row.meeting?.attendees ?? []).map((one) => one.toLowerCase());
      const drop = new Set(dropped);
      if ((invited || dropped) && base.length >= MEETING_LIMITS.attendees && own?.kind !== 'caldav') return failure(`This entry has ${MEETING_LIMITS.attendees} or more guests, more than the calendar shows here: the list cannot be edited safely (it would replace the full one). Nothing was changed.`); // CalDAV changes only the named guests
      const attendees = invited || dropped ? [...new Set([...base, ...(invited ?? [])])].filter((one) => !drop.has(one)) : undefined; // only an edit of the guests sends a list (an empty one takes everyone off); a rename leaves the invitations alone
      const input: MeetingInput = { title, ...times, ...(notes !== undefined ? { notes } : {}), ...(location !== undefined ? { location } : {}), ...(attendees ? { attendees } : {}), ...((online ?? kept) ? { online: online ?? kept } : {}) };
      const changed = await sources.putMeeting(HUMAN_ID, input, { rowId: id });
      return json({ ok: true, entry: agentEntry(changed, undefined, tz), ...asked, ...(ask && !changed.meeting?.joinUrl ? { note: NO_LINK } : {}) });
    } catch (error) { return refused(error); }
  },
});

export const calendarTools: ToolDef[] = [listCalendar, connectCalendar, meeting];
