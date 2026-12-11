// The one first step of every direct browser read and of the login count (owner 09.12.2026, "Find browser passwords"; the rule:
// runtime/rpc/handlers/browser-import.ts): a running browser keeps its
// Login Data open, so the file is copied to a private folder inside the app's own temp folder (<data>/tmp/browser-import,
// mode 0700), read there, and the copy goes in a `finally` – also when the read throws. A quit or crash between copy and
// delete cannot leave one behind for long: the app empties that folder at start and on quit (clearBrowserTmp, runtime/main.ts).
// The copy is never written back; the original is only read.
// Owns: copy, use, delete, the folder. Never: logs, returns or keeps a value; copies a file the person did not pick (the
// caller names it after the click); leaves a copy behind.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';

/** SQLite's side files a live browser may hold next to the database. */
const SIDE_FILES = ['-journal', '-wal'];

/** The folder of all copies: inside the app's temp folder (paths.temp), so the app alone owns and empties it. */
export const browserTmpDir = (temp: string): string => path.join(temp, 'browser-import');

/** Empties the copies folder (start and quit); a folder that is not there is fine. */
export function clearBrowserTmp(temp: string): void {
  try { rmSync(browserTmpDir(temp), { recursive: true, force: true }); } catch { /* in use or gone: the next start tries again */ }
}

/** Runs `use` on a private copy of `file` (a folder of mode 0700 in `tmp`); the copy is deleted afterwards, whatever `use` does. */
export async function withCopy<T>(file: string, use: (copy: string) => T | Promise<T>, tmp: string): Promise<T> {
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(path.join(tmp, 'copy-'));
  try {
    const copy = path.join(folder, 'copy.sqlite');
    copyFileSync(file, copy);
    for (const suffix of SIDE_FILES) if (existsSync(file + suffix)) copyFileSync(file + suffix, copy + suffix);
    return await use(copy);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
