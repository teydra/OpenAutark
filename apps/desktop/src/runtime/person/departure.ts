// A device that left still speaks to the others until they know, for thirty days at most. Its own entry on disk sets the
// deadline, not the last wake or the last try. While joining, the new key and its request go on independently.
// Owns: who is still owed the news, and how long to wait. Never: the lines themselves (links.ts), or the lock (service.ts).

import { idOf, standingOf } from '../../shared/person/index.ts';
import type { MyIdDeps } from './deps.ts';
import { entryId } from './line.ts';
import type { Links } from './links.ts';
import type { Look } from './look.ts';
import type { Notes } from './notes.ts';

const DAY_MS = 86_400_000;
/** How long a device that begins anew waits for the others to hear that it left. */
const LEAVE_MS = 5_000;

interface Leaving { id: string; others: string[]; until: number }

/** Somebody of them has not heard it. */
const owed = ({ others }: Leaving, known: readonly string[] = []): boolean => others.some((key) => !known.includes(key));

export class Departure {
  readonly #deps: Pick<MyIdDeps, 'clock' | 'timers'>;
  readonly #notes: Notes;
  readonly #quiet: () => void;
  #timer: ReturnType<MyIdDeps['timers']['set']> | undefined;
  #leaving: Leaving | undefined;

  constructor(deps: Pick<MyIdDeps, 'clock' | 'timers'>, notes: Notes, quiet: () => void) {
    this.#deps = deps;
    this.#notes = notes;
    this.#quiet = quiet;
  }

  /** Before taking the lock, when a missing note can still be mended. 'unread': nobody can tell now who knows of it already. That is
   *  asked again later, and once the notes are lost for good all of them hear it once more. */
  pending(look: Look): Leaving | 'unread' | undefined {
    const leaving = this.#of(look);
    if (!leaving) return;
    const notes = this.#notes.readIfAvailable();
    if (!notes) return this.#notes.lost() ? leaving : 'unread';
    if (owed(leaving, notes.knows[leaving.id])) return leaving;
  }

  #of({ is, me, list = [], days }: Look): Leaving | undefined {
    if (is !== 'left') return;
    const entry = list.find((one) => one.t === 'leave' && one.by === me);
    if (!entry) return;
    const until = (days.get(idOf(entry))?.seen ?? 0) + 30 * DAY_MS;
    if (this.#deps.clock.now() < until) return { id: entryId(entry), others: [...standingOf(list).in], until };
  }

  /** With the lock held. False: nothing left to say, or the leaving has no note, not even one that waits: a later start says it. */
  start(look: Look): boolean {
    this.stop();
    const leaving = this.#of(look);
    const known = leaving && this.#notes.read().knows[leaving.id];
    this.#leaving = known && owed(leaving, known) ? leaving : undefined;
    if (!this.#leaving) return false;
    this.#arm(this.#leaving);
    return true;
  }

  stop(): void {
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#timer = this.#leaving = undefined;
  }

  /** An answer, the PC waking, or the end of the wait. Waking can move the clock further than the timer ran. */
  check(): void {
    const leaving = this.#leaving;
    if (!leaving) return;
    const all = !owed(leaving, this.#notes.read().knows[leaving.id]);
    // With an answer that is not in the file yet, all of them would be asked again after the next start.
    if (this.#deps.clock.now() >= leaving.until || (all && !this.#notes.missed)) this.#quiet();
    else this.#arm(leaving);
  }

  #arm(leaving: Leaving): void {
    const { timers, clock } = this.#deps;
    if (this.#timer !== undefined) timers.clear(this.#timer);
    // Thirty days does not fit in one Node timer.
    this.#timer = timers.set(() => this.check(), Math.max(0, Math.min(DAY_MS, leaving.until - clock.now())));
  }

  /** Give standing lines a moment before replacing the old key. One that broke is not waited for. */
  async tell(links: Links): Promise<void> {
    const { id } = this.#leaving!;
    const there = links.pins().filter(({ pub }) => links.online(pub)).map(({ pub }) => pub);
    links.tell();
    const { clock, timers } = this.#deps;
    for (const until = clock.now() + LEAVE_MS; clock.now() < until;) {
      const knows = this.#notes.read().knows[id] ?? [];
      if (there.every((key) => knows.includes(key) || !links.online(key))) return;
      await new Promise<void>((resolve) => { timers.set(resolve, 100); });
    }
  }
}
