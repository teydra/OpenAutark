// Where a new device's request was refused lately (My ID, joining). The refused one may be the person's own, so the desk tries no
// digits there: until five minutes after the last refusal, whatever is held by then.
// Owns: the marks and their time. Never: whether a refusal counts, which requests digits are tried against (desk.ts).

import type { Timers } from '../../flow/timers.ts';
import { OPEN_MS } from './words.ts';

export class Refused {
  readonly #timers: Timers;
  readonly #changed: () => void;
  readonly #marks = new Map<'server' | 'near', ReturnType<Timers['set']>>();

  constructor(timers: Timers, changed: () => void) { this.#timers = timers; this.#changed = changed; }

  at(place: 'server' | 'near'): boolean { return this.#marks.has(place); }

  mark(place: 'server' | 'near'): void {
    const before = this.#marks.get(place);
    if (before !== undefined) this.#timers.clear(before);
    this.#marks.set(place, this.#timers.set(() => { this.#marks.delete(place); this.#changed(); }, OPEN_MS));
    if (before === undefined) this.#changed();
  }

  stop(): void {
    for (const timer of this.#marks.values()) this.#timers.clear(timer);
    this.#marks.clear();
  }
}
