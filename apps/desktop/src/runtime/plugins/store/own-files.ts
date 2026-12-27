// What an update meets in the folder it replaces: files the store did not bring stay with the plugin, files of the store that
// were changed here go to the Recycle Bin with the old folder, and so does a file of one's own where the new version brings
// one of the same name. The person hears how many before the yes.
// Owns: which file is which, and the copy of one's own into the new folder. Never: changes anything in the old one.

import { constants } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { ADD_LIMITS } from '../copy.ts';
import { foldersOf, type StoreFile } from './files-list.ts';
import { changedOf, contentsOf } from './folder-files.ts';

export interface Kept {
  /** One's own files, by their path below the folder. */
  files: string[];
  folders: string[];
  /** How many files that were changed or added here do not come along. */
  lost: number;
}

/** Whether both can lie in one folder on a disk that knows no case: not the same name, and none a folder the other needs as a file. */
function apart(own: string, taken: { files: ReadonlySet<string>; folders: ReadonlySet<string> }): boolean {
  const name = own.toLowerCase();
  return !taken.files.has(name) && !taken.folders.has(name) && !foldersOf([name]).some((folder) => taken.files.has(folder));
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
  const kept = own.filter((file) => apart(file, taken));
  const changed = (await changedOf(folder, before)).filter((file) => files.has(file)); // one that was deleted here is no loss
  const oldFolders = new Set(foldersOf(before.map((file) => file.path)));
  return { files: kept, folders: folders.filter((one) => !oldFolders.has(one) && !taken.files.has(one.toLowerCase()) && apart(`${one}/x`, taken)), lost: own.length - kept.length + changed.length };
}

/** Copies them beside the new version's files. A copy and not a second name for the same file: such a one cannot be checked. */
export async function bringAlong(from: string, to: string, kept: Kept): Promise<void> {
  for (const folder of new Set([...kept.folders, ...foldersOf(kept.files)])) await mkdir(path.join(to, folder), { recursive: true });
  for (const file of kept.files) await copyFile(path.join(from, file), path.join(to, file), constants.COPYFILE_EXCL);
}
