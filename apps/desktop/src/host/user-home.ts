// A user without a company lives in one company folder that is not set up yet, and that folder becomes his first company in
// place (25.12.2026). Whether it is set up stands in its database, checked read-only by home-folder.ts. For the others –
// main and the windows of other companies – this small file beside it says it: user-home.json = {"version":1,"user":"<person
// id>"}, and "begin":"new" or "begin":"connect" as long as the person has not gone on from what he pressed.
// The database is the truth, the file only its shadow. So every doubt (no file, a cut or foreign one, another version, nobody
// in it) means "this is no home", and the folder is listed: one shown too much does no harm, a hidden company does. Whoever
// hides a folder by it reads it again right then, and nothing is ever deleted because of it.
// Main reads it before Electron is ready: small files, synchronously, and reading never throws.
// Owns: the file's name and form, writing, reading and removing it, and finding a user's home among folders. Never: decides
// who is the same user (the caller's `same` does), whether a folder is set up, or whether there are homes at all (homeOn in
// shared/model/my-id.ts).

import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { personId } from '../shared/home-user.ts';
import { persistChanges } from './replacement-durability.ts';

export const USER_HOME_FILE = 'user-home.json';

/** What the person pressed when his home was made. */
export type HomeBegin = 'new' | 'connect';

export interface UserHome {
  /** The person's id, as in the folder's binding (runtime/root/person.ts). */
  user: string;
  begin?: HomeBegin;
  /** Open setup after linking, never before. Cleared on Back or on entering setup. */
  setup?: true;
}

/** A mark has about 90 bytes. What is larger is something else and is not opened. */
const LARGEST = 1024;

/** The mark in the folder `dir`, read right now; undefined: this is no home. An unknown `begin` counts as absent. */
export function readHome(dir: string): UserHome | undefined {
  try { return markIn(dir); } catch { return undefined; }
}

/** The same, but it throws when the file cannot be read just now: that is no word about what stands in it. */
export function markIn(dir: string): UserHome | undefined {
  const file = path.join(dir, USER_HOME_FILE);
  const found = again(() => lstatSync(file, { throwIfNoEntry: false }));
  if (!found?.isFile() || found.size > LARGEST) return undefined;
  const text = again(() => readFileSync(file, 'utf8'));
  try {
    const { version, user, begin, setup } = JSON.parse(text);
    if (version !== 1 || typeof user !== 'string' || !personId(user)) return undefined;
    return { user, ...(begin === 'connect' && setup === true ? { setup: true as const } : {}), ...(begin === 'new' || begin === 'connect' ? { begin } : {}) };
  } catch { return undefined; }
}

export const isHome = (dir: string): boolean => readHome(dir) !== undefined;

/** Nothing stands under the mark's name. Throws when that cannot be told: an unreadable mark is not a missing one. */
export function noMark(dir: string): boolean {
  const found = lstatSync(path.join(dir, USER_HOME_FILE), { throwIfNoEntry: false });
  return !found || found.isDirectory();
}

/**
 * The home of one user among `folders`, or undefined. `same` says whether a mark's id is this user: the one rule for that
 * stands with the registrations of the users, not here. With several homes of his it is always the same one, whatever order
 * they come in.
 */
export function homeOf<F extends { dir: string }>(folders: readonly F[], same: (user: string) => boolean): F | undefined {
  return [...folders].sort((a, b) => a.dir.localeCompare(b.dir, 'en', { numeric: true })).find(({ dir }) => {
    const home = readHome(dir);
    try { return home !== undefined && same(home.user); } catch { return false; }
  });
}

/** Writes the mark whole or not at all; without `begin` it takes that word out of an older one. Throws when it cannot: the folder is then listed. */
export function writeHome(dir: string, { user, begin, setup }: UserHome): void {
  if (!personId(user)) throw new TypeError('A home needs the id of a person.');
  const file = path.join(dir, USER_HOME_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify({ version: 1, user, begin, setup })}\n`, { mode: 0o600 });
    again(() => renameSync(temp, file));
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Takes the mark away, also an unreadable one; there may be none. Throws when it is still there: the folder must not become a company then. */
export function removeHome(dir: string): void {
  const file = path.join(dir, USER_HOME_FILE);
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (!found || found.isDirectory()) return; // a folder of that name is no mark (readHome), and somebody else's
  again(() => rmSync(file, { force: true }));
  // After a power cut the mark must not be back beside a company that is set up. Some drives cannot sync a folder: it is gone all the same.
  try { persistChanges([], [dir]); } catch { /* as above */ }
}

/** Windows refuses a file for a moment while another program has it open. */
export function again<T>(step: () => T): T {
  for (const wait of [5, 15, 30]) {
    try { return step(); } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
  return step();
}
