// A hidden seat's way into an outside meeting and its stay there (19.12.2026): the window opens the link, then one look each
// second until the meeting, the door or the seat itself ends it. An agent's seat (seats.ts) and a whole call's (bridge.ts) use it.
// Owns: that loop and how long a door is worth waiting at. Never: answers a test for humans – the service asking for one ends
// the visit –, a call, a voice, or the words people read.

import type { MeetingAsk, MeetingLink, MeetingPhase, MeetingTell } from '../../../shared/model/outside-meeting.ts';
import type { Assist } from './assist.ts';

export const LOOK_MS = 1_000;
const DOOR_MS = 10 * 60_000;
/** Looks in a row that failed or found the meeting over: a page that draws itself anew has no leave button for a moment either. */
const LOST_LOOKS = 5;
/** Looks in a row without getting anywhere before a model is asked for a step, and how many steps one visit may ask for. */
export const STUCK_LOOKS = 8;
export const ASSIST_STEPS = 8;
/** In a lobby the model is asked again once the page's controls change, else after this many rounds of STUCK_LOOKS. */
export const LOBBY_ROUNDS = 8;
/** A lobby has its own count of asks, enough for the whole wait at the door, never closer than this many rounds. */
export const LOBBY_STEPS = 20;
export const LOBBY_GAP = 4;

export interface DoorDeps {
  meeting: (ask: MeetingAsk) => Promise<MeetingTell>;
  warn: (text: string, details: Record<string, unknown>) => void;
  wait?: (ms: number) => Promise<void>;
  /** Assisted setup; absent, only the fixed words of main count. */
  assist?: Assist;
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

interface Setup {
  stuck: number; steps: number; lobbySteps: number; waiting: boolean;
  /** An ending the model read once; it counts when the next answer says the same. */
  said?: MeetingPhase;
  /** The controls the model saw last, and the rounds in a lobby since. */
  seen?: string; rounds: number;
  /** The last answer asked for what only a person may press. */
  needed?: true;
}

/** One step of assisted setup. It never ends a visit by failing: without it the seat stays where the fixed words left it. */
async function assisted(deps: DoorDeps, seat: Visitor, setup: Setup): Promise<void> {
  try {
    const { view } = await deps.meeting({ seat: seat.id, do: 'controls' });
    if (!view || (!view.controls.length && !view.text)) return; // still loading: no step spent
    // A lobby is asked about again only for a page that changed: a clock in its text is no change.
    const controls = JSON.stringify(view.controls);
    if (setup.waiting && !setup.said && ++setup.rounds < (controls === setup.seen ? LOBBY_ROUNDS : LOBBY_GAP)) return;
    setup.seen = controls;
    setup.rounds = 0;
    if (setup.waiting) setup.lobbySteps++; else setup.steps++;
    const step = await deps.assist!(view);
    if (!step || seat.over) return;
    const { said, needed } = setup;
    setup.said = setup.needed = undefined;
    if (step.action === 'wait') return;
    if (step.action === 'state') {
      if (step.state === 'waiting') { setup.waiting = true; seat.phase = 'waiting'; }
      else if (step.state === 'in') seat.phase = (await deps.meeting({ seat: seat.id, do: 'inside' })).phase ?? seat.phase; // only with a way to leave
      else if (said === step.state) seat.phase = step.state; // one wrong answer ends no visit
      else setup.said = step.state;
      return;
    }
    if (setup.steps < ASSIST_STEPS) setup.waiting = false; // with the setup steps used up, only the lobby's looks are left
    const label = view.controls.find((one) => one.n === step.control)!.label;
    const { needs } = await deps.meeting({ seat: seat.id, do: 'act', action: step.action, control: step.control, label });
    if (!needs) return;
    if (!needed && setup.steps < ASSIST_STEPS) { setup.needed = true; return; } // one wrong answer ends no visit
    seat.phase = 'refused';
    seat.why = `a person is needed: the page's next step is "${needs}", which I do not do`;
  } catch (error) {
    deps.warn('outside meeting: assisted setup failed', { seat: seat.id, service: seat.meeting.service, error: reason(error) });
  }
}

/** Resolves once the visit is over – `phase`, `words` and `why` say how – or the seat was closed (`over`). `looked`: after each look, at the door or inside. */
export async function visit(deps: DoorDeps, seat: Visitor, looked: () => Promise<void>, camera?: true): Promise<void> {
  let inside = false;
  const setup: Setup = { stuck: 0, steps: 0, lobbySteps: 0, waiting: false, rounds: 0 };
  // In this beta a model helps on other meeting pages only, not on Meet, Teams or Zoom.
  const assist = seat.meeting.service === 'web' && deps.assist;
  try {
    await deps.meeting({ seat: seat.id, do: 'open', link: seat.meeting.url, name: seat.name, ...(camera ? { camera } : {}) });
    for (let door = 0, lost = 0, since = Date.now(); !seat.over; await waited(deps, LOOK_MS)) {
      const seen = await deps.meeting({ seat: seat.id, do: 'look' }).catch((error: unknown) => { if (++lost >= LOST_LOOKS) throw error; return null; });
      if (seat.over) return;
      if (!seen?.phase) continue;
      if (seen.stopped) seat.sharing = undefined; // told once
      if (seen.phase === 'ended' && ++lost < LOST_LOOKS) continue;
      lost = 0;
      seat.phase = seen.phase;
      seat.words = seen.words;
      if (seen.phase !== 'joining') { setup.stuck = 0; setup.waiting = false; setup.said = setup.needed = undefined; }
      else {
        if (setup.waiting) seat.phase = 'waiting'; // the model read a lobby the words do not know
        if (assist && !inside && (setup.waiting ? setup.lobbySteps < LOBBY_STEPS : setup.steps < ASSIST_STEPS) && ++setup.stuck >= STUCK_LOOKS) {
          setup.stuck = 0;
          await assisted(deps, seat, setup); // also in that lobby: it may have let the seat in meanwhile
          if (seat.over) return;
        }
      }
      inside ||= seat.phase === 'in';
      if (seat.phase !== 'in' && !atDoor(seat.phase)) return;
      await looked();
      // By the clock too: a page that answers slowly must not stretch the wait.
      if (!inside && ((door += LOOK_MS) >= DOOR_MS || Date.now() - since >= DOOR_MS)) { seat.phase = 'refused'; seat.why = `nobody there opened the door for ${DOOR_MS / 60_000} minutes`; return; }
    }
  } catch (error) {
    if (seat.over) return;
    seat.phase = inside ? 'ended' : 'refused';
    seat.why = reason(error);
    deps.warn('outside meeting failed', { seat: seat.id, service: seat.meeting.service, error: seat.why });
  }
}
