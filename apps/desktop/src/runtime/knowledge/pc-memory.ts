// Gap b4 G6 (owner, 20.12.2026: what one company was told about people, a new one has to know as well, also when the first
// is deleted by now): what the team knows about the person outlives
// one company. Notes about people and the person's own words – memory/people/** and memory/references/** – are kept once
// more in this PC's folder beside the companies ("<first> Companies/person-memory", like the logins folder: no company
// owns it, removing a company takes none with it). A company that starts for the first time with it brings in the notes
// it does not have yet (once: a marker in its memory folder), and from then on keeps its own notes of those folders there
// – at each start, at each write and forget. Only plain copies of Markdown files; the newer file wins, nothing else is
// changed. Not where the person is an employee of another firm (that company's notes are the firm's).
// 25.12.2026 (several users on one PC): each user added on this PC has a folder of their own inside it (.users/<their id>).
// Everybody from before there were users to choose keeps the folder itself, with every note where it lies: nothing is ever
// moved or shared out. A user's own folder is made with the user (root/local-users.ts), and each company of theirs keeps it:
// also with the choice of users switched off, and when the user's registration on this PC is gone. While it cannot be read
// whose a company is, its notes stay in the company until a later start.
// A copy is put in place whole: a process stopped in the middle leaves the note as it was, and the next start goes on; the
// unfinished copy goes a day later. A note that cannot be put in place now holds up no other one.
// Owns: that folder's place, which notes go there and the copying. Never: reads another company's folder, deletes a
// note of a company, reads or changes another user's notes, or copies anything outside those two memory folders.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { PC_MEMORY_FOLDER, USER_NOTES_FOLDER } from '../../shared/model/companies.ts'; // a reserved folder: never listed, started or woken as a company
import { putInPlaceSync, tempBeside } from '../devices/files/writer.ts';
import { addedUser } from '../root/local-users.ts';
import { verifiedBindings } from '../root/person.ts';
import { statFile } from '../root/text-doc.ts';

/** This PC's folder of person notes beside the companies. */
export { PC_MEMORY_FOLDER };
/** The memory folders that are about the person, not about one company. */
export const PERSON_AREAS = ['people', 'references'] as const;
/** In a company's memory folder: it brought the person notes of its user's folder in once (a dot name: search never sees it). */
const SEEDED = '.person-memory-seeded';
/** Any unfinished copy with a name like those of copy below, whoever left it, and the age from which no start can still be writing it. */
const UNFINISHED = /\.md\.[0-9a-f-]{36}\.tmp$/i;
const UNFINISHED_MS = 24 * 60 * 60_000;

/** The folder for the notes of this company's user; undefined without AppInfo.companies (a test profile, headless), or while it cannot be read whose company this is. */
export function pcMemoryDir(app: Pick<AppInfo, 'companies' | 'dataDir'>): string | undefined {
  if (!app.companies) return undefined;
  const dir = path.join(app.companies.dir, PC_MEMORY_FOLDER);
  const users = path.join(dir, USER_NOTES_FOLDER);
  try {
    if (statFile(users)) { // this PC has added users: a folder that is this company's user's stays theirs, whatever else is known of them
      const id = verifiedBindings(app)(app.dataDir)?.id;
      if (!id) return undefined;
      if (statFile(path.join(users, id))) return path.join(users, id);
    }
  } catch { return undefined; }
  const user = addedUser(app);
  if (user === undefined) return undefined;
  return user === null ? dir : path.join(users, user);
}

/** Whether `pcDir` is the folder of one added user. */
const ofUser = (pcDir: string): boolean => path.basename(path.dirname(pcDir)) === USER_NOTES_FOLDER;

/** The marker for `pcDir`: one per user's folder, so a company that goes to another user here brings in that user's notes once as well. */
function seededFrom(pcDir: string): string {
  return ofUser(pcDir) ? `${SEEDED}.${path.basename(pcDir)}` : SEEDED;
}

/** Whether a note's path (relative, '/') is a person note: a Markdown file in one of PERSON_AREAS. */
export function isPersonNote(rel: string): boolean {
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  return /\.md$/i.test(clean) && PERSON_AREAS.some((area) => clean.startsWith(`${area}/`)) && !clean.split('/').some((part) => part === '..' || part.startsWith('.'));
}

/** Every file of the PERSON_AREAS below `root`, as relative '/' paths; none with a dot name. */
function filesIn(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let items: import('node:fs').Dirent[];
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      if (item.name.startsWith('.')) continue;
      const next = `${rel}/${item.name}`;
      if (item.isDirectory()) walk(path.join(dir, item.name), next);
      else if (item.isFile()) out.push(next);
    }
  };
  for (const area of PERSON_AREAS) walk(path.join(root, area), area);
  return out;
}

const personNotes = (root: string): string[] => filesIn(root).filter(isPersonNote);

/** Removes the copies below `root` that a stop left unfinished. Their age counts from when they were made here: the time they were written is their note's. */
function sweep(root: string, now: number): void {
  for (const rel of filesIn(root)) {
    if (!UNFINISHED.test(rel)) continue;
    const file = path.join(root, ...rel.split('/'));
    try {
      const { ctimeMs, birthtimeMs } = statSync(file);
      if (now - Math.max(ctimeMs, birthtimeMs) > UNFINISHED_MS) rmSync(file, { force: true });
    } catch { /* held or gone: the next start looks again */ }
  }
}

const mtime = (file: string): number => { try { return statSync(file).mtimeMs; } catch { return -1; } };

/** Copies `rel` from one tree to the other when it is missing there or older there (`onlyMissing`: only when missing). */
function copy(fromRoot: string, toRoot: string, rel: string, onlyMissing = false): boolean {
  const from = path.join(fromRoot, ...rel.split('/'));
  const to = path.join(toRoot, ...rel.split('/'));
  const there = mtime(to);
  if (there >= 0 && (onlyMissing || there + 1 >= mtime(from))) return false; // within a millisecond is the same version (a copy carries its source's time)
  mkdirSync(path.dirname(to), { recursive: true });
  const source = statSync(from);
  // Half a note under its own name would be the newer one, and go over the whole one at the next start. A short name of its own: a long one has no room for more.
  const temp = tempBeside(path.join(path.dirname(to), 'note.md'));
  try {
    copyFileSync(from, temp);
    utimesSync(temp, source.atimeMs / 1000, source.mtimeMs / 1000); // the copy keeps its note's time: a note just brought in is not newer than its source
    putInPlaceSync(temp, to);
  } finally { rmSync(temp, { force: true }); }
  return true;
}

/** One note written in a company: its copy in the PC folder (a person note only). */
export function keepPersonNote(root: string, pcDir: string, rel: string): void {
  if (isPersonNote(rel) && existsSync(path.join(root, ...rel.split('/')))) copy(root, pcDir, rel);
}

/** One note forgotten in a company: its copy in the PC folder goes too, so a new company does not bring it back. */
export function forgetPersonNote(pcDir: string, rel: string): void {
  if (isPersonNote(rel)) rmSync(path.join(pcDir, ...rel.split('/')), { force: true });
}

/**
 * At a company's start: the first time, the PC's person notes it lacks come in; then its own person notes go to the PC
 * folder where they are newer. Returns how many came in and went out. When one could not be put in place, all others are
 * done first, then its error is thrown; the marker waits until every note is in.
 */
export function syncPersonMemory(root: string, pcDir: string, now = Date.now()): { brought: number; kept: number } {
  if (ofUser(pcDir)) mkdirSync(pcDir, { recursive: true }); // it was made with the user: once more where it is gone, before any note
  for (const dir of [root, pcDir]) sweep(dir, now);
  const failed: unknown[] = [];
  const copyAll = (from: string, to: string, onlyMissing: boolean): number => {
    let copied = 0;
    for (const rel of personNotes(from)) {
      try { if (copy(from, to, rel, onlyMissing)) copied++; } catch (error) { failed.push(error); }
    }
    return copied;
  };
  let brought = 0;
  const marker = path.join(root, seededFrom(pcDir));
  if (!existsSync(marker)) {
    brought = copyAll(pcDir, root, true);
    if (!failed.length) {
      mkdirSync(root, { recursive: true });
      writeFileSync(marker, `Person notes of ${pcDir} brought in once.\n`);
    }
  }
  const kept = copyAll(root, pcDir, false);
  if (failed.length) throw failed[0];
  return { brought, kept };
}
