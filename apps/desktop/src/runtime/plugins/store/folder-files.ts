// What really lies in a folder, against the list of files a version of the store is made of: whether the folder is exactly
// that version, which of the version's files were changed or are gone, and which files somebody else put there.
// Owns: reading a folder for that. Never: writes, or trusts a name, a size or a time where bytes can be read.

import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isMissing } from '../folder.ts';
import { sha256, type StoreFile } from './files-list.ts';

export interface Contents {
  /** Every ordinary file, by its path below the folder with '/' between the names. */
  files: Map<string, number>;
  folders: string[];
  /** The first thing found that is neither a file nor a folder of its own: a link, a second name of a file elsewhere. */
  odd?: string;
}

/** Everything below `folder`, nothing passed over. Throws when a part of it cannot be read. */
export async function contentsOf(folder: string): Promise<Contents> {
  const files = new Map<string, number>();
  const folders: string[] = [];
  let odd: string | undefined;
  const open = [''];
  for (let at = open.shift(); at !== undefined; at = open.shift()) {
    for (const entry of await readdir(path.join(folder, at), { withFileTypes: true })) {
      const name = at ? `${at}/${entry.name}` : entry.name;
      const info = await lstat(path.join(folder, name));
      if (info.isDirectory()) { folders.push(name); open.push(name); } else if (info.isFile() && info.nlink === 1) files.set(name, info.size); else odd ??= name;
    }
  }
  return { files, folders, ...(odd === undefined ? {} : { odd }) };
}

/** Whether the bytes behind `file` are the ones the list names. A file that is gone is not; one that cannot be read throws. */
export async function isAsListed(folder: string, file: StoreFile): Promise<boolean> {
  const at = path.join(folder, file.path);
  try {
    const info = await lstat(at);
    return info.isFile() && info.size === file.size && sha256(await readFile(at)) === file.sha256;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

export async function changedOf(folder: string, files: readonly StoreFile[]): Promise<string[]> {
  const changed: string[] = [];
  for (const file of files) if (!await isAsListed(folder, file)) changed.push(file.path);
  return changed;
}

/** Whether `folder` holds the listed files byte for byte and, beside them, only the ones named in `more`. */
export async function isExactly(folder: string, files: readonly StoreFile[], more: readonly string[] = []): Promise<boolean> {
  const { files: there, odd } = await contentsOf(folder);
  const named = new Set([...files.map((file) => file.path), ...more]);
  return odd === undefined && there.size === named.size && [...there.keys()].every((name) => named.has(name)) && (await changedOf(folder, files)).length === 0;
}
