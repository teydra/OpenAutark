// The one first step of every direct browser read (owner 09.12.2026, "Find browser passwords"): a running browser keeps its
// Login Data open, so the file is copied to a private folder under the temp directory, read there, and the copy goes in a
// `finally` – also when the read throws. The copy is never written back; the original is only read.
// Owns: copy, use, delete. Never: logs, returns or keeps a value; leaves a copy behind.

import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** SQLite's side files a live browser may hold next to the database. */
const SIDE_FILES = ['-journal', '-wal'];

/** Runs `use` on a private copy of `file` (a folder of mode 0700 in `tmp`); the copy is deleted afterwards, whatever `use` does. */
export async function withCopy<T>(file: string, use: (copy: string) => T | Promise<T>, tmp: string = os.tmpdir()): Promise<T> {
  const folder = mkdtempSync(path.join(tmp, 'autark-browser-'));
  try {
    const copy = path.join(folder, 'copy.sqlite');
    copyFileSync(file, copy);
    for (const suffix of SIDE_FILES) if (existsSync(file + suffix)) copyFileSync(file + suffix, copy + suffix);
    return await use(copy);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
