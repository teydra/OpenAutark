// The last words before a hang-up (hand check 07.12.2026 F2): a sentence said < 1 s before the person hung up was lost –
// Live's transcript of it comes 1.0–1.3 s after the speech, and the call's voice closed with the hang-up. Now the session
// drains (LiveVoiceSession.drain): the voice is silent at once, the session waits up to LAST_WORDS_MS for that transcript,
// it goes out as a heard line like any other, and then the call's voice ends.
// Owns: the wait and its timer, and the longest anybody waits for a session's drain. Never: what ends the wait
// (live-webrtc.ts), the hub's own wait (live/hub.ts close).

import { LAST_WORDS_MS, type LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import { LAST_TURN_MAX_MS, type LastAsk } from './last-turn.ts';

export type Later = (ms: number, run: () => void) => { stop(): void };

/** A timer that never holds the process open. */
export const later: Later = (ms, run) => { const timer = setTimeout(run, ms); timer.unref?.(); return { stop: () => clearTimeout(timer) }; };

/** A session's last words and last turn are over by then, also when it never says so. */
export const DRAIN_MAX_MS = LAST_WORDS_MS + LAST_TURN_MAX_MS + 1_000;

/** One wait for the last words: started once (a second start gets the same wait), ended by the line, a close or the time. */
export class LastWords {
  private wait: Promise<void> | null = null;
  private done: (() => void) | null = null;
  private timer: { stop(): void } | null = null;

  get on(): boolean { return this.wait !== null; }

  /** Starts the wait; at `maxMs` `atTime` runs (what was heard so far goes out), then the wait ends. */
  start(maxMs: number, timers: Later, atTime: () => void): Promise<void> {
    if (this.wait) return this.wait;
    this.wait = new Promise<void>((resolve) => { this.done = resolve; });
    this.timer = timers(maxMs, () => {
      this.timer = null;
      try { atTime(); } catch { /* that line is lost; the wait ends all the same */ }
      this.end();
    });
    return this.wait;
  }

  end(): void {
    this.timer?.stop();
    this.timer = null;
    const done = this.done;
    this.done = null;
    done?.();
  }
}

/** The call ended (hung up): `end` runs once the session's last words went out (with `ask`: and its last turn is over, last-turn.ts), at once for a session without drain. */
export function afterLastWords(session: LiveVoiceSession | undefined, timers: Timers, end: () => void, ask?: LastAsk): void {
  const drain = drained(session, timers, ask);
  if (drain) void drain.then(end);
  else end();
}

/** The session's drain as a wait that always ends: a drain that fails is over, one that hangs is over after DRAIN_MAX_MS. Undefined: nothing to wait for. */
export function drained(session: LiveVoiceSession | undefined, timers: Timers, ask?: LastAsk): Promise<void> | undefined {
  let drain: Promise<void> | undefined;
  try { drain = session?.drain?.(LAST_WORDS_MS, ask); } catch { return undefined; }
  if (!drain) return undefined;
  const going = drain;
  return new Promise((resolve) => {
    const timer = timers.set(resolve, DRAIN_MAX_MS);
    const over = () => { timers.clear(timer); resolve(); };
    going.then(over, over);
  });
}
