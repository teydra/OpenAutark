// What a version of a plugin in the store is made of: a text with one line per file (its sha256, size and path). The sha256 of
// that text is the version's hash, so whoever has the hash can check every byte of every file against it. The daily run
// (services/plugins/rules.mjs) writes these texts; the same rules are checked here again before anything is fetched or written.
// Owns: the form of that text, which paths a plugin of the store may hold, and its limits. Never: fetches, reads or writes a file.

import { createHash } from 'node:crypto';

export const STORE_LIMITS = { files: 500, bytes: 25 * 1024 * 1024, listBytes: 256 * 1024 } as const;

export interface StoreFile {
  /** Below the plugin's folder, its parts joined by '/'. */
  path: string;
  size: number;
  sha256: string;
}

const PART = /^[A-Za-z0-9._ -]{1,100}$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const LINE = /^([0-9a-f]{64}) (0|[1-9][0-9]{0,8}) (.+)$/;
const MAX_PATH = 180;
const MAX_PARTS = 8;

/** Windows opens a device for such a name in any folder, also with an ending (`nul.txt`). */
export const isDeviceName = (name: string): boolean => DEVICE.test(name.split('.')[0].trim());

/** One part of a path that every system can hold under exactly this name. */
function partFits(part: string): boolean {
  return PART.test(part) && part !== '.' && part !== '..' && part.trim() === part && !part.endsWith('.') && !isDeviceName(part);
}

export function pathFits(path: string): boolean {
  if (path.length > MAX_PATH) return false;
  const parts = path.split('/');
  return parts.length <= MAX_PARTS && parts.every(partFits) && !parts.some((part) => /^(?:\.git|node_modules)$/i.test(part));
}

export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

/** By code units, as the daily run sorts: the same on every PC and in every language. */
const byPath = (a: StoreFile, b: StoreFile): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export const listText = (files: readonly StoreFile[]): string =>
  [...files].sort(byPath).map((file) => `${file.sha256} ${file.size} ${file.path}\n`).join('');

/** The files of the version `pin` names, out of its text as it was served. Undefined: it is not that text, or it breaks a rule. */
export function readFilesList(bytes: Uint8Array, pin: { hash: string; files: number; bytes: number }): StoreFile[] | undefined {
  if (bytes.byteLength > STORE_LIMITS.listBytes || sha256(bytes) !== pin.hash) return undefined;
  const text = Buffer.from(bytes).toString('utf8');
  if (!text.endsWith('\n')) return undefined;
  const files: StoreFile[] = [];
  for (const line of text.slice(0, -1).split('\n')) {
    const found = LINE.exec(line);
    if (!found || !pathFits(found[3])) return undefined;
    files.push({ sha256: found[1], size: Number(found[2]), path: found[3] });
  }
  const size = files.reduce((sum, file) => sum + file.size, 0);
  const fits = files.length === pin.files && size === pin.bytes && files.length <= STORE_LIMITS.files && size <= STORE_LIMITS.bytes;
  return fits && listText(files) === text && standApart(files.map((file) => file.path)) ? files : undefined;
}

/** No two files or folders that Windows takes for one, and no file where another one needs a folder. */
export function standApart(paths: readonly string[]): boolean {
  const folders = foldersOf(paths);
  const names = [...paths, ...folders].map((name) => name.toLowerCase());
  return new Set(names).size === names.length;
}

/** The folders these files need, each after the one it lies in: `a/b/c.js`, `a/d.js` → `a`, `a/b`. */
export function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const parts of paths.map((path) => path.split('/'))) for (let depth = 1; depth < parts.length; depth += 1) folders.add(parts.slice(0, depth).join('/'));
  return [...folders];
}

/** The mark fingerprint.ts gives a folder that holds exactly these files: worked out from the list, whatever lies on the disk. */
export function markOf(files: readonly StoreFile[]): string {
  const hash = createHash('sha256');
  for (const file of [...files].sort(byPath)) hash.update(`${JSON.stringify(file.path)} ${file.sha256}\n`);
  return hash.digest('hex');
}
