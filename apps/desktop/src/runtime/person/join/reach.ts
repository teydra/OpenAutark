// Whether new devices can find this one by its number at the server, and since when (My ID, joining).
// A new device searches again while its digits stand (search.ts) and lets them end when a device it finds refuses it. Only after
// FRESH_MS at the server has a new device had a full search window to find this one. Until then digits typed here
// wait (desk.ts).
// Owns: that state and waiting for it. Never: a decision about which requests get a try.

import { randomUUID } from 'node:crypto';
import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { FRESH_MS } from './words.ts';

export class Reach {
  readonly #clock: Clock;
  readonly #timers: Timers;
  #timer: ReturnType<Timers['set']> | undefined;
  #at = false;
  /** Since when digits need not wait. */
  #from: number | undefined;
  /** Called on every change; the desk sets it. */
  changed: () => void = () => {};

  constructor({ clock, timers }: { clock: Clock; timers: Timers }) { this.#clock = clock; this.#timers = timers; }

  /** `there`: digits are tried at once. `new`: they wait. `away`: nobody finds it by its number. */
  get is(): 'there' | 'new' | 'away' { return !this.#at ? 'away' : this.#from === undefined ? 'new' : 'there'; }
  get from(): number | undefined { return this.#from; }

  /** The server took this device for its number, or the connection to it is gone. */
  reached(at: boolean): void {
    if (at === this.#at) return;
    this.#at = at;
    this.#from = undefined;
    this.#timers.clear(this.#timer);
    if (at) this.#timer = this.#timers.set(() => { this.#from = this.#clock.now(); this.changed(); }, FRESH_MS);
    this.changed();
  }

  stop(): void { this.#timers.clear(this.#timer); }
}

/** A new connection or a scan needs a fresh entry, even if digits are queued behind an earlier try. The group is local to
 *  this desk and its window. Within a group a Cancel press belongs to just the one wait that offered it, never a try. */
export class EntryWait {
  readonly #reach: Pick<Reach, 'is'>;
  readonly #changed: () => void;
  #group: string = randomUUID();
  #pending: { id: string; done: (proceed: boolean) => void } | undefined;

  constructor(reach: Pick<Reach, 'is' | 'changed'>, changed: () => void) {
    this.#reach = reach;
    this.#changed = changed;
    reach.changed = () => {
      if (reach.is === 'away') { this.reset(); this.#changed(); }
      else if (reach.is === 'there' && this.#pending) { this.#finish(true); this.#changed(); }
    };
  }

  get group(): string { return this.#group; }
  get waiting(): string | undefined { return this.#pending?.id; }

  /** The desk announces a scan or the last request leaving; connection changes are announced above. */
  reset(): void {
    this.#group = randomUUID();
    this.#finish(false);
  }

  cancel(id: string): void { if (this.#pending?.id === id) { this.#finish(false); this.#changed(); } }

  #finish(proceed: boolean): void {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.done(proceed);
  }

  /** One at a time (Desk). Losing the last request or accepting a scan resets the group; other arrivals share the wait. */
  settled(group: string, open: readonly { place: string }[]): boolean | Promise<boolean> {
    if (group !== this.#group) return false;
    if (this.#reach.is !== 'new' || !open.length || open.some(({ place }) => place === 'scan')) return true;
    return new Promise<boolean>((done) => {
      this.#pending = { id: randomUUID(), done };
      this.#changed();
    });
  }
}
