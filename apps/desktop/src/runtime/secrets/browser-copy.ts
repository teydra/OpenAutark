// The one first step of every direct browser read and of the login count (owner 09.12.2026, "Find browser passwords"). THE rule for
// the copies, written once (11.12.2026; it replaces the 09.12.2026 "nothing is copied or counted on listing"): when the browser-import
// panel OPENS (Settings › Secrets, or the first-run card, which shows it at once) each found Chromium Login Data is copied into the
// one private folder <data>/tmp/browser-import, its rows are counted with nothing decrypted (browser-count.ts), and the copy is
// deleted at once; on the person's click on Import the ticked ones are copied the same way and decrypted (browser-read.ts). No agent
// starts any of it (the RPCs are the person's own). A running browser keeps its Login Data open, hence the copy; it is made in a
// folder of mode 0700 and goes in a `finally` – also when the read throws – and the app empties the whole folder at start and on
// quit (clearBrowserTmp, runtime/main.ts), so a crash between copy and delete leaves nothing. The copy is never written back.
// Owns: copy, use, delete, the folder. Never: logs, returns or keeps a value; leaves a copy behind.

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
