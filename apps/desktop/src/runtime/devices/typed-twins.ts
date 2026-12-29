// One new device that asks both ways, with the server and without it: the person sees one request (29.12.2026). The old
// request carries both values of the new one, sealed. They prove nothing, since everybody at the relays reads them there: they
// only ever hide the old request, and never give it anything.
// Owns: which of the two is shown. Never: the requests themselves (person/join, company/join), digits, what is said to the other side.
// Goes with the server's half (PR 13).

import type { Timers } from '../../shared/time.ts';

/** How long an old request waits for the new one of the same device. Where no relay can be reached it is shown then. */
const WAITS = 10_000;
const MOST = 256;

/** `hidden`: the other one stands there, or may still come. `over`: the other one was answered, and this one goes with it. */
export type Twin = 'shown' | 'hidden' | 'over';

export const bothOf = ({ q, rk }: { q: string; rk: string }): string => `${q}|${rk}`;

export class Twins {
  readonly #timers: Timers;
  readonly #changed: () => void;
  readonly #here = new Set<string>();
  readonly #over = new Set<string>();
  readonly #waited = new Set<string>();
  readonly #waits = new Map<string, ReturnType<Timers['set']>>();

  constructor(timers: Timers, changed: () => void) {
    this.#timers = timers;
    this.#changed = changed;
  }

  /** How it stands with an old request that names `both`. The first look starts the wait. */
  of(both: string): Twin {
    if (this.#over.has(both)) return 'over';
    if (this.#here.has(both)) return 'hidden';
    if (this.#waited.has(both)) return 'shown';
    if (!this.#waits.has(both)) {
      if (this.#waits.size >= MOST) return 'shown';
      this.#waits.set(both, this.#timers.set(() => { this.#wait(both); this.#changed(); }, WAITS));
    }
    return 'hidden';
  }

  /** The old one waited to the end and rang, so the new one takes its place without a sound. */
  rang(both: string): boolean { return this.#waited.has(both); }

  came(both: string): void { this.#here.add(both); this.#changed(); }

  /** `answered`: let in, declined or out of tries. Otherwise it only fell silent, and the old one may still be heard. */
  ended(both: string, answered: boolean): void {
    this.#here.delete(both);
    if (answered) keep(this.#over, both); else this.#wait(both);
    this.#changed();
  }

  stop(): void {
    for (const timer of this.#waits.values()) this.#timers.clear(timer);
    this.#waits.clear();
  }

  #wait(both: string): void {
    const timer = this.#waits.get(both);
    if (timer !== undefined) this.#timers.clear(timer);
    this.#waits.delete(both);
    keep(this.#waited, both);
  }
}

function keep(set: Set<string>, one: string): void {
  if (set.size >= MOST) set.delete(set.values().next().value!);
  set.add(one);
}
