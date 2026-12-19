// A folder on this PC's disk as a source of the folder sync (source.ts). Its rule is that no content is ever lost, whatever
// happens in between – a save, a crash, a full disk:
// - put: the target must be exactly what is expected (its sha256, and the same size and time before and after), then it is
//   renamed aside – not overwritten, not deleted –, checked once more there, and the new file is put in only where nothing is.
//   Anything else puts things back and says 'changed'. A file in use is 'later'.
// - every folder on the way must be a real folder of this root under exactly that name: no link, no other drive, and no
//   "docs" where "Docs" is meant (Windows and macOS would open it).
// - list says what it could not read; two names that are one on another system are both left alone.
// What was set aside lies in OWN on the same drive: replaced/ holds the one last copy of a file an update replaced, trash/
// the deletions and the versions a decision dropped, the newest TRASH_DAYS of its day folders by their number – no clock
// decides what goes.
// Owns: the files below one root. Never: decides which version is right or talks to another device.

import { createHash } from 'node:crypto';
import { realpath as realpathCb, watch as fsWatch } from 'node:fs';
import { appendFile, chmod, copyFile, link, lstat, mkdir, open, readFile, readdir, rename, rm, rmdir, stat, statfs, unlink, utimes } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { MAX_FILES, hashFile, portable, readPiece, writeWhole } from '../files/index.ts';
import { OWN, WHY, staysHere, type Change, type Entry, type Listing, type Put, type Source } from './source.ts';

const TRASH_DAYS = 30;
/** Room that stays free on the disk. */
const SPARE = 256 * 1024 * 1024;
/** A file changed this shortly before its hash is hashed again: its time may not move with the next change. */
const FRESH_MS = 3_000;
const MAX_REL = 1_000;
const IN_USE: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES', 'ETXTBSY']);
const GONE: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);

/** The name as the disk has it (JS realpath would keep the letters it was asked with). */
const realpath = promisify(realpathCb.native);
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException)?.code);
const nfc = (text: string): string => text.normalize('NFC');
const same = (a: Stats, b: Stats): boolean => a.size === b.size && a.mtimeMs === b.mtimeMs;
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

export function diskSource(root: string, free = async (): Promise<number> => { const disk = await statfs(root); return disk.bavail * disk.bsize; }): Source {
  const own = (...parts: string[]): string => path.join(root, OWN, ...parts);
  const part = (sha: string): string => own('parts', sha);

  /** The name an entry of `dir` really has (an old Mac drive stores é as two characters). */
  async function named(dir: string, name: string): Promise<string> {
    if (/^[\x20-\x7e]*$/.test(name) || await at(path.join(dir, name))) return name;
    return (await readdir(dir).catch(() => [])).find((other) => nfc(other) === name) ?? name;
  }

  /** Where `rel` lies; undefined: a folder on the way is not there (`make`: it is made). */
  async function spot(rel: string, make = false): Promise<string | undefined | { problem: string }> {
    const parts = rel.split('/');
    if (rel.length > MAX_REL) return { problem: WHY.long };
    if (parts.some((name) => !portable(name) || staysHere(name))) return { problem: WHY.name };
    const top = await stat(root);
    let dir = root;
    for (const name of parts.slice(0, -1)) {
      dir = path.join(dir, await named(dir, name));
      let info = await at(dir);
      if (!info && !make) return undefined;
      if (!info) { await mkdir(dir).catch((error) => { if (codeOf(error) !== 'EEXIST') throw error; }); info = await lstat(dir); }
      if (!info.isDirectory()) return { problem: WHY.blocked };
      if (info.dev !== top.dev) return { problem: WHY.volume };
    }
    const real = nfc(path.relative(await realpath(root), await realpath(dir)).split(path.sep).join('/'));
    if (real !== parts.slice(0, -1).join('/')) return { problem: WHY.clash };
    return path.join(dir, await named(dir, parts.at(-1)!));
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

  async function put(rel: string, { expect, sha, at: time, aside }: Change): Promise<Put> {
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
    if (sha) {
      await utimes(part(sha), time / 1000, time / 1000); // the version's own time, the same everywhere
      const handle = await open(part(sha), 'r+');
      try { await handle.sync(); } finally { await handle.close(); }
      if (before && process.platform !== 'win32') await chmod(part(sha), before.mode);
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
      const made = await lstat(part(sha));
      await moveNew(part(sha), target);
      if (!await named()) { await rename(target, part(sha)); throw Object.assign(new Error('another name came out'), { code: 'NAME' }); }
      const now = await lstat(target);
      return { done: true, entry: same(made, now) ? entryOf(now) : { ...entryOf(now), stamp: '' } }; // changed since: look again
    } catch (error) {
      if (before) await back(own(aside), target);
      if (codeOf(error) === 'NAME') return { problem: WHY.clash };
      if (codeOf(error) === 'EEXIST') return 'changed';
      throw error;
    }
  }

  return {
    async mark() {
      try {
        if (!(await stat(root)).isDirectory()) return { missing: 'It is not a folder.' };
        return { text: await readFile(own('mark'), 'utf8') };
      } catch (error) {
        if (!GONE.has(codeOf(error))) return { missing: 'The folder cannot be read now.' };
        return await at(root).catch(() => undefined) ? {} : { missing: 'The folder is not there (moved, deleted, or its drive is not connected).' };
      }
    },
    async setMark(text) {
      await mkdir(own('parts'), { recursive: true });
      await writeWhole(own('mark'), text);
    },
    async list(): Promise<Listing> {
      const out: Listing = { files: new Map(), unread: [], problems: new Map() };
      const leave = (rel: string, why?: string): void => { out.unread.push(rel); if (why) out.problems.set(rel, why); };
      const { dev } = await stat(root);
      const queue = [{ rel: '', dir: root }];
      for (const { rel: above, dir } of queue) {
        let entries;
        try { entries = await readdir(dir, { withFileTypes: true }); } catch { leave(above); continue; }
        const alike = new Map<string, number>();
        const fold = (name: string): string => nfc(name).toLowerCase();
        for (const { name } of entries) alike.set(fold(name), (alike.get(fold(name)) ?? 0) + 1);
        await Promise.all(entries.map(async (entry) => {
          const name = nfc(entry.name);
          if (staysHere(name)) return;
          const rel = above ? `${above}/${name}` : name;
          const file = path.join(dir, entry.name);
          if (entry.isSymbolicLink()) return leave(rel, WHY.link);
          if (!entry.isDirectory() && !entry.isFile()) return leave(rel);
          if (!portable(name)) return leave(rel, WHY.name);
          if (rel.length > MAX_REL) return leave(rel, WHY.long);
          if (alike.get(fold(entry.name))! > 1) return leave(rel, WHY.clash);
          try {
            const info = await at(file);
            if (!info) return; // gone since
            if (info.isDirectory()) { if (info.dev === dev) queue.push({ rel, dir: file }); else leave(rel, WHY.volume); }
            else if (info.isFile()) out.files.set(rel, entryOf(info)); else leave(rel);
          } catch { leave(rel); }
        }));
        if (out.files.size > MAX_FILES) throw new Error(`The folder holds more than ${MAX_FILES.toLocaleString('en')} files.`);
      }
      return out;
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
    async aside(rel, why, sha) {
      const { dir, name, ext, base } = path.posix.parse(rel);
      if (why === 'replaced') return `replaced/${createHash('sha256').update(rel).digest('hex').slice(0, 12)}/${base}`;
      const file = why === 'lost' ? path.posix.join(dir, `${name} (${sha.slice(0, 8)})${ext}`) : rel;
      const days = (await readdir(own('trash')).catch(() => [])).filter((day) => /^\d{6}-/.test(day)).sort();
      const today = new Date().toISOString().slice(0, 10);
      const last = days.at(-1);
      const fits = async (day: string): Promise<boolean> => { // a file where a folder belongs, or the other way round
        for (let up = path.posix.dirname(file); up !== '.'; up = path.posix.dirname(up)) if ((await at(own('trash', day, up)))?.isDirectory() === false) return false;
        return !(await at(own('trash', day, file)))?.isDirectory();
      };
      if (last?.slice(7) === today && await fits(last)) return `trash/${last}/${file}`;
      return `trash/${String(Number(last?.slice(0, 6) ?? 0) + 1).padStart(6, '0')}-${today}/${file}`;
    },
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
      const days = (await readdir(own('trash')).catch(() => [])).filter((day) => /^\d{6}-/.test(day)).sort();
      for (const day of days.slice(0, -TRASH_DAYS)) await rm(own('trash', day), { recursive: true, force: true });
    },
    watch(changed) {
      try {
        const watcher = fsWatch(root, { recursive: true }, (_event, name) => { if (!name || String(name).split(path.sep)[0] !== OWN) changed(); });
        watcher.on('error', () => { watcher.close(); changed(); }); // the folder may have gone: the next look finds out
        return () => watcher.close();
      } catch { return () => {}; } // no watch on this system: the regular looks still find every change
    },
  };
}
