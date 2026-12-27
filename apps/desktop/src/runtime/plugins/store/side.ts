// The side folder: where the files of a version lie between its download and the person's yes. It is a folder of its own in
// <data>/plugins (the same disk, so it can simply get another name later) whose name begins with a dot, so no list shows it
// and nothing in it runs. It goes away after half an hour, when a newer version takes its place, and when Autark starts.
// Every file is fetched on its own, read no further than the size its line in the list names, compared with that line, and
// only then written. One that does not fit ends it all, and nothing of the download stays.
// Owns: these folders and the download into them. Never: puts anything where it counts as a plugin.

import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { fetchRaw, filesUrl, fileUrl } from './fetch.ts';
import { foldersOf, readFilesList, sha256, STORE_LIMITS, type StoreFile } from './files-list.ts';
import { isExactly } from './folder-files.ts';
import type { StoreEntry } from './list.ts';

export const SIDE = '.store-';
export const KEPT_MS = 30 * 60_000;
const MAX_SIDES = 5;
const AT_ONCE = 6;

export interface Side { hash: string; folder: string; files: StoreFile[]; at: number }

/** The version's files are not there (any more): the list at hand may be an old one. */
export class FilesGone extends WorkforceError {
  constructor() { super('not_found', "The author's files for this plugin cannot be reached right now, so nothing was installed."); }
}

const WRONG = 'What arrived is not what the store lists for this plugin, so nothing was installed. Try again later.';

/** What the disk refused while files were written into a side folder, said so that a person can do something about it. */
export function notWritten(error: unknown): WorkforceError {
  const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
  return new WorkforceError('internal', code === 'ENOSPC' ? 'There is no room left on this PC, so nothing was installed.' : `The plugin's files could not be written on this PC, so nothing was installed (${code}).`, { cause: error });
}

export class SideFolders {
  private readonly plugins: string;
  private readonly now: () => number;
  private readonly sides = new Map<string, Side>();

  constructor(plugins: string, now: () => number) {
    this.plugins = plugins;
    this.now = now;
  }

  /** The files of exactly the version `entry` names, just read and compared: the ones that lie here, else fetched now. */
  async ready(entry: StoreEntry): Promise<Side> {
    await this.sweep();
    const there = this.sides.get(entry.id);
    if (there?.hash === entry.hash && await isExactly(there.folder, there.files).catch(() => false)) { there.at = this.now(); return there; }
    await this.drop(entry.id);
    const side = await this.fetch(entry);
    this.sides.set(entry.id, side);
    return side;
  }

  /** The folder has moved on: it is nobody's side folder any more. */
  taken(id: string): void { this.sides.delete(id); }

  async drop(id: string): Promise<void> {
    const side = this.sides.get(id);
    this.sides.delete(id);
    if (side) await clear(side.folder);
  }

  /** Those that lie here too long, and the oldest when there are many. */
  async sweep(): Promise<void> {
    const sides = [...this.sides].sort(([, a], [, b]) => a.at - b.at);
    for (const [index, [id, side]] of sides.entries()) if (this.now() - side.at >= KEPT_MS || sides.length - index >= MAX_SIDES) await this.drop(id);
  }

  /** What an earlier run left behind. */
  async clean(): Promise<void> {
    const mine = new Set([...this.sides.values()].map((side) => path.basename(side.folder)));
    for (const name of await readdir(this.plugins).catch(() => [])) if (/^\.store-[0-9a-f]{12}$/.test(name) && !mine.has(name)) await clear(path.join(this.plugins, name));
  }

  private async fetch(entry: StoreEntry): Promise<Side> {
    const list = await fetchRaw(filesUrl(entry.hash), STORE_LIMITS.listBytes, { kind: 'file' });
    if (list.status === 'missing') throw new FilesGone();
    const files = list.status === 'new' ? readFilesList(list.bytes, entry) : undefined;
    if (!files) throw new WorkforceError('conflict', WRONG);
    const folder = path.join(this.plugins, `${SIDE}${randomBytes(6).toString('hex')}`);
    const ended = new AbortController();
    try {
      await mkdir(folder, { recursive: true });
      for (const below of foldersOf(files.map((file) => file.path))) await mkdir(path.join(folder, below));
      const left = [...files];
      const work = async (): Promise<void> => {
        for (let file = left.shift(); file && !ended.signal.aborted; file = left.shift()) await this.one(entry, file, folder, ended.signal);
      };
      const workers = Array.from({ length: AT_ONCE }, () => work().catch((error: unknown) => { ended.abort(error); }));
      await Promise.all(workers); // all have ended before the folder goes
      if (ended.signal.aborted) throw ended.signal.reason; // the first error, not what it broke off
      return { hash: entry.hash, folder, files, at: this.now() };
    } catch (error) {
      await clear(folder);
      if (error instanceof WorkforceError) throw error;
      throw notWritten(error);
    }
  }

  private async one(entry: StoreEntry, file: StoreFile, folder: string, signal: AbortSignal): Promise<void> {
    const got = await fetchRaw(fileUrl(entry, file.path), file.size, { signal, kind: 'file' });
    if (got.status === 'missing') throw new FilesGone();
    if (got.status !== 'new' || got.bytes.byteLength !== file.size || sha256(got.bytes) !== file.sha256) throw new WorkforceError('conflict', WRONG);
    await writeFile(path.join(folder, file.path), got.bytes, { flag: 'wx' });
  }
}

/** Only ever a folder this file made. A link in it would go as a link: what it leads to stays. */
const clear = (folder: string): Promise<void> => rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
