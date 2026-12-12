// The person's own door to their connected calendars, Google included: held by their window and phone only
// (rpc/handlers/calendar.ts, methods an agent is refused), never part of the CalendarSources contract that tools, linked
// PCs and services hold. Besides the schedule it is the one way to Google's REST API (Google's rule: agents use Google's
// Calendar MCP).
// Owns: the door's shape and how to get it. Never: behaviour (sources/index.ts).

import type { CalendarEvent, CalendarSource, MeetingInput, MeetingReply } from '../../../shared/model/calendar.ts';
import type { CalendarSources } from '../../contracts/calendar.ts';
import type { SyncWindow } from './provider.ts';
import type { PutChoice, WriteChoice } from './writes.ts';

export interface HumanCalendar {
  /** `viewer` has the calendar on screen at `range` (null: not on screen); `front`: the app just came to the front. */
  view(viewer: object, range: SyncWindow | null, front: boolean): void;
  /** The Sync button: one source or all, Google too. */
  sync(id?: string): Promise<CalendarSource[]>;
  /** The person saved something in Autark's own calendar: it goes into Google now, not with the next read. */
  saved(): void;
  /** A new entry, or a change of the one `choice.rowId` names ('conflict' when it moved on since `choice.rev`). */
  put(ownerId: string, input: MeetingInput, choice?: PutChoice): Promise<CalendarEvent>;
  remove(rowId: string, reason?: string, choice?: WriteChoice): Promise<void>;
  reply(rowId: string, answer: MeetingReply, comment?: string, choice?: WriteChoice): Promise<CalendarEvent | undefined>;
}

/** The person's door of the sources service (undefined: not wired, or a stand-in without one). */
export function humanCalendar(sources: CalendarSources | undefined): HumanCalendar | undefined {
  return (sources as (CalendarSources & { human?: HumanCalendar }) | undefined)?.human;
}
