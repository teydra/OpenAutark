// Meetings whose time is over are tidied a day later: an invite-only meeting is archived (its lines stay in the archive), a
// company room stays and only loses its time. The wait counts from the later of the end and the last line, nothing happens
// while a call runs in it, and never on an employee's PC: the company's own decides.
// Owns: that tidying. Never: deletes a chat or a line.

import { SYSTEM_ID } from '../../shared/ids.ts';
import { callRunning } from '../calls/call-row.ts';
import type { RuntimeServices } from '../contracts.ts';
import { isSeat } from '../devices/sync/home.ts';
import type { ClockSource, RuntimeClock } from '../wakes/clock.ts';
import { timedMeetings, type TimedMeeting } from './meetings.ts';

/** How long an ended meeting stays as it is. */
export const KEEP_ENDED_MS = 24 * 60 * 60_000;
/** A meeting that is due but has a call running, or could not be tidied, is looked at again after this. */
const RETRY_MS = 15 * 60_000;

export type CleanupDeps = Pick<RuntimeServices, 'db' | 'chats' | 'clock' | 'bus'> & Partial<Pick<RuntimeServices, 'log'>>;

export class MeetingCleanup implements ClockSource {
  private readonly s: CleanupDeps;
  /** Due ones that waited: not before this. */
  private readonly later = new Map<string, number>();

  constructor(deps: CleanupDeps) { this.s = deps; }

  join(clock: RuntimeClock): void {
    clock.add(this);
    this.s.bus.on('conversation.upserted', (chat) => { if (chat.settings.when) clock.arm(); });
  }

  next(now: number): number | undefined {
    const moments = this.ended().map(({ meeting, from }) => Math.max(from, this.later.get(meeting.id) ?? 0));
    return moments.length ? Math.max(now, Math.min(...moments)) : undefined;
  }

  run(now: number): void {
    for (const { meeting, from } of this.ended()) {
      if (from > now || (this.later.get(meeting.id) ?? 0) > now) continue;
      this.later.set(meeting.id, now + RETRY_MS);
      try {
        if (this.inCall(meeting.id)) continue;
        // Archive first: if it fails, the time must still be there for the next attempt.
        if (meeting.access === 'restricted') this.s.chats.archive(meeting.id);
        this.s.chats.update(meeting.id, { settings: { when: undefined } }, SYSTEM_ID);
        this.later.delete(meeting.id);
      } catch (error) {
        this.s.log?.warn('ended meeting not tidied – tried again', { conversationId: meeting.id, error: String(error) });
      }
    }
  }

  /** The meetings with a time, and from when each may be tidied. */
  private ended(): Array<{ meeting: TimedMeeting; from: number }> {
    if (isSeat(this.s.db, 'ever')) return [];
    return timedMeetings(this.s.db, 0).map((meeting) => {
      const said = this.s.db.get<{ at: number | null }>(`SELECT max(created_at) AS at FROM messages WHERE conversation_id = ?
        AND (kind = 'text' OR json_extract(meta, '$.call.id') IS NOT NULL)`, [meeting.id])?.at ?? 0;
      return { meeting, from: Math.max(meeting.end, said) + KEEP_ENDED_MS };
    });
  }

  private inCall(conversationId: string): boolean {
    const calls = this.s.db.all<{ id: string }>(`SELECT json_extract(meta, '$.call.id') AS id FROM messages
      WHERE conversation_id = ? AND kind = 'status' AND json_extract(meta, '$.call.id') IS NOT NULL ORDER BY created_at DESC LIMIT 3`, [conversationId]);
    return calls.some((call) => callRunning(this.s, conversationId, call.id));
  }
}
