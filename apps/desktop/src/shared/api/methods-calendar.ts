// RPC contract part (B-041, Quests round 20.11.2026): the Tasks page's calendar (shared/model/calendar.ts). Handlers: runtime/rpc/handlers/calendar.ts,
// delegating to services.calendar / services.calendarSources ('unavailable' while one is missing). Tiers: the
// person's own rows (list, add, move, remove) with 'todo' – a To-do-only phone plans its day too; reading the
// connected calendars with 'settings'; adding, changing, syncing and connecting them stays with the owner (an ICS
// address, the Google / Microsoft sign-in and a CalDAV password are credentials of this PC); view and sync are the
// person's alone, as are changes of connected entries (write, delete, reply): an agent is refused – they reach the person's
// Google calendar over REST. No person variants in this build (a colleague's
// own calendar comes later). Merged into Methods by module augmentation (methods.ts is at its size limit).
// Owns: these method shapes. Never: behaviour.

import type { CaldavInput, CalendarAccountState, CalendarEvent, CalendarList, CalendarSource, MeetingInput, MeetingReply, SeriesScope } from '../model/calendar.ts';
import type { TaskView } from '../model/tasks.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** 'todo': the owner's rows overlapping [from, to) (at most 62 days) – events, their to-dos with a time, done ones at the time
     *  they were done, the agents' to-dos on the AI lane – with the tasks those rows show, the agents' runs, the zone and stale
     *  sources; with `agentId` only that agent's to-dos and runs, capped for it alone (the agent page's Day). */
    'calendar.list': { params: { from: number; to: number; agentId?: string }; result: CalendarList };
    /** 'todo': a click into a free slot – 'auto' lets the text decide; a to-do is the person's line at that time (tasks/quick.ts quickCreate's flow). */
    'calendar.add': { params: { text: string; startAt: number; endAt?: number; kind?: 'auto' | 'todo' | 'event'; clientId?: string }; result: { event: CalendarEvent; task?: TaskView } };
    /** 'todo': moves a row made on `rev` ('conflict' when it changed since): an event becomes the person's (pinned), a to-do gets that time. */
    'calendar.move': { params: { id: string; startAt: number; endAt: number; rev: number }; result: CalendarEvent };
    /** 'todo': removes an event; a to-do only loses its time (the to-do stays). */
    'calendar.remove': { params: { id: string }; result: void };
    /** The person only: creates an entry in a connected calendar, or changes the one `id` names as it was at `rev` ('conflict' when it changed since). */
    'calendar.write': { params: MeetingInput & { id?: string; sourceId?: string; calendarId?: string; clientId?: string; scope?: SeriesScope; rev?: number }; result: CalendarEvent };
    /** The person only: deletes a connected calendar's entry (the organizer: cancels it); `scope` 'all': the whole series. */
    'calendar.delete': { params: { id: string; scope?: SeriesScope; rev?: number; reason?: string }; result: void };
    /** The person only: answers an invitation; no result when a declined entry left the calendar. */
    'calendar.reply': { params: { id: string; answer: MeetingReply; scope?: SeriesScope; comment?: string }; result: CalendarEvent | undefined };
    /** The person only: their calendar is on screen with [from, to) (`visible`), or no longer; `front`: the app just came to the front. */
    'calendar.view': { params: { visible: boolean; from?: number; to?: number; front?: boolean }; result: void };
    /** 'settings': the connected calendars (no addresses, no tokens). */
    'calendar.sources': { params: void; result: CalendarSource[] };
    /** Owner: a read-only calendar by its ICS address (stored in the vault, bound to its host); `room` (a room's name or room:… id): it belongs to that room. */
    'calendar.addIcs': { params: { url: string; label?: string; room?: string }; result: CalendarSource };
    /** Owner: a source's label, visibility or colour. */
    'calendar.updateSource': { params: { id: string; label?: string; visible?: boolean; color?: string }; result: CalendarSource };
    /** Owner: removes a source and its mirrored rows. */
    'calendar.removeSource': { params: { id: string }; result: void };
    /** The person only: syncs one source now (or all). */
    'calendar.sync': { params: { id?: string }; result: CalendarSource[] };
    /** Owner: Google configured / connected; `waiting` while the consent is open, `error` the last connect failure. */
    'calendar.google': { params: void; result: CalendarAccountState };
    /** Owner: starts the Google consent in the system browser (loopback + PKCE); the source appears once it completes. */
    'calendar.connectGoogle': { params: { clientId?: string }; result: { authUrl: string } };
    /** Owner: Outlook.com / Microsoft 365 (Teams meetings) configured / connected, like calendar.google. */
    'calendar.microsoft': { params: void; result: CalendarAccountState };
    /** Owner: starts the Microsoft sign-in in the system browser (loopback + PKCE); clientId = the person's own Microsoft app (a public client, no secret). */
    'calendar.connectMicrosoft': { params: { clientId?: string }; result: { authUrl: string } };
    /** Owner: a CalDAV calendar (iCloud, Fastmail, Nextcloud, GMX, web.de, Posteo, mailbox.org …) by address and app password (the password goes into the vault and never comes back); server when the address does not tell it. */
    'calendar.addCaldav': { params: CaldavInput; result: CalendarSource };
  }
}

export {};
