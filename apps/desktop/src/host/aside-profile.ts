// Reading a data folder's database schema without touching it, and the one answer to "can this set-aside folder be opened
// now?" (08.12.2026, restore choice): main/old-profile.ts reads a folder's schema here before it sets it aside or brings it
// back, and the old-data to-do (runtime/old-data/consent.ts) asks openableAside before it offers to bring the folder back.
// Both layers call the same function, so the to-do never offers what the start would refuse.
// Owns: the read-only schema peek and the openable rule. Never changes the profile. Ownership lives beside it.

import { privateFile, companyOwnership, type CompanyOwnership } from './company-ownership.ts';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { MIN_UPGRADE_SCHEMA, UNREADABLE } from '../shared/model/old-profile.ts';

export const DATABASE = 'workforce.db';

function walBytes(file: string): number {
  try { return statSync(`${file}-wal`).size; } catch { return 0; }
}

/**
 * The stored schema through a read-only handle that is always closed; 'unreadable' for a damaged file; undefined when it
 * cannot tell (a lock). Without pending WAL content the file is opened `immutable`: SQLite then creates no -wal/-shm
 * beside it and takes no lock, so the folder goes aside byte for byte as it was. An immutable read that finds the file
 * damaged is read once more the ordinary way (which honours locks): a running instance's checkpoint is no damage.
 */
export function readSchema(file: string, owner?: CompanyOwnership): number | 'unreadable' | undefined {
  try {
    using ownership = owner?.covers(path.dirname(file)) ? undefined : companyOwnership(path.dirname(file), 'shared');
    privateFile(file);
    const quiet = walBytes(file) === 0 ? peekSchema(file, true) : undefined;
    return quiet === undefined || quiet === 'unreadable' ? peekSchema(file, false) : quiet;
  } catch { return undefined; }
}

function peekSchema(file: string, immutable: boolean): number | 'unreadable' | undefined {
  let raw: DatabaseSync | undefined;
  try {
    const url = pathToFileURL(file);
    if (immutable) url.searchParams.set('immutable', '1');
    raw = new DatabaseSync(url, { readOnly: true });
    raw.prepare('SELECT count(*) FROM sqlite_master').get();
    if (!raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).get()) return 0;
    const row = raw.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value?: unknown } | undefined;
    const value = Number(row?.value ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch (error) {
    return UNREADABLE.test(error instanceof Error ? error.message : String(error)) ? 'unreadable' : undefined;
  } finally {
    try { raw?.close(); } catch { /* closed */ }
  }
}

/**
 * True when this app can open the set-aside folder `aside` as the data folder `dataDir` now: it lies beside `dataDir` (its
 * note's path, never another place), exists, holds a workforce.db, and that database's schema is one this app updates
 * (≥ MIN_UPGRADE_SCHEMA) and not newer than this app's own (`appSchema`).
 */
export function openableAside(dataDir: string, aside: string, appSchema: number, owner?: CompanyOwnership): boolean {
  try {
    const dir = path.resolve(aside);
    if (dir === path.resolve(dataDir) || path.dirname(dir) !== path.dirname(path.resolve(dataDir))) return false;
    if (!statSync(dir).isDirectory()) return false;
    const file = path.join(dir, DATABASE);
    if (!existsSync(file)) return false;
    const schema = readSchema(file, owner);
    return typeof schema === 'number' && schema >= MIN_UPGRADE_SCHEMA && schema <= appSchema;
  } catch { return false; }
}
