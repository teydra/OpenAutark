// Whether the page that shares is still there. Only an echo proves it: each reply to
// the page carries a new stamp, and its next word names the newest one it has read.
// A word that was long on its way counts from the stamp it names, never from its arrival.
// Owns: stamps, lease and the question to the page. Never: consent or anybody's words.

import { realTimers } from '../../flow/timers.ts';

/** The page answers about 1 s after each reply (ui/chat/call/room-speech.ts): on a line that
 * needs a second there and back, two echoes still fit. Later than this it counts as gone. */
export const LEASE = 5_000;
const MAX_OPEN = 16;

/** Neither clock alone will do: the PC's own can be set back, the other may stand while it sleeps. */
export interface Moment { wall: number; mono: number }

export function momentOf(wall: number): Moment {
  return { wall, mono: performance.now() };
}

/** By the clock on which more time passed. A moment that now lies ahead has no age: it proves nothing any more. */
export function ageOf(then: Moment | undefined, wall: number): number {
  if (!then || wall < then.wall) return Infinity;
  return Math.max(wall - then.wall, performance.now() - then.mono);
}

interface Question { after: number; at: Moment; answer(there: boolean): void }

export class PageThere {
  private readonly now: () => number;
  private last = 0;
  /** Stamps that went out and were not named yet. */
  private readonly open = new Map<number, Moment>();
  /** When the newest stamp the page named went out: it was there after that. */
  private seen?: Moment;
  private readonly questions = new Set<Question>();

  constructor(now: () => number) { this.now = now; }

  /** For a reply that goes out now. */
  stamp(): number {
    if (this.open.size >= MAX_OPEN) this.open.delete(this.open.keys().next().value!);
    this.open.set(++this.last, momentOf(this.now()));
    return this.last;
  }

  /** The page named a stamp. One never given, or older than one it named before, says nothing. */
  heard(stamp: number): void {
    const at = this.open.get(stamp);
    if (!at) return;
    for (const old of this.open.keys()) if (old <= stamp) this.open.delete(old);
    this.seen = at;
    for (const one of [...this.questions]) {
      if (stamp > one.after) one.answer(ageOf(one.at, this.now()) < LEASE);
    }
  }

  still(): boolean {
    return ageOf(this.seen, this.now()) < LEASE;
  }

  /** What the page said before the question proves nothing: it may have closed right after.
   * Only an echo of a stamp that went out after it counts. */
  again(): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const one: Question = {
      after: this.last, at: momentOf(this.now()),
      answer: (there) => {
        realTimers.clear(timer);
        this.questions.delete(one);
        resolve(there);
      },
    };
    const timer = realTimers.set(() => one.answer(false), LEASE);
    this.questions.add(one);
    return promise;
  }

  gone(): void {
    this.open.clear();
    this.seen = undefined;
    for (const one of [...this.questions]) one.answer(false);
  }
}
