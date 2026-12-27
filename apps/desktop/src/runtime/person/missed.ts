// Changes of the notes that could not be written (My ID, 24.12.2026): a virus scanner or a backup holds the file for a moment, or
// the disk is full. They wait here in their order. Until they stand in the file, this process reads the notes as if they did
// (notes.ts), and they are written with the next change that works or by themselves after a calm wait.
// - The file and what waits here, in this order, are what the file would be if nothing had failed. So a device that said it holds
//   the same list knows only of removals from before it said so.
// - A newer change of the same name takes the place of the older one, at the end: a request that is over leaves none behind.
// - Only while this process holds the lock. Without it another one may write, and then only the notes of what was signed here stay:
//   they are right at any time. Everything else the other devices or the server say again on the next connection.
// Owns: what was missed, when it is tried again, when a file counts as lost. Never: the file (notes.ts), who is in.

import type { Clock } from '../contracts.ts';
import type { Timers } from '../devices/mesh.ts';
import type { Kept } from './notes.ts';

/** A change that is right also when it is made later or twice: it takes the time and the list along from when it happened. */
export type Work = (kept: Kept) => void;

/** What the service adds, so that the notes come back by themselves. */
export interface Healing {
  clock: Clock;
  timers: Timers;
  /** All that was missed stands in the file now, or the file can be read again. */
  written(): void;
  /** What a new file begins with, as this device knows it itself. If it throws, the old file stays for now. */
  fresh(): Work;
  /** The old file lies aside and a new one has begun: the other devices say once more what they know. */
  begun(): void;
}

const FIRST_MS = 5_000;
const LONGEST_MS = 300_000;
/** More of them do not wait. The oldest word of another device goes first: it says it again on its next line. */
export const MOST_MISSED = 256;
/** A file nobody could read so often in a row, over so long a time, will not come back. A scanner or a backup is through by then. */
export const LOST_TRIES = 12;
export const LOST_MS = 3_600_000;

const SIGNED = 'signed ';
export const signedName = (id: string): string => SIGNED + id;
/** Said by one other device: its name follows the kind of word. */
const said = (name: string): boolean => name.includes(' ') && !name.startsWith(SIGNED);

export class Missed {
  readonly #healing: Healing | undefined;
  /** One more try: true when nothing is missed any more. */
  readonly #again: () => boolean;
  readonly #works = new Map<string, Work>();
  /** The file could not be read, so what was read last may lack something, though no change waits. */
  #blind = false;
  #held = false;
  #timer: ReturnType<Timers['set']> | undefined;
  #wait = FIRST_MS;
  #unread: { tries: number; since: number } | undefined;

  constructor(healing: Healing | undefined, again: () => boolean) { this.#healing = healing; this.#again = again; }

  /** This process has the lock and can wait: what it changes is not lost. */
  get held(): boolean { return this.#held; }
  get any(): boolean { return this.#works.size > 0 || this.#blind; }

  /** The notes as they would be. */
  on(kept: Kept): Kept {
    for (const work of this.#works.values()) work(kept);
    return kept;
  }

  add(name: string, work: Work): void {
    this.#works.delete(name);
    if (this.#works.size >= MOST_MISSED) {
      const spare = [...this.#works.keys()].find(said);
      if (spare === undefined) return;
      this.#works.delete(spare);
    }
    this.#works.set(name, work);
    this.#arm(this.#wait);
  }

  /** Somebody looked and the file could not be read. */
  blind(): void {
    if (!this.#held || this.#blind) return;
    this.#blind = true;
    this.#arm(this.#wait);
  }

  /** All of it stands in the file. It is told in a turn of its own: whoever made the change that worked goes on first. */
  done(): void {
    if (!this.any) return;
    this.#works.clear();
    this.#blind = false;
    this.#wait = FIRST_MS;
    this.#clear();
    this.#arm(0);
  }

  // ---------------------------------------------------------------- the lock

  hold(): void {
    if (!this.#healing) return;
    this.#held = true;
    if (this.any) this.#arm(this.#wait);
  }

  /** Before the lock goes. The caller has tried once more; no timer stays behind. */
  rest(): void {
    this.#held = this.#blind = false;
    this.#wait = FIRST_MS;
    this.#clear();
    for (const name of [...this.#works.keys()]) if (!name.startsWith(SIGNED)) this.#works.delete(name);
  }

  // ---------------------------------------------------------------- a file that cannot be read

  /** Once more in vain. True: it is lost. Only tries that wait for each other are counted here, not everybody who looks. */
  failed(): boolean {
    const now = this.#healing?.clock.now();
    if (now === undefined) return false;
    const unread = this.#unread ??= { tries: 0, since: now };
    unread.tries++;
    return unread.tries >= LOST_TRIES && now - unread.since >= LOST_MS;
  }
  /** It could be read: whatever held it was passing. */
  seen(): void { this.#unread = undefined; }

  #arm(ms: number): void {
    if (!this.#healing || !this.#held || this.#timer !== undefined) return;
    this.#timer = this.#healing.timers.set(() => { this.#timer = undefined; this.#go(); }, ms);
  }
  #clear(): void {
    if (this.#timer !== undefined) this.#healing?.timers.clear(this.#timer);
    this.#timer = undefined;
  }

  #go(): void {
    if (!this.any) { this.#healing?.written(); return; }
    if (this.#again()) return; // `done` tells it
    this.#wait = Math.min(LONGEST_MS, this.#wait * 2);
    this.#arm(this.#wait);
  }
}
