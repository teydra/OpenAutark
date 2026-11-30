// Umzug 21.11.2026, part 2 (owner: at home on several PCs, "so halten die sich gegenseitig synchron … Browser und
// Dateien"): the manifest of a home-project mirror (share-project.ts, share-take.ts) – the root home:<agent> of the one
// file engine (devices/files/roots.ts; its paths, walk, look and link guard are the engine's, its rule 'keep both' is
// files/hooks.ts decide). What this PC remembers per folder: <data>/share/project-<hash of the folder>.json – the
// folder's identity (files/scan.ts rootId), every file as last seen (the scanner's entry) and, per home PC, the sha both
// agreed on; written whole by the one writer (files/writer.ts).
// Owns: that file. Never: dials, deletes or writes inside a home project.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole, type Seen } from '../files/index.ts';

/** What travels about a file: sha '' = it is gone. */
export interface Have { rel: string; sha: string; size: number; mtime: number }
/** What this PC remembers of one home project folder; `id`: the folder it was (rootId). */
export interface Index { home: string; id: string; files: Record<string, Seen>; agreed: Record<string, Record<string, string>> }

const indexFile = (data: string, key: string) => path.join(data, 'share', `project-${createHash('sha256').update(key).digest('hex').slice(0, 24)}.json`);
/** Nothing remembered of the folder `id`. */
export const freshIndex = (home: string, id: string): Index => ({ home, id, files: {}, agreed: {} });

/** What this PC remembers of the folder `key` (the folder `id` it is now); fresh when it has nothing for that very folder. */
export async function readIndex(data: string, key: string, home: string, id: string): Promise<Index> {
  try {
    const value = JSON.parse(await readFile(indexFile(data, key), 'utf8')) as Partial<Index>;
    if (value.id === id && value.files && typeof value.files === 'object' && value.agreed && typeof value.agreed === 'object') return { ...value, home } as Index;
  } catch { /* none yet, or unreadable: fresh */ }
  return freshIndex(home, id);
}

/**
 * Forgets what this PC remembered of `key` (its folder went or was replaced). A folder's identity is its device and
 * inode, and a file system may give a new folder the inode of one just removed (ext4 does): a remembered list would
 * then count for the new folder, and its missing files as deleted here (CI 23.11.2026). Gone means forgotten.
 */
export async function forgetIndex(data: string, key: string): Promise<void> {
  await rm(indexFile(data, key), { force: true });
}

export async function writeIndex(data: string, key: string, index: Index): Promise<void> {
  const file = indexFile(data, key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeWhole(file, JSON.stringify(index));
}
