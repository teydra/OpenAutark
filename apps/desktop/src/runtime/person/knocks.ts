// Owns: how often lines may come in (My ID). Each address on this network draws from its own account and one for them
// all. The meeting server has its own, unchanged. Never: how many lines may stand open at once (near-door.ts), who is in.

import { Account } from './patience.ts';

export type From = 'near' | 'meeting';
/** One address, or the meeting server: so many at once and one more every KNOCK_MS. */
export const KNOCKS = 20;
const KNOCK_MS = 50;
const ALL = 100;
const ALL_MS = 10;
const ADDRESSES = 256;

export class Knocks {
  readonly #now: () => number;
  readonly #meeting: Account;
  readonly #all: Account;
  readonly #each = new Map<string, Account>();

  constructor(now: () => number) {
    this.#now = now;
    this.#meeting = new Account(now, KNOCKS, KNOCK_MS);
    // Count the local accounts in milliseconds so even a series of short waits adds up exactly.
    this.#all = new Account(now, ALL * ALL_MS, 1);
  }

  /** A knock that is refused costs neither account anything. A local way without an address counts as one address. */
  take(from: From, address = ''): boolean {
    if (from === 'meeting') {
      if (this.#meeting.left() > 0) return false;
      this.#meeting.spend(1);
      return true;
    }
    if (this.#all.left(ALL_MS) > 0) return false;
    const one = this.#own(address);
    if (one && one.left(KNOCK_MS) > 0) return false;
    one?.spend(KNOCK_MS);
    this.#all.spend(ALL_MS);
    return true;
  }

  /** When room is needed, forget the full accounts. If all still count, only the shared account applies. */
  #own(address: string): Account | undefined {
    const kept = this.#each.get(address);
    if (kept) return kept;
    if (this.#each.size >= ADDRESSES) {
      for (const [at, one] of this.#each) if (one.left(KNOCKS * KNOCK_MS) === 0) this.#each.delete(at);
      if (this.#each.size >= ADDRESSES) return undefined;
    }
    const one = new Account(this.#now, KNOCKS * KNOCK_MS, 1);
    this.#each.set(address, one);
    return one;
  }

  kept(): number { return this.#each.size; }
}
