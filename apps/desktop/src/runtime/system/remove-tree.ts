// 24.12.2026: how the quiet cleanup (compose/quiet-cleanup.ts) looks at a leftover folder and takes it off the disk: file by
// file between other work, so a big one blocks nothing and a stop in the middle leaves no half folder under its old name.
// Windows renames no folder while a file in it is open: a folder in use stays whole (takeAside).
// Links count as themselves: nothing is read or deleted through one. A drive or share that hangs in a folder looks like a plain
// folder, so all of it must lie on one device: what lies on another is neither judged nor deleted.
// Owns: the newest write in a folder, the name of one that is on its way out, its deletion. Never: decides what goes.

import { promises as fsp, type Stats } from 'node:fs';
import * as path from 'node:path';

/** A folder under this name was judged and is on its way out; whoever finds one deletes the rest. */
const ASIDE = '.autark-gone-';

export const isAside = (name: string): boolean => name.startsWith(ASIDE);

/** The latest `at` of `target` and of everything in it. Undefined: not all of it could be seen or lies here, or `on` ended the look. */
export async function newestIn(target: string, at: (stat: Stats, name: string) => number, on: () => boolean): Promise<number | undefined> {
  let newest = 0;
  const look = async (one: string, device: number): Promise<boolean> => {
    if (!on()) return false;
    const stat = await fsp.lstat(one);
    if (stat.dev !== device) return false;
    newest = Math.max(newest, at(stat, path.basename(one)));
    if (!stat.isDirectory()) return true;
    for (const name of await fsp.readdir(one)) if (!(await look(path.join(one, name), stat.dev))) return false;
    return true;
  };
  try { return (await look(target, (await fsp.lstat(path.dirname(target))).dev)) ? newest : undefined; } catch { return undefined; }
}

/** Gives a judged folder or file its last name, in the same folder; undefined when something still uses it. */
export async function takeAside(target: string): Promise<string | undefined> {
  const aside = path.join(path.dirname(target), ASIDE + path.basename(target));
  try {
    await fsp.lstat(aside); // an earlier one of this name is not all gone yet
    return undefined;
  } catch { /* free */ }
  try { await fsp.rename(target, aside); return aside; } catch { return undefined; }
}

/** Deletes `target` piece by piece while `on` says so; true once nothing of it is left. */
export async function removeTree(target: string, on: () => boolean, device?: number): Promise<boolean> {
  if (!on()) return false;
  try {
    device ??= (await fsp.lstat(path.dirname(target))).dev;
    const stat = await fsp.lstat(target);
    if (stat.dev !== device) return false;
    if (!stat.isDirectory()) { await fsp.unlink(target); return true; }
    let all = true;
    for (const name of await fsp.readdir(target)) {
      if (!on()) return false;
      if (!(await removeTree(path.join(target, name), on, stat.dev))) all = false; // one that is open keeps only itself
    }
    if (all) await fsp.rmdir(target);
    return all;
  } catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT'; }
}
