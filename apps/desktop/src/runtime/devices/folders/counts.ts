// How the synced folders stand, for whoever looks (Settings › Devices, the folders tools): the files each member holds, how many
// it waits for, and the paths that wait for a decision. Tens of thousands may wait at once, and an open page asks again and again;
// counted in one go for every question, that kept a whole company from answering (6.1.42). So:
// - a folder is counted a stretch at a time, and everything else has its turn in between.
// - who asks while a folder is counted gets that count. A count of many stretches stays the answer for REST times as long as it
//   took, two minutes at most, so an open page costs a small share of the time; a small folder is counted anew for everyone who asks.
// Owns: these counts. Never: writes anything, or decides a conflict.

import { givingWay } from '../basics.ts';
import { heads, token, type Head } from './core.ts';
import type { FolderStore } from './store.ts';

/** How many conflicts are named one by one. */
export const SHOWN = 100;
const REST = 20;
/** The longest a count is the answer: one that took very long (a busy PC, or one that slept meanwhile) must not stand for hours. */
const REST_MS = 2 * 60_000;

export interface Count {
  /** By member: the files it holds, and those that still have to come. */
  files: Map<string, number>;
  waiting: Map<string, number>;
  conflicts: Array<{ path: string; shown: string; versions: Head[] }>;
  conflictCount: number;
}
/** A folder's last count or the one under way, for which members, and until when it is the answer. */
interface Kept { who: string; until: number; count: Promise<Count> }

const now = () => performance.now(); // never the clock of the wall
const add = (to: Map<string, number>, member: string, n: number) => { to.set(member, (to.get(member) ?? 0) + n); };

export class Counts {
  private readonly store: FolderStore;
  private readonly kept = new Map<string, Kept>();

  constructor(store: FolderStore) { this.store = store; }

  /** How a folder stands with these members. */
  of(folder: string, members: readonly string[]): Promise<Count> {
    const who = members.join();
    const kept = this.kept.get(folder);
    if (kept?.who === who && now() < kept.until) return kept.count;
    const began = now();
    const next: Kept = {
      who, until: Infinity,
      count: this.count(folder, members).then(({ count, stretches }) => {
        next.until = stretches > 1 ? now() + Math.min(REST * (now() - began), REST_MS) : 0;
        return count;
      }, (error: unknown) => { next.until = 0; throw error; }),
    };
    this.kept.set(folder, next);
    return next.count;
  }

  /** Something was decided or ended here: who asks from now on sees it. */
  forget(folder: string): void { this.kept.delete(folder); }

  private async count(folder: string, members: readonly string[]): Promise<{ count: Count; stretches: number }> {
    const count: Count = { files: new Map(), waiting: new Map(), conflicts: [], conflictCount: 0 };
    const giveWay = givingWay();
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
      await giveWay();
    }
    return { count, stretches };
  }
}
