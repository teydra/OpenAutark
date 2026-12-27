// One thing after the other (My ID, 24.12.2026). What the person's devices say is worked off one message at a time, with a pause
// after each that is at least as long as the work was, so half of the time belongs to the rest of Autark however much comes in.
// The devices take turns: one that sends a hundred messages waits behind its own, and the others behind one of them.
// The first thing is done at once, before add() returns. Nothing is dropped here: how much may wait is for the line (line.ts),
// which ends when too much of it does, and for the accounts (patience.ts), which count a message when it comes in.
// Owns: the order and the pause. Never: what is done.

import type { Timers } from '../devices/mesh.ts';

export const PAUSE_MS = 20;
/** A clock that jumped says nothing about how long the work was. */
const LONGEST_MS = 1_000;

export class Turns {
  readonly #timers: Timers;
  readonly #now: () => number;
  /** By device; the first one is next. */
  readonly #waiting = new Map<string, (() => void)[]>();
  #pause: ReturnType<Timers['set']> | undefined;
  #at = false;
  #stopped = false;

  constructor(timers: Timers, now: () => number) { this.#timers = timers; this.#now = now; }

  /** `work` minds its own errors; one that gets out ends nothing but itself. */
  add(key: string, work: () => void): void {
    if (this.#stopped) return;
    const own = this.#waiting.get(key);
    if (own) own.push(work); else this.#waiting.set(key, [work]);
    if (!this.#at && this.#pause === undefined) this.#next();
  }

  stop(): void {
    this.#stopped = true;
    this.#waiting.clear();
    if (this.#pause !== undefined) this.#timers.clear(this.#pause);
    this.#pause = undefined;
  }

  #next(): void {
    const [first] = this.#waiting;
    if (!first) return;
    const [key, own] = first;
    const work = own.shift();
    this.#waiting.delete(key);
    if (own.length) this.#waiting.set(key, own); // behind all others
    const began = this.#now();
    this.#at = true;
    try { work?.(); } catch { /* its own matter */ } finally { this.#at = false; }
    if (this.#stopped) return;
    this.#pause = this.#timers.set(() => { this.#pause = undefined; this.#next(); }, Math.min(LONGEST_MS, Math.max(PAUSE_MS, this.#now() - began)));
  }
}
