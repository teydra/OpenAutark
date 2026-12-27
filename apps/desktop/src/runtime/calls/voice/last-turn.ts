// The voice's silent last turn (2.1.197): the call ended and no agent of ours ended it – the person hung up, the meeting closed,
// the line dropped. For the people it is over at once. The live voice, which has the whole call in its session, stays a moment
// longer without a microphone and without playback, is told that nobody hears it any more, and may still hand something over.
// It follows the last words (last-words.ts) and ends for certain: when the voice has nothing more, at the latest after
// LAST_TURN_MAX_MS, so no session stays open on the plan.
// Owns: when a last turn is due, its clock, its ask, and whether a hand-over in it only repeats one. Never: the session
// (live-webrtc.ts), which voice gets one (parting.ts), the delivery to an agent (live/bridge.ts).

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

/** One session's last turn: it runs once, after the last words, and ends by the voice's silence, a close, a later drain(0) or LAST_TURN_MAX_MS. */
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

  /** The voice would be asked if the last words' wait ended now. */
  private get due(): boolean { return !this.on && !this.closed && Boolean(this.ask?.()); }

  /**
   * The person's turn is over: the wait for their last `words` ends if the voice is asked next, because its last turn catches what
   * still comes. Judged only after all that came in with the same packet: a hand-over right behind leaves nothing to ask for.
   */
  follows(words: { readonly on: boolean; end(): void }): void {
    if (words.on) queueMicrotask(() => { if (this.due) words.end(); });
  }

  /** One is wanted (whoever says so first); without this there is none. */
  want(ask: LastAsk | undefined): void { this.ask ??= ask; }

  /**
   * The last words' wait and then the last turn as one promise, the same for every caller. `tell` gives the voice the ask;
   * `atEnd` runs before the voice goes: what was heard meanwhile is a line only while the call still takes one.
   */
  after(words: Promise<void>, later: Later, tell: (text: string) => void, atEnd: () => void): Promise<void> {
    return (this.whole ??= words.then(() => this.start(later, tell)).then(atEnd));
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

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Is `request`, word for word, one the agent was already `given` in this call? Only that is a repeat for sure: "the report to
 * Bob" shares nearly every word with "the report to Anna". Whatever else sounds alike goes to the agent, with what it has.
 * The agent's own `name` in front only calls it ("Ava, book the table") and does not count.
 */
export function sameRequest(request: string, given: readonly string[], name = ''): boolean {
  const own = new Set(wordsOf(name));
  const plain = (text: string) => { const words = wordsOf(text); while (words.length && own.has(words[0])) words.shift(); return words.join(' '); };
  const words = plain(request);
  return !words || given.some((text) => plain(text) === words); // no words: nothing to do
}

/** Could this line of the person ask for `request` again? Half of its words are enough: a wrong yes costs a look, a wrong no the work. */
export function asksAgain(line: string, request: string): boolean {
  const said = new Set(wordsOf(line));
  const words = [...new Set(wordsOf(request))];
  return words.length > 0 && words.filter((word) => said.has(word)).length * 2 >= words.length;
}
