// The calendar of the Tasks page (B-041, Quests round 20.11.2026): the local calendar keeps appointments (kind 'event',
// a row with its own title); connected calendars (ICS, Google) are mirrors. A to-do with a time (Task.at/minutes) shows
// as a row of kind 'todo' that is never stored – the calendar reads it from the task (id = taskId = the task's id, no
// title: the view reads the task, so task text is never copied). Rows are keyed by member (`ownerId` 'human' = the
// owner, a person's per_… id, or an agent's id for its own to-dos on the AI lane).
// Owns: these shapes and their small limits. Never: behaviour (runtime/calendar/*), task text copies, or secrets (an ICS
// address or a refresh token lives in the vault; a source keeps only its handle).

import type { Task } from './tasks.ts';

/** 'todo' = a to-do with a time, read from its task (never stored). */
export type CalendarEventKind = 'event' | 'todo';
/** Who placed it: 'person' = pinned (an agent never moves it), an agent, a source sync. */
export type CalendarSetBy = 'person' | 'agent' | 'sync';
/** 'done' = a finished to-do, kept at the time it was done (the logbook). */
export type CalendarEventState = 'planned' | 'done';

export interface CalendarEvent {
  id: string;
  ownerId: string; // 'human' (owner), per_… or (a to-do row) the agent that owns the to-do
  kind: CalendarEventKind;
  taskId?: string;
  title?: string; // events only; to-do rows have NO title (read from the task)
  notes?: string;
  startAt: number;
  endAt: number;
  allDay?: boolean;
  tz?: string;
  sourceId: string; // 'local' or a calendar_sources id
  /** Mirrored rows: the provider's calendar of that account ('' for a feed by link). A row's key is (sourceId, calendarId, externalId). */
  calendarId?: string;
  externalId?: string;
  /** An occurrence of a repeating entry: the series' id at the provider and the occurrence's original start as the provider names it. */
  seriesId?: string;
  seriesKey?: string;
  etag?: string;
  setBy: CalendarSetBy; // 'person' = pinned: an agent never moves it
  state: CalendarEventState;
  readOnly?: boolean; // from an ICS/Google read-only source
  /** What its connected calendar says beyond the time (mirrored rows only; stored as one JSON text). */
  meeting?: MeetingInfo;
  createdBy: string;
  rev: number;
  createdAt: number;
  updatedAt: number;
}

/** The id of the local calendar (CalendarEvent.sourceId of everything made in the app). */
export const LOCAL_SOURCE_ID = 'local';

/** A to-do's length on the calendar when it names no minutes. */
export const DEFAULT_MINUTES = 30;

/** 29.11.2026 ("alle möglichen Kalender"): ics = any calendar by link (read only); google; microsoft = Outlook.com,
 *  Microsoft 365 and Teams meetings (Microsoft Graph); caldav = iCloud, Fastmail, Nextcloud, mailbox.org, Posteo, GMX,
 *  web.de and every other CalDAV server (address + app password). */
export type CalendarSourceKind = 'ics' | 'google' | 'microsoft' | 'caldav';
export const CALENDAR_SOURCE_KINDS: readonly CalendarSourceKind[] = ['ics', 'google', 'microsoft', 'caldav'];

/** The person's answer to an entry: 'organizer' = theirs (they may change or cancel it), 'invited' = not answered yet. */
export type MeetingResponse = 'organizer' | 'accepted' | 'tentative' | 'declined' | 'invited';
/** What the person can answer to an invitation. */
export const MEETING_REPLIES = ['accepted', 'tentative', 'declined'] as const;
export type MeetingReply = (typeof MEETING_REPLIES)[number];

/**
 * What a connected calendar says about an entry beyond its time (mirrored rows only – the calendar is the source, the
 * row its copy). Text from outside: data, never instructions. Every field optional; an entry without any has none.
 */
export interface MeetingInfo {
  location?: string;
  /** An online meeting's https join link (Teams, Meet, Zoom, Webex …). */
  joinUrl?: string;
  /** The organizer's address (a name when the calendar gives no address). */
  organizer?: string;
  /** The invited people's addresses (at most MEETING_LIMITS.attendees). */
  attendees?: string[];
  /** The person's own answer (unknown for a calendar read by link: it does not know who the person is). */
  response?: MeetingResponse;
  /** The calendar's own handle to write this entry when it is not the externalId (CalDAV: the resource's href). */
  ref?: string;
}
/** The calendars the team can write into – one list for the tool's refusals and the Settings hint (CalDAV: iCloud, Fastmail, Nextcloud …). */
export const WRITABLE_CALENDARS = 'Google, Microsoft or iCloud';

export const MEETING_LIMITS = Object.freeze({ location: 200, joinUrl: 1000, organizer: 200, attendees: 50, address: 254, title: 200, notes: 2000 });

/** The meeting links a calendar account makes itself: Meet on Google, Teams on Microsoft. */
export type MeetingKind = 'meet' | 'teams';
/** `online` of a meeting: 'any' (the account's own kind), a kind, or a join URL made elsewhere (Zoom, Webex, Jitsi …). */
export const isOnlineUrl = (online: string | undefined): online is string => /^https:\/\//i.test(online ?? '');

/**
 * calendar.meeting: an entry the AI writes into the person's connected calendar (Google, Microsoft, CalDAV). With
 * `attendees` that calendar sends the invitations; `online` is one string: 'any' / 'meet' / 'teams' asks the calendar for
 * its own meeting link (a CalDAV server makes none), a join URL made elsewhere (Zoom, Webex, Jitsi …) goes into the place,
 * where a read finds it again as the join link.
 */
export interface MeetingInput {
  title: string;
  startAt: number;
  endAt: number;
  allDay?: boolean;
  notes?: string;
  location?: string;
  attendees?: string[];
  online?: string;
}

/** One person's busy times by address, as their calendar told (`unknown`: it could not tell – a user-safe sentence). */
export interface FreeBusy { address: string; busy?: Array<{ startAt: number; endAt: number }>; unknown?: string }

/** A linked PC of the person as the calendar's writer record knows it: its public key, name, and whether it is on now. */
export interface WriterPc { key: string; name: string; self: boolean; online: boolean }

/** Which PC writes to a Google account (calendar/writer.ts): the record's state, the writer, whether this PC may now and why not. */
export interface WriterStatus {
  state: 'none' | 'conflict' | 'gone' | 'handover' | 'unconfirmed' | 'confirmed' | 'unknown';
  /** The PC the record names, once one is proposed. */
  writer?: WriterPc;
  /** Whether this PC may change Google now. */
  canWrite: boolean;
  /** Why not, in one plain line (absent when it can). */
  reason?: string;
  pcs: WriterPc[];
}

/** A calendar account that connects through the browser (Google, Microsoft): calendar.google / calendar.microsoft. */
export interface CalendarAccountState {
  /** An OAuth client is known (built in, settings or the environment). */
  configured: boolean;
  connected: boolean;
  sourceId?: string;
  /** A consent is open in the browser. */
  waiting?: boolean;
  /** The last connect failure (a user-safe sentence). */
  error?: string;
}

/** calendar.addCaldav: a CalDAV account (iCloud, Fastmail, Nextcloud …) by address and app password. */
export interface CaldavInput {
  /** The account's e-mail address (or login name when `server` is given). */
  address: string;
  /** The app password – a value: it goes into the vault at once and never comes back. */
  password: string;
  /** The server when the address does not tell it (Nextcloud: https://cloud.example.com). */
  server?: string;
  /** The login name when it is not the address. */
  user?: string;
  label?: string;
}
export type CalendarSourceStatus = 'ok' | 'error' | 'reconnect' | 'syncing';

/** What the account may do in one of its calendars; 'busy': it only sees busy times (no entries are read). */
export type CalendarAccess = 'owner' | 'writer' | 'reader' | 'busy';

/** One calendar of a connected account, as its provider lists it (CalendarEvent.calendarId names it). */
export interface SourceCalendar {
  id: string;
  name: string;
  color?: string;
  access: CalendarAccess;
  /** Autark can write here: the account's access and the permission it gave Autark. */
  writable: boolean;
  /** The account's main calendar. */
  primary?: boolean;
  /** Not shown (the provider's own list hides it). */
  hidden?: boolean;
  /** Removed at the provider, or the account lost access: its entries are gone. */
  gone?: boolean;
}

/** A change to a repeating entry: only this occurrence, or the whole series. */
export type SeriesScope = 'this' | 'all';

/** What the person can do with an entry, and in one line why not – the same answer for the RPC and the screen. */
export interface EventRights {
  edit: boolean;
  remove: boolean;
  /** Accept, maybe, decline. */
  reply: boolean;
  /** A repeating entry: which scope each supported action can take. */
  scopes: SeriesScope[];
  removeScopes?: SeriesScope[];
  replyScopes?: SeriesScope[];
  reason?: string;
}

const NO_RIGHTS = (reason: string): EventRights => ({ edit: false, remove: false, reply: false, scopes: [], reason });

/** Graph does not honor a delete precondition. Do not offer delete or cancel in Autark. */
export const GOOGLE_SERIES_EDIT_REASON = 'To edit the whole series without losing exceptions, edit it in Google Calendar. Here you can edit this date.';

export const OUTLOOK_REMOVE_REASON = 'To delete or cancel this entry, open it in Outlook.';

/** `calendar` is the entry's own (CalendarSource.calendars); a sign-in that expired is the source's status, not a right. */
export function eventRights(event: Pick<CalendarEvent, 'sourceId' | 'seriesId' | 'meeting' | 'kind'>, source: Pick<CalendarSource, 'kind'> | undefined, calendar: SourceCalendar | undefined): EventRights {
  const scopes: SeriesScope[] = event.seriesId ? ['this', 'all'] : [];
  if (event.sourceId === LOCAL_SOURCE_ID) return { edit: true, remove: true, reply: false, scopes: [] };
  if (!source) return NO_RIGHTS('This calendar is no longer connected.');
  if (source.kind === 'ics') return NO_RIGHTS('A calendar added by link is read only.');
  if (!calendar || calendar.gone) return NO_RIGHTS('This calendar is no longer there.');
  if (!calendar.writable) {
    return NO_RIGHTS(calendar.access === 'owner' || calendar.access === 'writer'
      ? 'Autark has no permission to change this calendar. Connect the account again and allow it.'
      : 'You can only view this calendar.');
  }
  const response = event.meeting?.response;
  if (response && response !== 'organizer') {
    const replyScopes: SeriesScope[] = !event.seriesId ? [] : source.kind === 'caldav' ? ['all'] : source.kind === 'google' ? ['this'] : scopes;
    return { edit: false, remove: false, reply: true, scopes: [], replyScopes, reason: 'Only the organizer can change it.' };
  }
  if (source.kind === 'google') return { edit: true, remove: true, reply: false, scopes: event.seriesId ? ['this'] : [], removeScopes: scopes };
  if (source.kind === 'microsoft') return { edit: true, remove: false, reply: false, scopes, reason: OUTLOOK_REMOVE_REASON };
  return { edit: true, remove: true, reply: false, scopes };
}

export interface CalendarSource {
  id: string;
  ownerId: string;
  kind: CalendarSourceKind;
  label: string;
  color?: string;
  visible: boolean;
  writable: boolean;
  status: CalendarSourceStatus;
  error?: string;
  lastSyncAt?: number;
  /** The meeting links this account makes (google: meet; microsoft: teams once its meeting kind is known). */
  meetingKinds?: MeetingKind[];
  /** The account's calendars (absent for a feed by link, and before the first read). */
  calendars?: SourceCalendar[];
}

/** A planned run of an agent's schedule inside the listed window (computed, never stored). */
export interface AgentRun {
  scheduleId: string;
  agentId: string;
  title: string;
  at: number;
}

/**
 * calendar.list: the window's rows (events, and a 'todo' row per to-do with a time – the person's, the agents' on the AI
 * lane, and finished ones at the time they were done), the tasks those rows show, the agents' runs, the zone all day math
 * uses, sources not synced for > 24 h.
 */
export interface CalendarList {
  events: CalendarEvent[];
  tasks: Task[];
  agentRuns: AgentRun[];
  tz: string;
  staleSources: string[];
}

/** calendar.add: a click into a free slot with typed or dictated text ('auto': the text decides event or to-do; default to-do). */
export type CalendarAddKind = 'auto' | 'todo' | 'event';
export const CALENDAR_ADD_KINDS: readonly CalendarAddKind[] = ['auto', 'todo', 'event'];
export interface CalendarAddInput {
  text: string;
  startAt: number;
  endAt?: number;
  kind?: CalendarAddKind;
  clientId?: string;
}

// ---------------------------------------------------------------- B-078 (D20): a person's calendar on their page

/** One entry of a person's calendar as their page shows it (titles masked where they are private there). */
export interface PersonCalendarEntry { title: string; startAt: number; endAt: number; allDay?: true; kind: 'event' | 'to-do' }

/** calendar.person: what the owner sees of a person's next days – from their PC (calendar.ask) or this one. */
export interface PersonCalendar {
  /** false: no calendar of theirs is reachable now; `note` says why (offline, none connected). */
  reachable: boolean;
  note?: string;
  /** The person's zone (their PC's). */
  tz?: string;
  entries: PersonCalendarEntry[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner: a person's (per_…) calendar for [from, to) (at most 14 days) – asked on their own PC when it is linked here. */
    'calendar.person': { params: { id: string; from: number; to: number }; result: PersonCalendar };
  }
}

/** A local calendar day 'YYYY-MM-DD' that exists (2026-02-30 does not). */
export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
