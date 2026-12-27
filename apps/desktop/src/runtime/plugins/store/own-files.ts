// What an update meets in the folder it replaces: files the store did not bring stay with the plugin, files of the store that
// were changed here go to the Recycle Bin with the old folder, and so does a file of one's own where the new version brings
// one of the same name. The person hears how many before the yes. A folder both have is written as the new version writes it:
// Windows takes `Data` and `data` for one folder, and the last look before the move does not.
// Owns: which file is which, and the copy of one's own into the new folder. Never: changes anything in the old one.

import { constants } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { ADD_LIMITS } from '../copy.ts';
import { foldersOf, type StoreFile } from './files-list.ts';
import { changedOf, contentsOf } from './folder-files.ts';
import { notWritten } from './side.ts';

export interface Kept {
  /** One's own files: the path each has below the folder, and the one it gets in the new version's. */
  files: Map<string, string>;
  folders: string[];
  /** How many files that were changed or added here do not come along. */
  lost: number;
}

/** Whether both can lie in one folder on a disk that knows no case: not the same name, and none a folder the other needs as a file. */
function apart(own: string, taken: { files: ReadonlySet<string>; folders: ReadonlySet<string> }): boolean {
  const name = own.toLowerCase();
  return !taken.files.has(name) && !taken.folders.has(name) && !foldersOf([name]).some((folder) => taken.files.has(folder));
}

/** Writes the folders of a path as the new version writes them, as far down as it has them. */
function spelledAs(next: readonly StoreFile[]): (own: string) => string {
  const spelled = new Map(foldersOf(next.map((file) => file.path)).map((folder) => [folder.toLowerCase(), folder]));
  return (own) => {
    const parts = own.split('/');
    for (let depth = parts.length - 1; depth > 0; depth -= 1) {
      const folder = spelled.get(parts.slice(0, depth).join('/').toLowerCase());
      if (folder !== undefined) return [folder, ...parts.slice(depth)].join('/');
    }
    return own;
  };
}

export async function keptOf(folder: string, before: readonly StoreFile[], next: readonly StoreFile[]): Promise<Kept> {
  const { files, folders, odd } = await contentsOf(folder);
  if (odd !== undefined) throw new WorkforceError('conflict', `The plugin's folder holds a link (${odd}), and an update cannot take it along. Take it out of the folder first.`);
  const brought = new Set(before.map((file) => file.path));
  const own = [...files.keys()].filter((file) => !brought.has(file));
  const size = own.reduce((sum, file) => sum + (files.get(file) ?? 0), 0);
  if (own.length > ADD_LIMITS.files || size > ADD_LIMITS.bytes) {
    throw new WorkforceError('conflict', 'Too many files of your own lie in this plugin\'s folder for an update to take them along. Move some of them out of it first.');
  }
  const lower = next.map((file) => file.path.toLowerCase());
  const taken = { files: new Set(lower), folders: new Set(foldersOf(lower)) };
  const spelled = spelledAs(next);
  const kept = new Map<string, string>();
  const places = new Set<string>();
  for (const file of own) {
    const place = spelled(file);
    if (!apart(file, taken) || places.has(place)) continue; // the second: `Data/x` beside `data/x`, on a disk that knows case
    places.add(place);
    kept.set(file, place);
  }
  const changed = (await changedOf(folder, before)).filter((file) => files.has(file)); // one that was deleted here is no loss
  const oldFolders = new Set(foldersOf(before.map((file) => file.path)));
  const ownFolders = folders.filter((one) => !oldFolders.has(one) && !taken.files.has(one.toLowerCase()) && apart(`${one}/x`, taken));
  return { files: kept, folders: ownFolders.map((one) => path.posix.dirname(spelled(`${one}/x`))), lost: own.length - kept.size + changed.length };
}

/** Copies them beside the new version's files. A copy and not a second name for the same file: such a one cannot be checked. */
export async function bringAlong(from: string, to: string, kept: Kept): Promise<void> {
  try {
    for (const folder of new Set([...kept.folders, ...foldersOf([...kept.files.values()])])) await mkdir(path.join(to, folder), { recursive: true });
    for (const [file, place] of kept.files) await copyFile(path.join(from, file), path.join(to, place), constants.COPYFILE_EXCL);
  } catch (error) { throw notWritten(error); }
}
