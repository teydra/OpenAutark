// Where the bubble's place is kept (Konrad 29.11.2026, task_zbnv2b3h): once per PC, not per company – for the person it is
// one bubble, and it moves between companies (bubble-owner.ts), so it must not jump when another company takes it. The
// file is float-bar.json in the folder every company of this user shares ("…/Autark Companies", companies.ts
// companiesDir). Until then each company kept its own float-bar.json in its data folder; that file is only the start
// value: the first valid one a holder finds, under its bubble lock, is written to the shared file at once (not when the
// person next moves the bubble), so the next company to take the bubble finds the same place instead of its own old one.
// An unplaced default is not persisted; the next holder can still migrate its old place.
// A shared file that is there and valid is never overwritten by an old one. Only the company holding the bubble writes
// (load opens the bubble; only a committed placement change saves); a write goes to a temp file renamed over the place, so a
// reader in another company never sees half a file.
// Owns: reading, migrating and writing the place file. Never: decides the place or which company holds the bubble.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FloatPlace } from './float-bar.ts';

export const FLOAT_PLACE_FILE = 'float-bar.json';

export interface FloatPlaceStore {
  load(): FloatPlace | null;
  save(place: FloatPlace): void;
}

/** A place read from `file`, cleaned to what the bubble knows, or null for a missing or invalid file. */
function read(file: string): FloatPlace | null {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error; // cannot tell what was kept; do not silently replace it
  }
  try {
    const value = JSON.parse(text) as Partial<FloatPlace> | null;
    if (!value || typeof value !== 'object' || typeof value.x !== 'number' || typeof value.y !== 'number' || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
    return { x: value.x, y: value.y, look: value.look === 'tab' ? 'tab' : 'dot', ...(value.hidden === true ? { hidden: true } : {}) };
  } catch { return null; }
}

let writes = 0;
function write(file: string, place: FloatPlace): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${++writes}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(place));
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** The place in `shared` (this PC's), else the company's old file `own` – which is then written to `shared` right away. Saves go to `shared` only. */
export function floatPlaceStore(files: { shared: string; own: string }): FloatPlaceStore {
  const same = path.resolve(files.own) === path.resolve(files.shared);
  return {
    load: () => {
      const shared = read(files.shared);
      if (shared || same) return shared;
      const old = read(files.own);
      if (old) { try { write(files.shared, old); } catch { /* the old place still starts this run; the next move saves it */ } }
      return old;
    },
    save: (place) => {
      if (!read(files.shared) && !same) read(files.own); // do not bypass an I/O failure on the legacy source either
      write(files.shared, place);
    },
  };
}
