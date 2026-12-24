// How much work the person's other devices may make for this one (My ID, 24.12.2026). A stolen phone stays in the list until
// somebody presses Remove, and until then its key opens a line like any other. What it says there must never hold Autark still.
// Two things cost, and each has an account: CALM at once, then one each BACK_MS, and what is owed counts.
// - Signatures that were checked and did not hold. A device only passes on what it checked itself, so an honest one never sends
//   one. All devices share this account, because a stolen one can let in any number of new keys and each would begin afresh.
//   Only a device that sent a wrong one draws from it; to all others it does not matter how much is owed there.
// - Messages, true ones too: each device has an account of its own. An honest one needs two or three for a change.
// Whoever has nothing left loses the line and waits: FIRST_MS, then twice as long each time up to LONGEST_MS. A list without
// fault makes the next wait a short one again. Nothing gets lost by a wait, because a new line begins with the whole list.
// A device that is out here starts afresh in that moment and always waits the short time: it has to hear its removal. No
// signature it sends is ever looked at (shared/person), so the shared account does not concern it.
// It counts by key, never by line, so a new line is no new beginning. Autark's restart is one.
// Owns: these accounts. Never: what a message costs (line.ts, speaker.ts), who is in, the lines themselves (links.ts).

export const CALM = 40;
export const BACK_MS = 5_000;
/** What a new line costs, whoever opened it. */
export const OPENING = 3;
/** What there must be for a new line, so that it does not end after the first words. */
const ROOM = 10;
export const FIRST_MS = 60_000;
export const LONGEST_MS = 3_600_000;

/**
 * What a message cost. `useless`: signatures that did not hold. `how`: 'fine' for a list without fault, 'stopped' for one with
 * too many wrong ones, 'failed' when this device could not keep it, which is not the other one's fault.
 */
export interface Cost { messages?: number; useless?: number; how?: 'fine' | 'stopped' | 'failed' }

/** What the two sides of one line need of all this. */
export interface Purse {
  /** Whether signatures of that device are looked at now. */
  may(): boolean;
  /** False: that was too much, and the line ends. */
  spend(cost: Cost): boolean;
}

class Account {
  readonly #now: () => number;
  #calm = CALM;
  #at: number;

  constructor(now: () => number) { this.#now = now; this.#at = now(); }

  spend(cost: number): void { this.#settle(); this.#calm -= cost; }

  /** How long until there is this much. */
  left(room = 1): number { this.#settle(); return Math.max(0, (room - this.#calm) * BACK_MS); }

  #settle(): void {
    const now = this.#now();
    this.#calm = Math.min(CALM, this.#calm + Math.max(0, now - this.#at) / BACK_MS); // a clock that was set back gives nothing
    this.#at = now;
  }
}

interface Kept { out: boolean; own: Account; wrong: boolean; wait: number; until: number }

export class Patience {
  readonly #now: () => number;
  readonly #shared: Account;
  readonly #kept = new Map<string, Kept>();

  constructor(now: () => number) { this.#now = now; this.#shared = new Account(now); }

  /** How long until the device may have a line; 0: now. */
  left(key: string, out: boolean): number {
    const one = this.#of(key, out);
    const now = this.#now();
    one.until = Math.min(one.until, now + one.wait); // the clock was set back
    return Math.max(0, one.until - now, one.own.left(ROOM), this.#draws(one) ? this.#shared.left() : 0);
  }

  may(key: string, out: boolean): boolean { return !this.#draws(this.#of(key, out)) || this.#shared.left() === 0; }

  spend(key: string, out: boolean, { messages = 1, useless = 0, how }: Cost): boolean {
    const one = this.#of(key, out);
    one.own.spend(messages);
    if (useless > 0) { one.wrong = true; this.#shared.spend(useless); }
    if (how === 'fine') one.wait = 0;
    const over = how === 'stopped' || how === 'failed' || one.own.left() > 0 || (this.#draws(one) && this.#shared.left() > 0);
    if (!over) return true;
    one.wait = out || how === 'failed' ? FIRST_MS : Math.min(LONGEST_MS, one.wait * 2 || FIRST_MS);
    one.until = this.#now() + one.wait;
    return false;
  }

  #draws({ out, wrong }: Kept): boolean { return wrong && !out; }

  #of(key: string, out: boolean): Kept {
    const kept = this.#kept.get(key);
    if (kept?.out === out) return kept;
    const one: Kept = { out, own: new Account(this.#now), wrong: false, wait: 0, until: 0 };
    this.#kept.set(key, one);
    return one;
  }
}
