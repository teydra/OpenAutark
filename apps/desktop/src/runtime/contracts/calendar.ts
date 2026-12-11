// B-041 / Quests round 20.11.2026: the calendar and its connected sources as optional
// members of RuntimeServices (merged by module augmentation, like the other late additions in this folder).
// Implemented by runtime/calendar/service.ts, runtime/calendar/sources/index.ts; wired in
// compose/calendar.ts. Missing = not wired (fakes): the RPC handlers answer 'unavailable', other callers skip.
// Owns: these interfaces and the member declarations. Never: behaviour.

import type {
  CaldavInput, CalendarAccountState, CalendarAddInput, CalendarEvent, CalendarList, CalendarSource, FreeBusy, MeetingInput, MeetingReply, WriterStatus,
} from '../../shared/model/calendar.ts';
import type { TaskView } from '../../shared/model/tasks.ts';

export interface CalendarService {
  /** `agentId`: only that agent's runs (no rows), capped for it alone. */
  list(ownerId: string, from: number, to: number, agentId?: string): CalendarList;
  /** A click into a free slot: an appointment, or the person's to-do at that time (the line's one intake, tasks/quick.ts). */
  add(input: CalendarAddInput, by: string): Promise<{ event: CalendarEvent; task?: TaskView }>;
  /** A move made on `rev` ('conflict' when the row changed since); an event becomes setBy 'person', a to-do row moves its `at`. */
  move(id: string, startAt: number, endAt: number, rev: number, by: string): CalendarEvent;
  /** Removes an event; a to-do row only loses its time (the to-do stays). */
  remove(id: string, by: string): void;
  /** Busy spans of a member in [from, to): timed events and the open to-dos with a time. */
  busy(ownerId: string, from: number, to: number): Array<{ startAt: number; endAt: number }>;
  /** Sources mirror hook: every local change of a row – a to-do's time too – or its removal. Returns the unsubscribe. */
  onLocalChange(listener: (event: CalendarEvent | { removed: string }) => void): () => void;
}

export interface CalendarSources {
  list(ownerId: string): CalendarSource[];
  /** The owner's calendars and every room's (owner room:…), for Settings › Calendar. */
  listWithRooms(ownerId: string): CalendarSource[];
  /** `room` (B-078, D20): a room:… id (calendar/members.ts roomId) – the calendar then belongs to that room, not to `by`. */
  addIcs(input: { url: string; label?: string; room?: string }, by: string): Promise<CalendarSource>;
  update(id: string, patch: { label?: string; visible?: boolean; color?: string }, by: string): CalendarSource;
  remove(id: string, by: string): Promise<void>;
  /** One source now, or every source; `reason` for the log ('start', 'resume', 'button' …). */
  sync(id?: string, reason?: string): Promise<CalendarSource[]>;
  /** Before an agent reads: syncs what is older than 2 minutes (8 s at most). Undefined: current; else it may be from `since`. */
  freshen(ownerIds: readonly string[]): Promise<{ since?: number } | undefined>;
  /** Refresh just the source of a whole-event update; false if missing, failed or timed out. */
  refreshForWrite(sourceId: string): Promise<boolean>;
  /** `waiting`: a consent is open in the browser; `error`: the last connect failure (a user-safe sentence). */
  google(): CalendarAccountState;
  connectGoogle(clientId?: string): Promise<{ authUrl: string }>;
  /** 29.11.2026: Outlook.com, Microsoft 365 and Teams meetings (Microsoft Graph), like google(). */
  microsoft(): CalendarAccountState;
  connectMicrosoft(clientId?: string): Promise<{ authUrl: string }>;
  /** A CalDAV account (iCloud, Fastmail, Nextcloud …): found from the address (or `server`), checked, then synced. */
  addCaldav(input: CaldavInput, by: string): Promise<CalendarSource>;
  /** A stored calendar row by id (a connected calendar's copy or the app's own event); undefined: none. */
  row(rowId: string): CalendarEvent | undefined;
  /** The source the AI's entries go into: `sourceId`, else the owner's first connected calendar that can write now; else why none. */
  writer(ownerId: string, sourceId?: string): { source: CalendarSource } | { reason: string };
  /** Why the AI's entries cannot go into this calendar now, with the way out (undefined: they can). */
  whyNot(sourceId: string): string | undefined;
  /** Google: which PC writes to the account of `sourceId` and whether this one may now, with the one-line reason when not. */
  writerStatus(sourceId: string): WriterStatus;
  /** Google: the person or an agent chooses the PC that writes (default: this one); needs every PC of the person on to confirm. */
  chooseWriter(sourceId: string, pc?: string, cutOff?: boolean): WriterStatus;
  /** Creates (no `rowId`) or changes (`rowId`: a row of a connected calendar the person organizes) an entry there; the row as it is now. */
  putMeeting(ownerId: string, input: MeetingInput, options?: { rowId?: string; sourceId?: string }): Promise<CalendarEvent>;
  /** Removes the entry a row is the copy of (the organizer's removal cancels it for everyone, with `reason` where the calendar takes one). */
  removeMeeting(rowId: string, reason?: string): Promise<void>;
  /** Answers the invitation a row is the copy of; the row as it is now (undefined: it left the calendar). */
  replyMeeting(rowId: string, answer: MeetingReply, comment?: string): Promise<CalendarEvent | undefined>;
  /** Other people's busy times by address, through the owner's calendars that can tell (Microsoft); `unknown` where none can. */
  freeBusy(ownerId: string, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]>;
}

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** B-041: the members' local calendar (events; to-dos with a time read from their tasks); missing = not wired (fakes). */
    calendar?: CalendarService;
    /** B-041: connected calendars (ICS, Google); missing = not wired. */
    calendarSources?: CalendarSources;
  }
}
