// A device that came in while another one was off makes itself known to that one (My ID, 24.12.2026). Usually the device that let
// it in tells the others with the list. When that one is lost or wiped before it could, the two would never meet: each keeps
// lines only with devices it knows. A removal of the lost device would then take the new one out, and it would never hear it.
// So a device asks everybody in its list from whom it never had a word: it finds them by the number, as a new device does, and
// shows the way it was let in (list-ask.ts). The other one checks every step itself (shared/person/taking.ts meet).
// - First after half a minute, because the usual way is faster, then ever more rarely: the other one may be off for weeks.
// - It ends by itself as soon as each of them was heard once.
// Owns: when it asks, and whom. Never: what comes of the answer (service.ts), lines (links.ts).

import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { ListAnswer } from './list-ask.ts';
import type { Found } from './request.ts';

const MINUTE = 60_000;
export const ROUNDS = [MINUTE / 2, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 20 * MINUTE, 40 * MINUTE, 60 * MINUTE];

export interface IntroduceDeps {
  clock: Clock;
  timers: Timers;
  /** Keys that are in by the own list and from which nothing ever came. */
  unheard(): string[];
  /** Who answers for the own number now, by every way there is. */
  find(): Promise<Found[]>;
  ask(found: Found, pub: string): Promise<ListAnswer>;
  took(pub: string, answer: ListAnswer): void;
}

export class Introduce {
  readonly #deps: IntroduceDeps;
  #timer: ReturnType<Timers['set']> | undefined;
  #round = 0;
  #last = -Infinity;
  #busy = false;
  #stopped = false;

  constructor(deps: IntroduceDeps) { this.#deps = deps; }

  /** The list is another one, or a device was heard: is anybody left? */
  look(): void { if (this.#timer === undefined && !this.#busy) this.#wait(); }

  /** The network came back or the PC woke: the rests begin anew, but never two rounds within a minute. */
  wake(): void {
    if (this.#stopped || this.#busy) return;
    this.#round = 0;
    this.#clear();
    this.#wait();
  }

  stop(): void { this.#stopped = true; this.#clear(); }

  #clear(): void { if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer); this.#timer = undefined; }

  #wait(): void {
    if (this.#stopped || !this.#unheard().length) { this.#round = 0; return; }
    const ms = Math.max(ROUNDS[Math.min(this.#round, ROUNDS.length - 1)]!, this.#last + MINUTE - this.#deps.clock.now());
    this.#timer = this.#deps.timers.set(() => { this.#timer = undefined; void this.#ask(); }, ms);
  }

  #unheard(): string[] { try { return this.#deps.unheard(); } catch { return []; } } // the record cannot be read: with the next look

  async #ask(): Promise<void> {
    this.#busy = true;
    this.#round++;
    this.#last = this.#deps.clock.now();
    try {
      const whom = new Set(this.#unheard());
      for (const found of whom.size ? await this.#deps.find() : []) {
        for (const { pub } of found.person.devices) {
          if (this.#stopped || !whom.has(pub)) continue;
          const answer = await this.#deps.ask(found, pub);
          if (this.#stopped) return;
          if (answer.is === 'silent') continue; // the other way may lead there
          whom.delete(pub);
          this.#deps.took(pub, answer);
        }
      }
    } catch { /* the next round */ } finally {
      this.#busy = false;
      this.#wait();
    }
  }
}
