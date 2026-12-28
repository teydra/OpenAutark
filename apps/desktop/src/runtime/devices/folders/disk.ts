// A folder on this PC's disk as a source of the folder sync (source.ts). Its rule is that no content is ever lost, whatever
// happens in between – a save, a crash, a full disk:
// - put: the target must be exactly what is expected (its sha256, and the same size and time before and after), then it is
//   renamed aside – not overwritten, not deleted –, checked once more there, and the new file is put in only where nothing is.
//   Anything else puts things back and says 'changed'. A file in use is 'later'.
// - every folder on the way must be a real folder of this root under exactly that name: no link, no other drive, and no
//   "docs" where "Docs" is meant (Windows and macOS would open it).
// - list says what it could not read; two names that are one on another system are both left alone.
// What was set aside lies in OWN on the same drive: replaced/ holds the one last copy of a file an update replaced, trash/
// the deletions and the versions a decision dropped (source.ts asidePath, overdue).
// Owns: the files below one root. Never: decides which version is right or talks to another device.

import { realpath as realpathCb, watch as fsWatch } from 'node:fs';
import { appendFile, chmod, copyFile, link, lstat, mkdir, open, opendir, readFile, readdir, rename, rm, rmdir, stat, statfs, unlink, utimes } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { MAX_FILES, hashFile, readPiece, writeWhole } from '../files/index.ts';
import { MAX_REL, OWN, WHY, asidePath, hidden, overdue, sift, staysHere, travels, under, type Change, type Entry, type Kind, type Listing, type Put, type Root, type Source, type Touched } from './source.ts';

/** Room that stays free on the disk. */
const SPARE = 256 * 1024 * 1024;
/** A file changed this shortly before its hash is hashed again: its time may not move with the next change. */
const FRESH_MS = 3_000;
/** A mark that cannot be read is read once more after this: it changes just then, or a virus scanner holds it. */
const HELD_MS = 100;
const IN_USE: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES', 'ETXTBSY']);
const GONE: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);

/** The name as the disk has it (JS realpath would keep the letters it was asked with). */
const realpath = promisify(realpathCb.native);
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException)?.code);
const nfc = (text: string): string => text.normalize('NFC');
const same = (a: Stats, b: Stats): boolean => a.size === b.size && a.mtimeMs === b.mtimeMs;
const kindOf = (one: Pick<Stats, 'isDirectory' | 'isFile' | 'isSymbolicLink'>): Kind => (one.isSymbolicLink() ? 'link' : one.isDirectory() ? 'dir' : one.isFile() ? 'file' : 'other');
const entryOf = (info: Stats): Entry => ({ size: info.size, at: info.mtimeMs, stamp: `${info.size}:${info.mtimeMs}:${info.ctimeMs}` });

/** What is at `file` (never what a link points to); undefined: nothing. Throws when that cannot be told. */
async function at(file: string): Promise<Stats | undefined> {
  try { return await lstat(file); } catch (error) { if (GONE.has(codeOf(error))) return undefined; throw error; }
}

/** Moves `from` to `to` only where nothing is. */
async function moveNew(from: string, to: string): Promise<void> {
  try {
    await link(from, to); // fails where something is, in one step
  } catch (error) {
    if (codeOf(error) === 'EEXIST') throw error;
    if (await at(to)) throw Object.assign(new Error('something is there'), { code: 'EEXIST' }); // a drive without hard links
    return rename(from, to);
  }
  await unlink(from).catch(() => undefined); // in use: it stays a second name of the same file – fresh() never writes into one
}

/** Its list is always to be had: it travels nowhere. */
interface DiskSource extends Source { list(only?: Touched): Promise<Listing> }

interface Place { rel: string; dir: string; entries?: Dirent[] }

/** A mapped drive can have a letter too. Stay on the Windows system drive, before and after following links. */
export function onSystemDrive(root: string, real: string, drive: string | undefined): boolean {
  const here = (dir: string) => /^[a-z]:[\\/]/i.test(dir) && dir.slice(0, 2).toLowerCase() === drive?.toLowerCase();
  return here(root) && here(real);
}

export function diskSource(root: string, free = async (): Promise<number> => { const disk = await statfs(root); return disk.bavail * disk.bsize; }): DiskSource {
  let watches = 0, local = false;
  const own = (...parts: string[]): string => path.join(root, OWN, ...parts);
  const part = (sha: string): string => own('parts', sha);

  /** The name an entry of `dir` really has (an old Mac drive stores é as two characters). */
  async function named(dir: string, name: string): Promise<string> {
    // Even ASCII K, ; and the grave accent have non-ASCII equivalents under NFC.
    if ((/^[\x20-\x7e]*$/.test(name) && !/[K;\x60]/.test(name)) || await at(path.join(dir, name))) return name;
    return (await readdir(dir)).find((other) => nfc(other) === name) ?? name;
  }

  /** Whether nothing in the root could travel; one that cannot be read is not called empty. */
  async function bare(): Promise<boolean> {
    try {
      for await (const { name } of await opendir(root)) if (!staysHere(name)) return false;
      return true;
    } catch { return false; }
  }

  /** A missing watch event for an ancestor must never turn a clash into a deletion under its other spelling. */
  async function clashes(dir: string, name: string, cache: Map<string, Set<string>>): Promise<boolean> {
    let duplicates = cache.get(dir);
    if (!duplicates) {
      duplicates = new Set();
      const names = new Set<string>();
      for (const entry of await readdir(dir)) {
        const key = nfc(entry).toLowerCase();
        if (names.has(key)) duplicates.add(key);
        names.add(key);
      }
      cache.set(dir, duplicates);
    }
    return duplicates.has(name.toLowerCase());
  }

  /** The real folder at `above` or undefined if missing. The caller has checked that its name may travel. */
  async function folder(above: string, make: boolean, check?: Map<string, Set<string>>): Promise<string | undefined | { problem: string }> {
    if (!above) return root;
    const top = await stat(root);
    let dir = root;
    for (const name of above.split('/')) {
      if (check && await clashes(dir, name, check)) return { problem: WHY.clash };
      dir = path.join(dir, await named(dir, name));
      let info = await at(dir);
      if (!info && !make) return undefined;
      if (!info) { await mkdir(dir).catch((error) => { if (codeOf(error) !== 'EEXIST') throw error; }); info = await lstat(dir); }
      if (!info.isDirectory()) return { problem: WHY.blocked };
      if (info.dev !== top.dev) return { problem: WHY.volume };
    }
    const real = nfc(path.relative(await realpath(root), await realpath(dir)).split(path.sep).join('/'));
    return real === above ? dir : { problem: WHY.clash };
  }

  /** Where `rel` lies; undefined: a folder on the way is not there (`make`: it is made). */
  async function spot(rel: string, make = false): Promise<string | undefined | { problem: string }> {
    if (rel.length > MAX_REL) return { problem: WHY.long };
    if (!travels(rel)) return { problem: WHY.name };
    const slash = rel.lastIndexOf('/');
    const dir = await folder(rel.slice(0, Math.max(0, slash)), make);
    return typeof dir === 'string' ? path.join(dir, await named(dir, rel.slice(slash + 1))) : dir;
  }

  /** How much of `sha` is here; a part that is also a placed file's second name is dropped, never written into. */
  async function fresh(sha: string): Promise<number> {
    const info = await at(part(sha));
    if (info && info.nlink > 1) { await unlink(part(sha)); return 0; }
    return info?.size ?? 0;
  }

  const back = async (aside: string, target: string): Promise<void> => {
    await moveNew(aside, target).catch((error) => { if (codeOf(error) !== 'EEXIST') throw error; }); // a new file came in between: both stay
  };

  async function put(rel: string, { expect, sha, at: time, aside, from }: Change): Promise<Put> {
    const content = from ? own(from) : part(sha);
    const target = await spot(rel, Boolean(sha));
    if (target === undefined) return 'changed';
    if (typeof target !== 'string') return target;
    const named = async (): Promise<boolean> => nfc(path.basename(await realpath(target))) === rel.slice(rel.lastIndexOf('/') + 1);
    const before = await at(target);
    if (before && !before.isFile()) return { problem: WHY.blocked };
    if (before && !await named()) return { problem: WHY.clash };
    if (Boolean(before) !== Boolean(expect)) return 'changed';
    if (before) {
      if (await hashFile(target) !== expect) return 'changed';
      const still = await at(target);
      if (!still || !same(before, still)) return 'changed';
    }
    if (from && !((await at(content))?.isFile() && await hashFile(content) === sha)) return 'gone';
    if (sha) {
      await utimes(content, time / 1000, time / 1000); // the version's own time, the same everywhere
      if (!from) { // what only moves is on the disk already, and may be write-protected
        const handle = await open(content, 'r+');
        try { await handle.sync(); } finally { await handle.close(); }
      }
      if (before && process.platform !== 'win32') await chmod(content, before.mode);
    }
    if (before) {
      await mkdir(path.dirname(own(aside)), { recursive: true });
      await rename(target, own(aside));
      if (!same(before, await lstat(own(aside)))) { await back(own(aside), target); return 'changed'; }
    }
    if (!sha) {
      for (let dir = path.dirname(target); dir !== root; dir = path.dirname(dir)) if (!await rmdir(dir).then(() => true, () => false)) break; // only empty ones go
      return { done: true };
    }
    try {
      const made = await lstat(content);
      await moveNew(content, target);
      if (!await named()) { await rename(target, content); throw Object.assign(new Error('another name came out'), { code: 'NAME' }); }
      const now = await lstat(target);
      return { done: true, entry: same(made, now) ? entryOf(now) : { ...entryOf(now), stamp: '' } }; // changed since: look again
    } catch (error) {
      if (before) await back(own(aside), target);
      if (codeOf(error) === 'NAME') return { problem: WHY.clash };
      if (codeOf(error) === 'EEXIST') return 'changed';
      throw error;
    }
  }

  /** Read just the named groups first, then whole folders below them. The same rules apply to both kinds of look. */
  async function gather(queue: Place[], out: Listing): Promise<Listing> {
    const { dev } = await stat(root);
    for (const { rel: above, dir, entries: some } of queue) {
      // A partial look can have queued these names long before their turn.
      if (out.at && above) {
        const current = await folder(above, false);
        if (typeof current !== 'string' || nfc(current) !== nfc(dir)) throw new Error('The folder changed while listing it.');
      }
      let entries = some;
      if (!entries) {
        try { entries = await readdir(dir, { withFileTypes: true }); } catch { out.unread.push(above); continue; }
      }
      await Promise.all(sift(above, entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) })), out).map(async ({ rel, name }) => {
        const file = path.join(dir, name);
        try {
          const info = await at(file);
          if (!info) return; // gone since
          if (info.isFile()) { out.files.set(rel, entryOf(info)); return; }
          if (info.isDirectory() && info.dev === dev) { queue.push({ rel, dir: file }); return; }
          if (info.isDirectory()) out.problems.set(rel, WHY.volume);
        } catch { /* unread, like anything else here now */ }
        out.unread.push(rel);
      }));
      if (out.files.size > MAX_FILES) throw new Error(`The folder holds more than ${MAX_FILES.toLocaleString('en')} files.`);
    }
    return out;
  }

  /** A name change can start or end a clash. Give sift the entire group, even on a case-sensitive disk. */
  async function touched({ paths, before }: Touched): Promise<Listing | undefined> {
    const out: Listing = { files: new Map(), unread: [], problems: new Map() };
    const covered = new Set<string>();
    const checked = new Map<string, Set<string>>();
    const queue: Place[] = [];
    const parents = new Map<string, { groups: Map<string, Dirent[]>; selected: Dirent[] }>();
    const events = [...paths].map(([rel, named]) => ({ rel: nfc(rel), named, depth: rel.split('/').length }));
    // Parent before child, then renames before changes so that a fast file check never hides a clash.
    events.sort((a, b) => a.depth - b.depth || Number(b.named) - Number(a.named));
    for (const { rel, named: renamed } of events) {
      if (under(covered, rel) || (!renamed && before.problems.has(rel))) continue;
      const slash = rel.lastIndexOf('/');
      const above = rel.slice(0, Math.max(0, slash));
      const name = rel.slice(slash + 1);
      if (hidden(before, above) || rel.split('/').some(staysHere)) continue;
      if (rel.startsWith('/') || under(before.files, above)) return undefined;
      if (!name || name === '.' || name === '..' || (above && (!travels(above) || above.length > MAX_REL))) return undefined;
      if (!renamed && rel.length <= MAX_REL && travels(name)) {
        const dir = await folder(above, false);
        if (typeof dir !== 'string') return undefined;
        const info = await at(path.join(dir, await named(dir, name)));
        const known = before.files.has(rel);
        if (known && info?.isFile() && before.files.get(rel)!.stamp === entryOf(info).stamp) {
          covered.add(rel);
          out.files.set(rel, entryOf(info));
          continue;
        }
        // Windows reports reading a folder as a change to it. Never walk that folder on a read.
        if (!known && (!info || info.isDirectory())) continue;
      }

      const dir = await folder(above, false, checked);
      if (dir === undefined) { covered.add(rel); continue; }
      if (typeof dir !== 'string') return undefined;
      let parent = parents.get(dir);
      if (!parent) {
        const groups = new Map<string, Dirent[]>();
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const key = nfc(entry.name).toLowerCase();
          const group = groups.get(key);
          if (group) group.push(entry); else groups.set(key, [entry]);
        }
        parent = { groups, selected: [] };
        parents.set(dir, parent);
        queue.push({ rel: above, dir, entries: parent.selected });
      }
      const entries = parent.groups.get(name.toLowerCase()) ?? [];
      covered.add(rel);
      if (entries.length) {
        for (const entry of entries) {
          covered.add(rel.slice(0, slash + 1) + nfc(entry.name));
          parent.selected.push(entry);
        }
        parent.groups.delete(name.toLowerCase()); // one sift per group, even if both spellings were reported
      }
    }
    out.at = [...covered];
    return gather(queue, out);
  }

  return {
    async mark() {
      const look = async (): Promise<Root | undefined> => {
        try {
          if (!(await stat(root)).isDirectory()) return { missing: 'It is not a folder.' };
          return { text: await readFile(own('mark'), 'utf8') };
        } catch (error) {
          if (!GONE.has(codeOf(error))) return undefined;
          if (!await at(root).catch(() => undefined)) return { missing: 'The folder is not there (moved, deleted, or its drive is not connected).' };
          return await bare() ? { bare: true } : {};
        }
      };
      return await look() ?? (await delay(HELD_MS), await look()) ?? { missing: 'The folder cannot be read now.' };
    },
    async setMark(text) {
      await mkdir(own('parts'), { recursive: true });
      await writeWhole(own('mark'), text);
    },
    async list(only) {
      const some = only && await touched(only);
      if (some) return some;
      local = process.platform === 'win32' && watches > 0 && onSystemDrive(root, await realpath(root).catch(() => ''), process.env.SystemDrive);
      return gather([{ rel: '', dir: root }], { files: new Map(), unread: [], problems: new Map() });
    },
    async hash(rel) {
      try {
        const file = await spot(rel);
        if (typeof file !== 'string') return undefined;
        const before = await at(file);
        if (!before?.isFile()) return undefined;
        const sha = await hashFile(file);
        const entry = entryOf(await lstat(file));
        if (entry.stamp !== entryOf(before).stamp) return undefined;
        return { sha, entry: Math.abs(Date.now() - entry.at) < FRESH_MS ? { ...entry, stamp: '' } : entry };
      } catch { return undefined; } // locked, or being written
    },
    async read(rel, offset) {
      const file = await spot(rel);
      return typeof file === 'string' ? readPiece(file, offset) : undefined;
    },
    aside: (rel, why, sha) => asidePath(rel, why, sha, () => readdir(own('trash')).catch(() => []),
      (paths) => Promise.all(paths.map(async (one) => { const info = await at(own(one)); return info && kindOf(info); }))),
    async put(rel, change) {
      try {
        return await put(rel, change);
      } catch (error) {
        if (IN_USE.has(codeOf(error))) return 'later';
        if (codeOf(error) === 'ENOSPC') return { problem: WHY.full };
        if (GONE.has(codeOf(error))) return 'changed';
        throw error;
      }
    },
    async back(rel, aside, sha) {
      const target = await spot(rel, true);
      if (typeof target === 'string' && !await at(target) && await at(own(aside)) && await hashFile(own(aside)) === sha) await back(own(aside), target);
    },
    async held(sha, size) {
      const here = await fresh(sha);
      return await free() < size - here + SPARE ? 'full' : here;
    },
    async append(sha, offset, bytes) {
      await mkdir(own('parts'), { recursive: true });
      if (await fresh(sha) !== offset) throw new Error('the part is at another place');
      await appendFile(part(sha), bytes);
    },
    async whole(sha) {
      if (await at(part(sha)) && await hashFile(part(sha)) === sha) return true;
      await rm(part(sha), { force: true });
      return false;
    },
    async copy(rel, sha) {
      const file = await spot(rel);
      if (typeof file !== 'string' || !(await at(file))?.isFile()) return false;
      await mkdir(own('parts'), { recursive: true });
      await rm(part(sha), { force: true });
      await copyFile(file, part(sha));
      return this.whole(sha);
    },
    async tidy(wanted) {
      for (const sha of await readdir(own('parts')).catch(() => [])) if (!wanted.has(sha)) await rm(own('parts', sha), { force: true });
      for (const day of overdue(await readdir(own('trash')).catch(() => []))) await rm(own('trash', day), { recursive: true, force: true });
    },
    // Only rely on the native recursive watch on a Windows drive. On Linux some subtrees may silently lack a watch.
    canPace: () => watches > 0 && local,
    watch(changed) {
      try {
        const watcher = fsWatch(root, { recursive: true }, (event, name) => {
          if (!name) { changed(); return; }
          const names = nfc(String(name)).split(path.sep);
          if (!names.some(staysHere)) changed(names.join('/'), event === 'rename');
        });
        watches++;
        let closed = false;
        const stop = () => {
          if (closed) return;
          closed = true;
          watches--;
          watcher.close();
        };
        const lost = () => { if (!closed) { stop(); changed(); } }; // if the folder went away, look again soon
        watcher.on('error', lost);
        watcher.on('close', lost);
        return stop;
      } catch { return () => {}; } // no watch on this system: the regular looks still find every change
    },
  };
}
