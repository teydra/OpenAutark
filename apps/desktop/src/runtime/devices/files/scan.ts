// The one scanner of the file engine (rebuild identity-sync P7, 30.11.2026): which files a root holds and what each one
// is now. A root's path rules (roots.ts `carries`, `maxBytes`) say which paths travel; the walk lists them – at most
// MAX_FILES, links never followed, a folder the root does not carry never entered –, a look says what one path is: the
// file as it is (hashed only when its size or times moved since the manifest's entry), 'gone' (nothing is there, and no
// link lies on the way to it) or 'skip' (a link, a folder, a file over the root's limit, or a path that leaves the root
// through a link or junction: not carried, never a deletion); a file that cannot be read throws, and its caller leaves
// it as it was. Guard is the one check that a path stays inside its root without following a link – asked before every
// read and write of a root's file (a look, a piece served, a pull put in place, a removal). rootId is a root folder's
// identity (another folder under the same path is another one).
// Owns: the walk, the look, the guard, the cap and the file hash. Never: writes, deletes or decides what travels.

import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, statSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fold } from '../basics.ts';

/** The most files one walk lists (a larger tree is cut there, never read to its end). */
export const MAX_FILES = 200_000;

/** A root's path rules (roots.ts). */
export interface Tree {
  /** Whether `rel` (forward slashes, below the root) travels – asked for the folders on the way too. */
  carries(rel: string): boolean;
  /** A larger file stays on its device. */
  readonly maxBytes?: number;
}

/** A file as this device last saw it: one manifest entry. */
export interface Seen { sha: string; size: number; mtime: number; ctime?: number }
/** A look: the file, 'gone', or 'skip' (not carried here – never a deletion). */
export type Look = Seen | 'gone' | 'skip';

/** The sha256 of `file` and how many bytes it covers; `most`: of its first bytes alone. */
function hashed(file: string, most = Infinity): Promise<{ sha: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    let size = 0;
    createReadStream(file, { end: most - 1 }).on('data', (chunk) => { hash.update(chunk); size += chunk.length; }).on('error', reject).on('end', () => resolve({ sha: hash.digest('hex'), size }));
  });
}

/** The sha256 of `file`; `size`: of its first bytes alone. */
export const hashFile = async (file: string, size?: number): Promise<string> => (await hashed(file, size)).sha;

/** `rel` below `root` on this system; undefined when the tree does not carry it. */
export function inside(root: string, rel: string, tree: Tree): string | undefined {
  return tree.carries(rel) ? path.join(root, ...rel.split('/')) : undefined;
}

/** The folder `root` is now – another one under the same path has another identity; undefined: no folder is there. */
export function rootId(root: string): string | undefined {
  try {
    const info = statSync(root, { bigint: true });
    return info.isDirectory() ? `${info.dev}:${info.ino}` : undefined;
  } catch {
    return undefined;
  }
}

/** Only a missing path means absence. An inaccessible one must not count as a removal or an empty folder. */
export async function statIfHere(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return undefined;
  });
}

/** Whether a path stays inside `root` with no link or junction on the way to it (the folders are asked once per guard). */
export class Guard {
  readonly root: string;
  readonly tree: Tree;
  private real?: Promise<string>;
  private readonly dirs = new Map<string, Promise<boolean>>();

  /** A caller that must know whether a pass was complete needs errors apart from deliberate skips. */
  private readonly strict: boolean;

  constructor(root: string, tree: Tree, strict = false) {
    this.strict = strict;
    this.root = root;
    this.tree = tree;
  }

  /** True when the tree carries `rel` and every existing folder above it is a real folder of the root. */
  ok(rel: string): Promise<boolean> {
    if (!this.tree.carries(rel)) return Promise.resolve(false);
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    let known = this.dirs.get(dir);
    if (!known) this.dirs.set(dir, (known = this.strict ? this.folder(dir) : this.folder(dir).catch(() => false)));
    return known;
  }

  /** A named event can be the last thing before shutdown. Only for a notice we
   * persist: sample metadata now, without reading bytes or following links. The
   * normal guarded pass still has to verify the change before recording it. */
  atNotice(rel: string) {
    if (!this.tree.carries(rel)) return;
    try {
      let file = this.root;
      for (const part of rel.split('/')) {
        const parent = lstatSync(file, { throwIfNoEntry: false });
        if (!parent) return file === this.root ? undefined : 'gone' as const;
        if (!parent.isDirectory()) return;
        file = path.join(file, part);
      }
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) return 'gone' as const;
      if (info.isFile()) return { size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs };
    } catch { /* inaccessible is not missing */ }
  }

  private async folder(dir: string): Promise<boolean> {
    for (let rel = dir; ; rel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '') {
      const abs = rel ? path.join(this.root, ...rel.split('/')) : this.root;
      const info = this.strict ? await statIfHere(abs) : await lstat(abs).catch(() => undefined);
      if (!info) { if (!rel) return false; continue; } // not there yet: the folder above decides
      if (rel && !info.isDirectory()) return false; // a link, a junction or a file on the way
      const [here, top] = await Promise.all([realpath(abs), (this.real ??= realpath(this.root))]);
      return fold(path.relative(top, here).split(path.sep).join('/')) === fold(rel);
    }
  }
}

/** Every file below `root` the tree carries (links are not followed, folders it does not carry not entered), at most `max`. */
export async function walk(root: string, tree: Tree, max = MAX_FILES, incomplete?: () => void): Promise<string[]> {
  const out: string[] = [];
  const queue = [''];
  while (queue.length && out.length < max) {
    const dir = queue.pop()!;
    for (const entry of await readdir(dir ? path.join(root, ...dir.split('/')) : root, { withFileTypes: true }).catch(() => { incomplete?.(); return []; })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (!tree.carries(rel)) continue;
      if (entry.isDirectory()) queue.push(rel);
      else if (entry.isFile()) { if (out.length < max) out.push(rel); else incomplete?.(); }
    }
  }
  if (queue.length) incomplete?.();
  return out;
}

/**
 * The file `rel` as it is now, hashed only when its size or mtime moved since `old` (or its ctime, where `old` has one).
 * 'gone': nothing is there; 'skip': what is there is not carried. Throws when it cannot be looked at or read.
 */
export async function look(root: string, rel: string, old: Seen | undefined, guard: Guard): Promise<Look> {
  const file = inside(root, rel, guard.tree);
  if (!file) return 'skip';
  const info = await statIfHere(file);
  if (!info) return await guard.ok(rel) ? 'gone' : 'skip';
  const max = guard.tree.maxBytes;
  if (!info.isFile() || (max !== undefined && info.size > max) || !await guard.ok(rel)) return 'skip';
  if (old && old.size === info.size && old.mtime === info.mtimeMs && (old.ctime ?? info.ctimeMs) === info.ctimeMs) return old;
  // The size its hash covers, not the one from before: a log grows meanwhile, and a size of another version makes its new end useless there.
  return { ...await hashed(file), mtime: info.mtimeMs, ctime: info.ctimeMs };
}
