// How often in a minute something may be asked of the desk (My ID, joining).
// Owns: the counts of this minute, by name. Never: what a name stands for, or what happens to one that is too many.

import type { Clock } from '../../contracts.ts';

const MINUTE = 60_000;

export class Rate {
  readonly #clock: Clock;
  /** Of this minute alone: the names of the last one are gone. */
  readonly #counts = new Map<string, number>();
  #from = 0;

  constructor(clock: Clock) { this.#clock = clock; }

  /** False: this one is too many. */
  take(what: string, most: number): boolean {
    const free = this.free(what, most);
    this.#counts.set(what, (this.#counts.get(what) ?? 0) + 1);
    return free;
  }

  /** The same without counting it: for what counts only once it has failed. */
  free(what: string, most: number): boolean {
    const now = this.#clock.now();
    if (now - this.#from >= MINUTE || now < this.#from) { this.#from = now; this.#counts.clear(); } // also when the clock was set back
    return (this.#counts.get(what) ?? 0) < most;
  }
}