// A hidden seat's way into an outside meeting and its stay there (19.12.2026): the window opens the link, then one look each
// second until the meeting, the door or the seat itself ends it. An agent's seat (seats.ts) and a whole call's (bridge.ts) use it.
// Owns: that loop and how long a door is worth waiting at. Never: answers a test for humans – the service asking for one ends
// the visit –, a call, a voice, or the words people read.

import type { MeetingAsk, MeetingLink, MeetingPhase, MeetingTell } from '../../../shared/model/outside-meeting.ts';

export const LOOK_MS = 1_000;
const DOOR_MS = 10 * 60_000;
/** Looks in a row that failed or found the meeting over: a page that draws itself anew has no leave button for a moment either. */
const LOST_LOOKS = 5;

export interface DoorDeps {
  meeting: (ask: MeetingAsk) => Promise<MeetingTell>;
  warn: (text: string, details: Record<string, unknown>) => void;
  wait?: (ms: number) => Promise<void>;
}

export interface Visitor {
  id: string;
  /** The name the others read. */
  name: string;
  meeting: MeetingLink;
  phase: MeetingPhase; words?: string;
  /** Why it ended, when no phase says it. */
  why?: string;
  sharing?: string;
  over: boolean;
}

export const atDoor = (phase: MeetingPhase) => phase === 'joining' || phase === 'waiting';
export const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const waited = (deps: DoorDeps, ms: number): Promise<void> => deps.wait?.(ms) ?? new Promise((done) => { setTimeout(done, ms).unref?.(); });

/** Resolves once the visit is over – `phase`, `words` and `why` say how – or the seat was closed (`over`). `looked`: after each look, at the door or inside. `open`: the window's camera – the names of a whole call, or the agent's portrait. */
export async function visit(deps: DoorDeps, seat: Visitor, looked: () => Promise<void>, open: { camera?: true; face?: string } = {}): Promise<void> {
  let inside = false;
  try {
    await deps.meeting({ seat: seat.id, do: 'open', link: seat.meeting.url, name: seat.name, ...open });
    for (let door = 0, lost = 0; !seat.over; await waited(deps, LOOK_MS)) {
      const seen = await deps.meeting({ seat: seat.id, do: 'look' }).catch((error: unknown) => { if (++lost >= LOST_LOOKS) throw error; return null; });
      if (seat.over) return;
      if (!seen?.phase) continue;
      if (seen.stopped) seat.sharing = undefined; // told once
      if (seen.phase === 'ended' && ++lost < LOST_LOOKS) continue;
      lost = 0;
      seat.phase = seen.phase;
      seat.words = seen.words;
      inside ||= seen.phase === 'in';
      if (seen.phase !== 'in' && !atDoor(seen.phase)) return;
      await looked();
      if (!inside && (door += LOOK_MS) >= DOOR_MS) { seat.phase = 'refused'; seat.why = `nobody there opened the door for ${DOOR_MS / 60_000} minutes`; return; }
    }
  } catch (error) {
    if (seat.over) return;
    seat.phase = inside ? 'ended' : 'refused';
    seat.why = reason(error);
    deps.warn('outside meeting failed', { seat: seat.id, service: seat.meeting.service, error: seat.why });
  }
}
