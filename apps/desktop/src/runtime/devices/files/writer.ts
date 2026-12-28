// The one writer of the file engine (rebuild identity-sync P7, 30.11.2026): a file that arrives from another device –
// and a file this app writes whole (a plan login, a browser state, a CLI home's note) – grows beside
// its target under a temp name and is put in place by a rename, so nobody ever reads half a file. Where Windows refuses
// the rename (EPERM, EBUSY, EACCES: the target is open elsewhere, e.g. by a virus scanner) the bytes are copied over the
// target instead – in one synchronous step only up to SYNC_COPY_MAX (a bigger one waits for its next try). A secret
// (logins, browser states: the caller passes `mode`) is written with mode 0600, set again after the write. The rule 'never
// overwrite' (root send:<id>): placeFile creates the final name exclusively first and fills it, so two landings never
// overwrite each other; placeFolder takes the first free folder name.
// Owns: these writes and the free names. Never: decides which paths may be written (the roots and the guard do) or
// logs content.

import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { chmod, copyFile, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exists } from '../basics.ts';

const REFUSED: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** At most this many bytes are copied in one synchronous step; a bigger file waits for its next try (sync/kinds/files.ts). */
const SYNC_COPY_MAX = 4 * 1024 * 1024;

/** A free temp name beside `file`, under `ending` (the root's own: its watchers and walks pass such a name by). */
export const tempBeside = (file: string, ending = '.tmp'): string => `${file}.${randomUUID()}${ending}`;

/** Puts `temp` in place of `file` (same folder): a rename (`move`, tests), or a copy over the target where the rename is refused. */
export async function putInPlace(temp: string, file: string, move: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  try {
    await move(temp, file);
  } catch (error) {
    if (!REFUSED.has(String((error as NodeJS.ErrnoException)?.code))) throw error;
    await copyFile(temp, file);
    await rm(temp, { force: true });
  }
}

/** putInPlace in one synchronous step (sync/kinds/files.ts: no save here can land between the last look and the file in place). */
export function putInPlaceSync(temp: string, file: string, move: (from: string, to: string) => void = renameSync): void {
  try {
    move(temp, file);
  } catch (error) {
    if (!REFUSED.has(String((error as NodeJS.ErrnoException)?.code)) || statSync(temp).size > SYNC_COPY_MAX) throw error;
    copyFileSync(temp, file);
    rmSync(temp, { force: true });
  }
}

/** How a whole file is written: `mode` 0o600 for a secret. */
export interface Whole { mode?: number }
/** `flush`: its bytes are on the disk before it is put in place, or it throws. */
export interface WholeNow extends Whole { flush?: boolean }

/** Writes `bytes` as `file`, whole: a temp file beside it, then put in place. */
export async function writeWhole(file: string, bytes: Uint8Array | string, { mode }: Whole = {}): Promise<void> {
  const temp = tempBeside(file);
  try {
    await writeFile(temp, bytes, mode === undefined ? {} : { mode });
    if (mode !== undefined) await chmod(temp, mode);
    await putInPlace(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

/** writeWhole in one synchronous step. */
export function writeWholeSync(file: string, bytes: Uint8Array | string, { mode, flush = false }: WholeNow = {}): void {
  const temp = tempBeside(file);
  try {
    writeFileSync(temp, bytes, mode === undefined ? { flush } : { mode, flush });
    if (mode !== undefined) chmodSync(temp, mode);
    putInPlaceSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** The n-th candidate: "name", "name (2).ext", … ("name (2)" for a folder). */
function candidate(dir: string, name: string, n: number, folder: boolean): string {
  if (n === 1) return path.join(dir, name);
  const { name: stem, ext } = folder ? { name, ext: '' } : path.parse(name); // '.env' parses as a name without extension
  return path.join(dir, `${stem} (${n})${ext}`);
}

/** Puts the finished `part` in `dir` under the first free name: that name is created exclusively first, then filled. */
export async function placeFile(part: string, dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const target = candidate(dir, name, n, false);
    let handle;
    try { handle = await open(target, 'wx'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue; throw error; }
    try {
      await handle.close();
      await rename(part, target); // over the empty file just made for it
    } catch (error) {
      if ((await stat(target).catch(() => undefined))?.size === 0) await rm(target, { force: true }).catch(() => undefined);
      throw error;
    }
    return target;
  }
}

/** Puts the finished working folder `work` in `dir` under the first free name. */
export async function placeFolder(work: string, dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const target = candidate(dir, name, n, true);
    if (await exists(target)) continue;
    try { await rename(work, target); return target; } catch (error) { if (await exists(target)) continue; throw error; }
  }
}
