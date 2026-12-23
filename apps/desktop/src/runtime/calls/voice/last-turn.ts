// The voice's silent last turn (2.1.197): the call ended and no agent of ours ended it – the person hung up, the meeting closed,
// the line dropped. For the people it is over at once. The live voice, which has the whole call in its session, stays a moment
// longer without a microphone and without playback, is told that nobody hears it any more, and may still hand something over.
// It follows the last words (last-words.ts) and ends for certain: when the voice has nothing more, at the latest after
// LAST_TURN_MAX_MS, so no session stays open on the plan.
// Owns: when a last turn is due, its clock, its ask, and whether a hand-over in it is one the agent already has. Never: the
// session (live-webrtc.ts), which voice gets one (parting.ts), the delivery to an agent (live/bridge.ts).

import { IDLE_MS } from './call-limits.ts';
import type { Later } from './last-words.ts';

/** The voice did nothing this long after the ask: it has nothing left (its slowest real answer to a tell began after 2.4 s). */
export const LAST_TURN_QUIET_MS = 4_000;
/** After a hand-over, or once a turn it began here is over, it gets this long for one more. */
export const LAST_TURN_MORE_MS = 2_500;
/** The last turn is over by then, whatever the voice does. */
export const LAST_TURN_MAX_MS = 8_000;

/** What the voice is told. It speaks as the voice itself, like its other rules (live/voice-context.ts). */
export const LAST_TURN_ASK = 'The call has ended. Nobody hears me any more, and nothing I say now reaches anyone. '
  + 'One thing is still possible: handing work over. If the person asked for something in this call, or I promised something, that I have not handed over yet, '
  + 'I hand it over now, in one piece, with everything needed to do it. What I handed over already is on its way, so I do not hand it over again. '
  + 'If nothing is left, I stay silent.';

/** What is known of a call that ended, once its last words are in. */
export interface CallOver {
  /** The call ended here (false: another PC has it now, or its row is gone). */
  here: boolean;
  /** An agent of ours ended it itself. */
  byAgent: boolean;
  /** How long ago somebody was last heard in it; undefined: nobody ever. */
  heardAgoMs: number | undefined;
}

/** Is a last turn due? Not in a call nobody spoke in, or that was silent so long that the voice had its time to hand over. */
export function lastTurnDue(over: CallOver): boolean {
  return over.here && !over.byAgent && over.heardAgoMs !== undefined && over.heardAgoMs < IDLE_MS;
}

/** Asked once the last words are in: what the voice is told, or undefined – no last turn. */
export type LastAsk = () => string | undefined;
/** What the voice does in its last turn: a new turn of it begins, it speaks on, it hands something over, its turn is over. */
export type LastTurnSign = 'begins' | 'speaks' | 'handed' | 'over';

/** One session's last turn: it runs once, after the last words, and ends by the voice's silence, a close or LAST_TURN_MAX_MS. */
export class LastTurn {
  private ask: LastAsk | undefined;
  private whole: Promise<void> | null = null;
  private done: (() => void) | null = null;
  private later: Later | null = null;
  private hard: { stop(): void } | null = null;
  private quiet: { stop(): void } | null = null;
  private closed = false;
  /** A turn of the voice began after the ask: only its end says that the voice is through. */
  private fresh = false;

  /** It runs now. */
  get on(): boolean { return this.done !== null; }

  /** One is wanted (whoever says so first); without this there is none. */
  want(ask: LastAsk | undefined): void { this.ask ??= ask; }

  /** The last words' wait and then the last turn as one promise, the same for every caller. `tell` gives the voice the ask. */
  after(words: Promise<void>, later: Later, tell: (text: string) => void): Promise<void> {
    return (this.whole ??= words.then(() => this.start(later, tell)));
  }

  private start(later: Later, tell: (text: string) => void): Promise<void> | undefined {
    const text = this.closed ? undefined : this.ask?.();
    if (!text) return undefined;
    const wait = new Promise<void>((resolve) => { this.done = resolve; });
    this.later = later;
    this.hard = later(LAST_TURN_MAX_MS, () => this.end());
    this.still(LAST_TURN_QUIET_MS);
    try { tell(text); } catch { this.end(); } // the line went: nobody to ask
    return wait;
  }

  sign(what: LastTurnSign): void {
    if (!this.on) return;
    if (what === 'begins') this.fresh = true;
    this.still(what === 'handed' || (what === 'over' && this.fresh) ? LAST_TURN_MORE_MS : LAST_TURN_QUIET_MS);
  }

  /** It is over, or (the session closed) there is none any more. */
  end(): void {
    this.closed = true;
    this.hard?.stop();
    this.quiet?.stop();
    this.hard = this.quiet = null;
    const done = this.done;
    this.done = null;
    done?.();
  }

  private still(ms: number): void {
    this.quiet?.stop();
    this.quiet = this.later?.(ms, () => this.end()) ?? null;
  }
}

/** So much of a request's words stand in what the agent already got: it is the same one. */
const SAME_SHARE = 0.8;
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Is `request` one of those the agent was already `given` in this call? */
export function sameRequest(request: string, given: readonly string[]): boolean {
  const words = [...new Set(wordsOf(request))];
  if (!words.length) return true; // no words: nothing to do
  return given.some((text) => {
    const had = new Set(wordsOf(text));
    return words.filter((word) => had.has(word)).length / words.length >= SAME_SHARE;
  });
}
