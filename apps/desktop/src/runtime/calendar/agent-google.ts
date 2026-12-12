// What agents see of a Google calendar. The person's own view keeps a synced copy (sources/google.ts); agents never read
// it: their entries and busy times of a Google calendar come live through the door (google-mcp.ts), or the answer says in
// one line why they cannot. The synced rows never reach an agent (agent-view.ts agentRows, the one rule).
// Owns: that exchange. Never: reads the synced copy of a Google calendar, or stores what the door answered.

import { WorkforceError } from '../../shared/errors.ts';
import type { CalendarEvent, CalendarSource } from '../../shared/model/calendar.ts';
import { profileZone } from '../context/time.ts';
import type { AgentTurn } from './consent.ts';
import { originOf } from './google-mcp.ts';
import { rowOf, takesTime } from './google-mcp-events.ts';
import { localAvailability, type Availability, type MemberServices } from './members.ts';
import type { Span } from './rules.ts';

export interface GoogleRead {
  rows: CalendarEvent[];
  /** The times these take (a free or all-day entry takes none). */
  busy: Span[];
  /** Where it came from (memory expires and deletes by it). */
  origins: string[];
  /** One line per Google calendar that could not be read, or not whole. */
  notes: string[];
}

export type GoogleServices = Pick<MemberServices, 'calendarSources' | 'calendarAgents' | 'settings'>;

/** The Google calendars the door reads for `ownerId`. */
export const googleSources = (s: Pick<MemberServices, 'calendarSources'>, ownerId: string): CalendarSource[] =>
  (s.calendarSources?.list(ownerId) ?? []).filter((source) => source.kind === 'google');

/** A Google connection as an agent may name it: the account. Any other label is a calendar name the sync client read. */
export const googleName = (label: string): string => (label.includes('@') ? label : 'Google Calendar');

const overlaps = (row: { startAt: number; endAt: number }, from: number, to: number) => row.startAt < to && row.endAt > from;

/** The Google calendars of `ownerId` in [from, to), read live for `turn`. */
export async function readGoogle(s: GoogleServices, turn: AgentTurn, ownerId: string, from: number, to: number, signal?: AbortSignal): Promise<GoogleRead> {
  const out: GoogleRead = { rows: [], busy: [], origins: [], notes: [] };
  for (const source of googleSources(s, ownerId).filter((one) => one.visible)) {
    const door = s.calendarAgents;
    if (!door) { out.notes.push(`${googleName(source.label)}: agents cannot read Google Calendar here.`); continue; }
    try {
      const zone = profileZone(s);
      const read = await door.events(turn, source.id, { from, to, zone }, signal);
      out.origins.push(read.origin);
      for (const event of read.events) {
        const row = rowOf(source, event, zone);
        if (!row || row.meeting?.response === 'declined' || !overlaps(row, from, to)) continue;
        out.rows.push(row);
        if (takesTime(event) && !row.allDay) out.busy.push({ startAt: row.startAt, endAt: row.endAt });
      }
      if (read.more) out.notes.push(`${googleName(source.label)}: more events than I read; ask for fewer days.`);
    } catch (error) {
      if (!(error instanceof WorkforceError)) throw error;
      out.notes.push(`${googleName(source.label)}: ${error.message}`);
    }
  }
  return out;
}

/** readGoogle once per owner for a whole tool call, over [from, to): one request serves the entries and every day's gaps. */
export type GoogleReader = ((ownerId: string) => Promise<GoogleRead>) & { turn: AgentTurn };
export function googleReader(s: GoogleServices, turn: AgentTurn, from: number, to: number, signal?: AbortSignal): GoogleReader {
  const held = new Map<string, Promise<GoogleRead>>();
  const reader = (ownerId: string) => {
    let read = held.get(ownerId);
    if (!read) held.set(ownerId, (read = readGoogle(s, turn, ownerId, from, to, signal)));
    return read;
  };
  return Object.assign(reader, { turn });
}

/** A member's availability on this PC as an agent may know it: the live Google times in (the synced rows are out already). */
export async function agentAvailability(s: MemberServices, ownerId: string, from: number, to: number, room: boolean, google: (ownerId: string) => Promise<GoogleRead>): Promise<Availability> {
  const local = localAvailability(s, ownerId, from, to, room);
  if (!googleSources(s, ownerId).length) return local;
  const read = await google(ownerId);
  const rows = read.rows.filter((row) => overlaps(row, from, to));
  const busy = read.busy.filter((span) => overlaps(span, from, to));
  const byStart = (a: Span, b: Span) => a.startAt - b.startAt || a.endAt - b.endAt;
  return {
    ...local, busy: [...local.busy, ...busy].sort(byStart), fixed: [...local.fixed, ...busy].sort(byStart), rows: [...(local.rows ?? []), ...rows],
    ...(read.origins.length ? { origins: read.origins } : {}), ...(read.notes.length ? { notes: read.notes } : {}),
  };
}

export { originOf };
