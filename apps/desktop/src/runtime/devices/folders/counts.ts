// How the synced folders stand, for whoever looks (Settings › Devices, the folders tools): the files each member holds, how many
// it waits for, and the paths that wait for a decision. Tens of thousands may wait at once, and an open page asks again and again;
// counted in one go for every question, that kept a whole company from answering (6.1.42). So:
// - a folder is counted a stretch at a time, and everything else has its turn in between. The time for that runs on from folder to
//   folder: many small ones, one after another, would otherwise hold the app together, none of them long enough to give way.
// - who asks while a folder is counted gets that count. A count of many stretches stays the answer for REST times as long as it
//   took, two minutes at most, so an open page costs a small share of the time (a third where one count takes a minute); a small
//   folder is counted anew for everyone who asks.
// - after a decision, a refused one too, the files it was about are read again first (engine.ts, two looks): a count that starts
//   before that is given to who waits for it, and kept for nobody.
// - a folder is counted by one walk at a time: who asks after a decision waits for the one under way and shares the next, however
//   many decisions come in a row.
// Owns: these counts. Never: writes anything, or decides a conflict.

import { givingWay } from '../basics.ts';
import { heads, token, type Head } from './core.ts';
import type { FolderStore } from './store.ts';

/** How many conflicts are named one by one. */
export const SHOWN = 100;
const REST = 20;
/** The longest a count is the answer: one that took very long (a busy PC, or one that slept meanwhile) must not stand for hours. */
const REST_MS = 2 * 60_000;
/** So long after a decision the records may still be the old ones: the engine's two looks with their pauses, up to twelve times
 *  as long as one look takes (engine.ts, rested), and the way from another device. A minute holds for looks of just under five
 *  seconds, in a folder that has nothing else to do. */
const SETTLING_MS = 60_000;

export interface Count {
  /** By member: the files it holds, and those that still have to come. */
  files: Map<string, number>;
  waiting: Map<string, number>;
  conflicts: Array<{ path: string; shown: string; versions: Head[] }>;
  conflictCount: number;
}
/** A folder's last count, the one under way or the next one: for which members, whether it began, and until when it is the answer. */
interface Kept { who: string; begun: boolean; until: number; count?: Promise<Count> }

const now = () => performance.now(); // never the clock of the wall
const add = (to: Map<string, number>, member: string, n: number) => { to.set(member, (to.get(member) ?? 0) + n); };

export class Counts {
  private readonly store: FolderStore;
  private readonly kept = new Map<string, Kept>();
  /** Each folder's newest walk: the next one begins when it is over. */
  private readonly walks = new Map<string, Promise<Count>>();
  /** When something was last decided in a folder. */
  private readonly decided = new Map<string, number>();
  /** One for all folders (see above). */
  private readonly giveWay = givingWay();

  constructor(store: FolderStore) { this.store = store; }

  /** How a folder stands with these members. */
  of(folder: string, members: readonly string[]): Promise<Count> {
    const who = members.join();
    const kept = this.kept.get(folder);
    if (kept?.count && kept.who === who && now() < kept.until) return kept.count;
    const next: Kept = { who, begun: false, until: Infinity };
    this.kept.set(folder, next);
    next.count = this.walk(folder, members, next, this.walks.get(folder));
    this.walks.set(folder, next.count);
    return next.count;
  }

  /** Something was decided or ended here: who asks from now on sees it. A count that has not begun yet will see it too. */
  forget(folder: string): void {
    if (this.kept.get(folder)?.begun) this.kept.delete(folder);
    this.decided.set(folder, now());
  }

  private async walk(folder: string, members: readonly string[], mine: Kept, before: Promise<Count> | undefined): Promise<Count> {
    if (before) await before.catch(() => undefined); // said to who asked for it
    mine.begun = true;
    const began = now();
    const early = began < (this.decided.get(folder) ?? -Infinity) + SETTLING_MS;
    try {
      const { count, stretches } = await this.count(folder, members);
      mine.until = stretches > 1 && !early ? now() + Math.min(REST * (now() - began), REST_MS) : 0;
      return count;
    } catch (error) { mine.until = 0; throw error; }
  }

  private async count(folder: string, members: readonly string[]): Promise<{ count: Count; stretches: number }> {
    const count: Count = { files: new Map(), waiting: new Map(), conflicts: [], conflictCount: 0 };
    let stretches = 0;
    for (const { open, files } of this.store.standing(folder, members)) {
      stretches++;
      for (const [member, n] of files) add(count.files, member, n);
      for (const [path, rows] of open) {
        const versions = heads(rows);
        if (versions.length > 1) {
          if (++count.conflictCount <= SHOWN) count.conflicts.push({ path, shown: token(rows), versions });
          continue;
        }
        const sha = versions[0]?.sha ?? '';
        for (const member of members) if ((rows.get(member)?.sha ?? '') !== sha) add(count.waiting, member, 1);
      }
      await this.giveWay();
    }
    return { count, stretches };
  }
}
