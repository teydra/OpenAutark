// Whether an answer had any sound on the person's device. The provider says what the voice spoke, but its sound runs from it
// straight to the device, which counts the sound it gives to its speaker. After an answer the runtime asks (ARRIVAL), and the
// device says how long ago there was sound; none since the answer began means it was lost on the way there or in the player,
// and the person heard a dead voice. It counts as a mute one then (voice-calls.ts renews it) and says the answer again.
// A device offers to count once it heard the voice, so an older page and a browser whose count does not move never do; one that
// does not reply, for its page sleeps or it plays nothing itself, is not judged.
// Owns: which answers are asked about, and the judgement. Never: the asking itself, the renewal.

import type { Timers } from '../../flow/timers.ts';
import { sayAgain } from './heard-mark.ts';
import type { Held } from './voice-held.ts';

/** Shorter answers are not asked about: a word or two may be too quiet to count. */
const MIN_WORDS = 6;
/** An answer's words may be written before its sound is through. */
const ASK_MS = 2_000;
/** Sound this long before the answer began may be its own: the two are timed on different devices. */
const SLACK_MS = 2_000;

/** What one voice's answers are judged by; set once its device offers to count. */
export interface Arrival { began?: number; asked?: { text: string; began: number }; timer?: unknown }

export function answerBegins(held: Held, now: number): void {
  if (held.arrival) held.arrival.began = now;
}

/** An answer ended; `whole`: nothing cut it. `ask` runs once its sound had the time to arrive. */
export function answerEnds(held: Held, text: string, whole: boolean, timers: Timers, ask: () => void): void {
  const arrival = held.arrival;
  const began = arrival?.began;
  if (!arrival || began === undefined) return;
  arrival.began = undefined;
  if (!whole || text.split(/\s+/).length < MIN_WORDS) return;
  timers.clear(arrival.timer);
  arrival.timer = timers.set(() => { arrival.asked = { text, began }; if (!held.closed) ask(); }, ASK_MS);
}

/** The device's word: without `ms` its offer to count, else how long ago there was sound. True: the last answer had none, and the voice is to be renewed. */
export function neverArrived(held: Held, ms: unknown, now: number): boolean {
  const arrival = (held.arrival ??= {});
  const asked = arrival.asked;
  if (typeof ms !== 'number' || !asked || held.muteTimer !== undefined) return false; // a renewal runs already
  arrival.asked = undefined;
  if (now - ms >= asked.began - SLACK_MS) { held.renews = 0; return false; } // it is heard: an earlier renewal does not count against it
  held.proven = false;
  held.pending.push(sayAgain(asked.text));
  return true;
}
