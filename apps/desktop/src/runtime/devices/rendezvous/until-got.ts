// A word that has to reach another device, also one that is off for days (29.12.2026): said at once, about every 30 min, and as soon
// as that device is heard, until it confirmed it.
//   const telling = new UntilGot(way, words, () => [{ doc, word, told }]);  // asked again before each round: what is due now
//   telling.fresh();      // something new may be due
//   telling.heard();      // the other side said something, so it is on now
// Owns: when a due word is said again. Never: what is due, for how long, or where it is kept that it was told.

import type { Word } from '../../../shared/link/find/messages.ts';
import type { Words } from '../../../shared/link/find/pieces.ts';
import type { Way } from '../../../shared/link/find/way.ts';

const MINUTE = 60_000;
const AGAIN = 30 * MINUTE;

/** `doc` stays the same for one word however often it is said, so it is not taken twice. `told`: the other side has it. */
export interface Due { doc: string; word: Word; told(): void }

export class UntilGot {
  private readonly way: Way;
  private readonly words: Pick<Words, 'say'>;
  private readonly due: () => readonly Due[];
  private readonly saidAt = new Map<string, number>();
  /** Words said just before the other side was heard. */
  private readonly missed = new Set<string>();
  private waits = false;

  constructor(way: Way, words: Pick<Words, 'say'>, due: () => readonly Due[]) {
    this.way = way;
    this.words = words;
    this.due = due;
    way.onUp(() => this.round(MINUTE)); // the own relays stand: nothing was heard of the other side
  }

  /** Says what was not said here yet. */
  fresh(): void { this.round(Infinity); }
  /**
   * Says all that is due. What was said in the last minute may still be on its way, but its last repeat may also have gone out just
   * before the other side was there: it is said once more when that minute is over, if it is still due then.
   */
  heard(): void {
    const now = this.way.now();
    for (const { doc } of this.due()) {
      const before = this.saidAt.get(doc);
      if (before === undefined || now - before >= MINUTE || this.missed.has(doc)) continue;
      this.missed.add(doc);
      this.way.later(() => { this.missed.delete(doc); this.round(MINUTE, doc); }, before + MINUTE - now);
    }
    this.round(MINUTE);
  }

  /** `only`: this one word. A later round never counts as hearing the other side, or two words would wake each other for ever. */
  private round(least: number, only?: string): void {
    const due = this.due(), now = this.way.now();
    for (const { doc, word, told } of due) {
      const before = this.saidAt.get(doc);
      if ((only !== undefined && doc !== only) || (before !== undefined && now - before < least)) continue;
      this.saidAt.set(doc, now);
      void this.words.say(word, doc).then((got) => { if (got) told(); });
    }
    if (!due.length || this.waits) return;
    this.waits = true;
    // Not all devices of a company in the same second.
    this.way.later(() => { this.waits = false; this.round(MINUTE); }, AGAIN * (0.9 + Math.random() * 0.2));
  }
}
