// 3.4.53 Watch, folder source: {folder: absolute path} fires when a file is added or changed at the folder's top level.
// fs.watch tells that something moved; after DEBOUNCE_MS of quiet the folder is listed and compared with what the watch
// last saw (name → size and mtime, kv 'watch' / 'folder:<id>', at most MAX_FILES), so a file that came while the PC was
// off still fires at the next start. Files still being written (.crdownload, .part, .tmp, ~$…) and hidden ones count only
// once they have their final name. The first listing only keeps it. File names reach the note quoted (untrusted).
// Owns: listing a folder and the change. Never: reads a file's content, or looks below the top level.

import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { KvRepo } from '../store/kv.ts';
import { UNTRUSTED, fireWatch, quoted, type WatchDeps } from './fire.ts';
import { WATCH_NS } from './page.ts';

export const DEBOUNCE_MS = 3_000;
const MAX_FILES = 5_000;
const PARTIAL = /(\.(crdownload|part|partial|tmp|download|opdownload)$)|(^~\$)|(^\.)/i;

type Seen = Record<string, string>; // name → "size:mtime"

/** The folder's finished files now (top level). */
export async function listFolder(folder: string): Promise<Seen> {
  const out: Seen = {};
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || PARTIAL.test(entry.name)) continue;
    if (Object.keys(out).length >= MAX_FILES) break;
    try {
      const info = await stat(path.join(folder, entry.name));
      out[entry.name] = `${info.size}:${Math.floor(info.mtimeMs)}`;
    } catch { /* gone meanwhile */ }
  }
  return out;
}

/** Lists the watch's folder, compares, keeps what it saw and fires on added or changed files. */
export async function seeFolder(s: WatchDeps, id: string, folder: string, list: (folder: string) => Promise<Seen> = listFolder): Promise<void> {
  const now = await list(folder);
  const kv = new KvRepo(s.db);
  const key = `folder:${id}`;
  const old = kv.get<Seen>(WATCH_NS, key);
  kv.set(WATCH_NS, key, now, s.clock.now());
  if (!old) return; // the first listing only keeps it
  const added = Object.keys(now).filter((name) => !(name in old));
  const changed = Object.keys(now).filter((name) => name in old && old[name] !== now[name]);
  if (!added.length && !changed.length) return;
  const names = (list: string[]) => `${list.slice(0, 10).map((name) => quoted(name, 120)).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
  const parts = [added.length ? `added ${names(added)}` : '', changed.length ? `changed ${names(changed)}` : ''].filter(Boolean);
  fireWatch(s, id, `What changed in ${folder}: ${parts.join('; ')} ${UNTRUSTED}.`);
}
