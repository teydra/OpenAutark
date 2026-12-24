// How often in a minute something may be asked of the desk (My ID, joining). What costs signatures costs a stranger his turn.
// Owns: the counts, by name. Never: what a name stands for, or what happens to one that is too many.

import type { Clock } from '../../contracts.ts';

export class Rate {
  readonly #clock: Clock;
  readonly #rows = new Map<string, { from: number; count: number }>();

  constructor(clock: Clock) { this.#clock = clock; }

  /** False: this one is too many. A clock that was set back starts a new minute. */
  take(what: string, most: number): boolean {
    const now = this.#clock.now();
    const row = this.#rows.get(what);
    if (!row || now - row.from >= 60_000 || now < row.from) { this.#rows.set(what, { from: now, count: 1 }); return true; }
    return ++row.count <= most;
  }
}
