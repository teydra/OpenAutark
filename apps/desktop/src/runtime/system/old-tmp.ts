// 24.12.2026: the company's own temp folder (<data>/tmp) empties itself. The app clears its own files in it by name
// (own-leftovers.ts); the rest agents and their programs put there, and nobody took it away: models tried once, proofs of a
// review, 0.9 GB on one PC. An entry goes whole or not at all, and only when all of this holds:
// - nothing in it was written, made or changed for KEEP_MS, looked at again right before it goes. A folder with a repository
//   in it stays: it may hold the only copy of a commit. So does one that reaches onto another drive.
// - nothing kept says where it lies, and no running or waiting work names it (temp-uses.ts): somebody may still go there.
// - no program holds a file in it (Windows; takeAside).
// Folders the app keeps there for good stay (STANDING): each one's owner empties it.
// Owns: these rules. Never: anything outside that folder, not through a link either.

import { promises as fsp, type Stats } from 'node:fs';
import * as path from 'node:path';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { isAside, newestIn, removeTree, takeAside } from './remove-tree.ts';
import { keptTexts, saidInIndex, workUses } from './temp-uses.ts';

export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** Uploads in pieces (the owner's, people's, a voice's), copies opened in other apps or made for a model's eyes or a browser's
 * logins, the empty working folders of helper turns and of Antigravity's, and the regular cleaning's own state. */
const STANDING = new Set(['uploads', 'people', 'hear-pieces', 'open', 'vision', 'browser-import', 'helper', 'codex-image', 'agy', 'pc-cleanup.state']);

/** A repository: the folder beside its files, or HEAD in a bare one. */
const REPOSITORY = new Set(['.git', '.hg', '.jj', 'HEAD']);

const changed = (stat: Stats): number => Math.max(stat.mtimeMs, stat.ctimeMs, stat.birthtimeMs);

export function oldTmp(d: { clock: Clock; db: Db; paths: { data: string; temp: string; workspace: string } }) {
  const named = new Set<string>(); // something kept says where it lies: not asked again before the next start
  const saidInTexts = keptTexts(d);
  const slow = new Set<string>(); // the time ran out while it was looked through: last in the next round, or it would hold up all others
  return {
    name: 'old temporary files',
    async run(until: number, going: () => boolean = () => true): Promise<number> {
      const on = (): boolean => going() && d.clock.now() < until;
      const { data, temp } = d.paths;
      let gone = 0;
      if (temp !== path.join(data, 'tmp') || !(await fsp.lstat(temp).catch(() => undefined))?.isDirectory()) return gone;
      const settled = async (name: string): Promise<boolean> => {
        const old = await untouched(path.join(temp, name), d.clock.now(), on);
        slow.delete(name);
        if (!on()) slow.add(name);
        return old;
      };
      const found = await fsp.readdir(temp, { withFileTypes: true });
      const last = [...slow];
      const entries = found.sort((a, b) => last.indexOf(a.name) - last.indexOf(b.name));
      const names = entries.map((entry) => entry.name);
      const inUse = workUses(d.db, names, going);
      let asked = false;
      for (const entry of entries) {
        if (!on()) return gone;
        const { name } = entry;
        const target = path.join(temp, name);
        if (isAside(name)) { if (await removeTree(target, on)) gone += 1; continue; }
        if (STANDING.has(name) || named.has(name) || !(entry.isDirectory() || entry.isFile()) || !(await settled(name))) continue;
        if (!asked) { // the notes, skills and settings are looked through once a round, and only when something could go
          const said = await saidInTexts(names, on);
          if (!said) return gone;
          for (const one of said) named.add(one);
          asked = true;
        }
        if (named.has(name)) continue;
        if (await saidInIndex(d.db, name)) { named.add(name); continue; }
        // the questions took a while: a turn may have written into it meanwhile
        if (await inUse(name) || !(await settled(name)) || !on()) continue;
        const aside = await takeAside(target);
        if (aside && await removeTree(aside, on)) gone += 1;
      }
      return gone;
    },
  };
}

/** Everything in it was seen and is KEEP_MS old; the look ends at the first that is not. */
async function untouched(target: string, now: number, on: () => boolean): Promise<boolean> {
  let old = true;
  const newest = await newestIn(target, (stat, name) => {
    old &&= !REPOSITORY.has(name) && now - changed(stat) >= KEEP_MS;
    return 0;
  }, () => old && on());
  return old && newest !== undefined;
}
