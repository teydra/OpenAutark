// An old profile this version cannot open goes aside by itself (04.12.2026, Konrad/owner: a customer and a Linux
// laptop stood at the repair screen "This data is from an older Autark (schema 91)…"). At the top of main/index.ts –
// after the company's folder is known, before the keyring name, the single-instance lock, the run state, the logs or
// Chromium open any file in it – the data folder is renamed as a whole to "<name>-old-<UTC time>" beside it when its
// database is older than this version updates (0 < schema < MIN_UPGRADE_SCHEMA), unreadable, or this version's migration
// of it failed at the start before (the start guard pinned migration_failed/data_unreadable for this version in
// boot.json). The app then starts as at its first run; a note in the fresh folder (OLD_PROFILE_FILE) says where the data
// lies and the first run shows it in one line. A first start in "Autark" while only the folder of the old name holds a
// database leaves that folder where it is: "Autark" (repair-start leftovers at most) goes aside, the note points at the old
// one. Data from a newer app (schema_newer) and a failed safety copy (backup_failed) keep the repair screen. Why here:
// on Windows a folder with an open file in it cannot be renamed, and from the single-instance lock on Chromium holds
// `lockfile` open in it – so this runs before, and a running instance on Linux/macOS (its SingletonLock names a live
// process) is left alone; on Windows its open lockfile makes the rename fail. A rename that still fails (an open handle,
// a scanner) is tried RETRIES times, then the start goes on as before and the runtime shows the repair screen.
// 08.12.2026 (bridge for profiles 0.3.29–0.3.38 set aside): "Bring back all my old data" in the old-data to-do stages the
// same one-use token as Start fresh; the next start swaps the folder the note names back in (bringBackOld).
// Owns: the decision to set a profile aside, the rename, the note and its one log line (the folder's name only).
// Never: deletes, copies or changes the old data (a rename that failed leaves one line in its logs, as the repair start
// after it does), overwrites a folder, or touches another company's folder.

import { persistChanges } from '../host/replacement-durability.ts';
import { companyOwnership, requireReplacement, type CompanyOwnership } from '../host/company-ownership.ts';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATABASE, openableAside, readSchema } from '../host/aside-profile.ts';
import { isElectronProfileEntry } from '../shared/model/electron-profile.ts';
import { MIN_UPGRADE_SCHEMA, OLD_FOLDER, OLD_PROFILE_FILE, parseOldProfileNote, type OldProfileNote, type OldProfileReason } from '../shared/model/old-profile.ts';

const JOURNAL = 'boot.json';
const NEW_NAME = 'Autark';
export const RETRIES = 5;
const RETRY_MS = 200;
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

export interface OldProfileVerdict { reason: OldProfileReason; schema?: number }

export type MoveAside =
  | { kind: 'none' }
  | { kind: 'held' } // another instance runs on this folder
  | { kind: 'failed'; reason: OldProfileReason; code: string }
  | { kind: 'moved'; note: OldProfileNote; aside?: string };

export interface MoveAsideInput {
  /** The company's data folder (app.getPath('userData')). */
  dataDir: string;
  /** This app's version (the start guard's pinned problem counts only for it). */
  version: string;
  platform?: string;
  now?: () => number;
  /** Tests: the wait between tries. */
  sleep?: (ms: number) => void;
  /** Tests: the rename. */
  rename?: (from: string, to: string) => void;
}

function errorCode(error: unknown): string {
  return typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'unknown';
}

/** The start guard's pinned problem for this version (runtime/repair/journal.ts) that a fresh folder solves. */
function pinned(dataDir: string, version: string): OldProfileVerdict | undefined {
  try {
    const journal = JSON.parse(readFileSync(path.join(dataDir, JOURNAL), 'utf8')) as { version?: unknown; repair?: { code?: unknown; dataSchema?: unknown } };
    if (journal.version !== version || !journal.repair) return undefined;
    const { code, dataSchema } = journal.repair;
    if (code === 'data_unreadable') return { reason: 'unreadable', ...(typeof dataSchema === 'number' ? { schema: dataSchema } : {}) };
    // Only a migration of supported data (an UpgradeError with its schema); the old security settings' failure has none.
    if (code === 'migration_failed' && typeof dataSchema === 'number' && dataSchema >= MIN_UPGRADE_SCHEMA) return { reason: 'migration_failed', schema: dataSchema };
  } catch { /* no journal */ }
  return undefined;
}

/** The folder of the old name beside "Autark" holds a database and "Autark" none (nor this note yet). */
function oldFolderOnly(dataDir: string): boolean {
  const dir = path.resolve(dataDir);
  return path.basename(dir) === NEW_NAME && !existsSync(path.join(dir, OLD_PROFILE_FILE))
    && existsSync(path.join(path.dirname(dir), OLD_FOLDER, DATABASE));
}

/** Why this folder must go aside, or undefined when the start goes on with it as it is. */
export function oldProfileVerdict(dataDir: string, version: string, owner?: CompanyOwnership): OldProfileVerdict | undefined {
  const file = path.join(dataDir, DATABASE);
  if (!existsSync(file)) {
    if (!oldFolderOnly(dataDir)) return undefined;
    const schema = readSchema(path.join(path.dirname(dataDir), OLD_FOLDER, DATABASE));
    return { reason: 'old_folder', ...(typeof schema === 'number' && schema > 0 ? { schema } : {}) };
  }
  const schema = readSchema(file, owner);
  if (schema === 'unreadable') return { reason: 'unreadable' };
  if (schema !== undefined && schema > 0 && schema < MIN_UPGRADE_SCHEMA) return { reason: 'older_schema', schema };
  return pinned(dataDir, version);
}

/** Linux/macOS: Chromium's SingletonLock ("<host>-<pid>") names a process that still runs (another host: assume it does). */
export function heldByRunningApp(dataDir: string, platform: string = process.platform): boolean {
  if (platform === 'win32') return false; // the running instance's open lockfile makes the rename fail instead
  let target: string;
  try {
    if (!lstatSync(path.join(dataDir, 'SingletonLock')).isSymbolicLink()) return false;
    target = readlinkSync(path.join(dataDir, 'SingletonLock'));
  } catch {
    return false;
  }
  const match = /^(.*)-(\d+)$/.exec(target);
  if (!match) return true;
  if (match[1] !== os.hostname()) return true;
  try {
    process.kill(Number(match[2]), 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
}

/** "<name>-old-2026-12-04T18-30-00" beside the folder (UTC; "-2", "-3" … when taken). Never a company id (capital T). */
export function asideName(dataDir: string, now: number): string {
  const dir = path.resolve(dataDir);
  const base = `${path.basename(dir)}-old-${new Date(now).toISOString().slice(0, 19).replace(/:/g, '-')}`;
  for (let n = 1; ; n += 1) {
    const candidate = path.join(path.dirname(dir), n === 1 ? base : `${base}-${n}`);
    if (!lstatSync(candidate, { throwIfNoEntry: false })) return candidate;
  }
}

function defaultSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** One rename, tried again while the folder is busy (a scanner, a handle that is closing). Returns the error code or undefined. */
function renameWithRetry(from: string, to: string, input: MoveAsideInput): string | undefined {
  for (let attempt = 1; ; attempt += 1) {
    try {
      (input.rename ?? renameSync)(from, to);
      return undefined;
    } catch (error) {
      const code = errorCode(error);
      if (!BUSY.has(code) || attempt >= RETRIES) return code;
      (input.sleep ?? defaultSleep)(RETRY_MS * attempt);
    }
  }
}

function logLine(dataDir: string, message: string, now: number): void {
  try {
    mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
    appendFileSync(path.join(dataDir, 'logs', 'main.log'), `${new Date(now).toISOString()} [main] ${message}\n`, { mode: 0o600 });
  } catch { /* a full disk must never stop the start */ }
}

/** The note in the data folder (OLD_PROFILE_FILE), written whole or not at all; false when it could not be written. */
function writeNote(dataDir: string, note: OldProfileNote): boolean {
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(dataDir, OLD_PROFILE_FILE);
    writeFileSync(`${file}.part`, `${JSON.stringify(note, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${file}.part`, file);
    persistChanges([file], [path.dirname(dataDir)]);
    return true;
  } catch { return false; }
}

/**
 * Something of Autark's own lies in the folder (a repair start's journal, logs). Electron's own entries – the keyring
 * marker among them – are not: they belong with the keyring this folder uses, so a folder holding only them stays where it
 * is and the Mac key copy (keyring-name.ts) still runs on it (3.4.43: a marker-only folder went aside before the copy and
 * the start made a new random key).
 */
function hasOwnEntries(dir: string): boolean {
  try { return readdirSync(dir).some((name) => !isElectronProfileEntry(name)); } catch { return false; }
}

/** The top of main/index.ts: sets an old profile aside when this version cannot open it; never throws. */
export function moveAsideOldProfile(input: MoveAsideInput): MoveAside {
  const dataDir = path.resolve(input.dataDir);
  const now = (input.now ?? Date.now)();
  let lock: CompanyOwnership;
  try { lock = companyOwnership(dataDir, 'exclusive'); } catch { return { kind: 'held' }; }
  using owner = lock;
  let verdict: OldProfileVerdict | undefined;
  try { verdict = oldProfileVerdict(dataDir, input.version, owner); } catch { return { kind: 'none' }; }
  if (!verdict) return { kind: 'none' };
  if (heldByRunningApp(dataDir, input.platform)) return { kind: 'held' };
  // The old name's folder stays where it is; "Autark" goes aside only when something of its own lies in it (a repair start's journal).
  const move = verdict.reason !== 'old_folder' || hasOwnEntries(dataDir);
  const aside = move ? asideName(dataDir, now) : undefined;
  if (aside && !lstatSync(dataDir).isDirectory()) return { kind: 'held' };
  using leases = new DisposableStack();
  let complete;
  try {
    requireReplacement();
    if (aside) {
      leases.use(companyOwnership(aside, 'exclusive'));
      complete = owner.beginReplacement(aside);
    }
  } catch { return { kind: 'held' }; }
  if (aside) {
    const code = renameWithRetry(dataDir, aside, input);
    if (code) {
      complete?.();
      logLine(dataDir, `old profile could not be set aside (${verdict.reason}, ${code}); the repair screen shows`, now);
      return { kind: 'failed', reason: verdict.reason, code };
    }
  }
  const note: OldProfileNote = {
    reason: verdict.reason,
    ...(verdict.schema !== undefined ? { schema: verdict.schema } : {}),
    path: verdict.reason === 'old_folder' ? path.join(path.dirname(dataDir), OLD_FOLDER) : aside!,
    at: now,
  };
  if (!writeNote(dataDir, note)) return { kind: 'failed', reason: verdict.reason, code: 'note' };
  complete?.();
  const schema = verdict.schema !== undefined ? `, schema ${verdict.schema}` : '';
  logLine(dataDir, aside
    ? `old profile set aside (${verdict.reason}${schema}): ${path.basename(aside)} – nothing deleted`
    : `old profile left in "${OLD_FOLDER}" (${verdict.reason}); starting fresh`, now);
  return { kind: 'moved', note, ...(aside ? { aside } : {}) };
}
// Explicit Start fresh: only the next process carrying this one-use token may act. No path
// is taken from argv or from the request file; the selected company's userData is the target.
export const FRESH_FLAG = '--repair-fresh=';

/** A restart after startup must not replay the one-use repair request. Electron takes arguments without the executable. */
export function afterFreshStartArgs(argv: readonly string[]): string[] {
  return argv.slice(1).filter(arg => !arg.startsWith(FRESH_FLAG));
}
const TOKEN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const requestFile = (dir: string, token: string) => path.join(dir, `.repair-fresh-${token}.json`);

function stageRequest(dataDir: string, body: Record<string, unknown>): string {
  requireReplacement();
  if (!lstatSync(dataDir).isDirectory()) throw new Error('Data folder is not a local directory');
  const token = randomUUID();
  writeFileSync(requestFile(dataDir, token), JSON.stringify({ ...body, at: Date.now() }), { flag: 'wx', mode: 0o600 });
  return token;
}

export function stageFreshStart(dataDir: string, version: string, schema?: number): string {
  return stageRequest(dataDir, { version, schema });
}

// bridge: remove once 0.3.38 is more than 3 months old (with restoreOffered) – profiles 0.3.29–0.3.38 set aside.
/** "Bring back all my old data" (the old-data to-do): the same one-use token; `appSchema` is the runtime's own schema. */
export function stageBringBack(dataDir: string, version: string, appSchema: number): string {
  return stageRequest(dataDir, { version, restore: true, appSchema });
}

export type FreshStartResult = { kind: 'moved'; note: OldProfileNote; aside: string } | { kind: 'failed'; message: string; restore?: true; told?: true };

/** dataDir goes to `aside`, `incoming` takes its name; a second rename that fails puts dataDir back where it can. */
function swapIn(dataDir: string, aside: string, incoming: string, input: MoveAsideInput): 'swapped' | 'unchanged' | 'stranded' {
  if (renameWithRetry(dataDir, aside, input)) return 'unchanged';
  if (!renameWithRetry(incoming, dataDir, input)) return 'swapped';
  return !existsSync(dataDir) && !renameWithRetry(aside, dataDir, input) ? 'unchanged' : 'stranded';
}

/**
 * The start after "Bring back all my old data": the folder this profile's note names comes back under the profile's name
 * and the current folder goes aside the way every set-aside folder does (asideName, its note pointing at it) – so the
 * newer work is just another set-aside profile, and undoing is the same choice again. The folder is checked again right
 * before any rename (openableAside); when it fails nothing is renamed and the note carries one line for the to-do.
 */
function bringBackOld(input: MoveAsideInput, dataDir: string, now: number, appSchema: number, owner: CompanyOwnership): FreshStartResult {
  let current: OldProfileNote | undefined;
  try { current = parseOldProfileNote(readFileSync(path.join(dataDir, OLD_PROFILE_FILE), 'utf8')); } catch { /* none */ }
  const refuse = (problem: string): FreshStartResult => {
    const told = !!current && writeNote(dataDir, { ...current, restoreOffered: undefined, restoreProblem: problem });
    logLine(dataDir, `old profile not brought back: ${problem}`, now);
    return { kind: 'failed', message: problem, restore: true, ...(told ? { told: true as const } : {}) };
  };
  const old = current ? path.resolve(current.path) : undefined;
  let lock: CompanyOwnership | undefined;
  if (old && path.dirname(old) === path.dirname(dataDir) && existsSync(old)) {
    try { lock = companyOwnership(old, 'exclusive'); } catch { return refuse('Close other apps using your old data and try again. Nothing was moved.'); }
  }
  using incoming = lock;
  if (!old || !incoming || !lstatSync(old).isDirectory() || !openableAside(dataDir, old, appSchema, incoming)) {
    return refuse('Your old data could not be brought back: this Autark can no longer open it. Nothing was moved.');
  }
  const aside = asideName(dataDir, now);
  const schema = readSchema(path.join(dataDir, DATABASE), owner);
  const note: OldProfileNote = { reason: 'restored', path: aside, at: now, ...(typeof schema === 'number' && schema > 0 ? { schema } : {}) };
  using outgoing = companyOwnership(aside, 'exclusive');
  const complete = owner.beginReplacement(aside);
  const consumed = incoming.beginReplacement(dataDir);
  const swapped = swapIn(dataDir, aside, old, input);
  if (swapped === 'unchanged') {
    persistChanges([], [path.dirname(dataDir)]);
    consumed();
    complete();
    return refuse('Your old data could not be brought back: its folder is in use. Close other Autark windows or apps using it, then try again. Nothing was moved.');
  }
  if (swapped === 'stranded') return { kind: 'failed', restore: true, message: `Autark could not bring back your old data. Your newer data is safe in ${aside}. Nothing was deleted.` };
  if (!writeNote(dataDir, note)) {
    return { kind: 'failed', restore: true, message: `Profile recovery incomplete. Preserve both folders, including ${aside}.` };
  }
  consumed();
  complete();
  logLine(dataDir, `old profile brought back (schema ${readSchema(path.join(dataDir, DATABASE), owner) ?? '?'}); the newer one set aside: ${path.basename(aside)} – nothing deleted`, now);
  return { kind: 'moved', note, aside };
}

export function applyFreshStart(input: MoveAsideInput, token: string): FreshStartResult {
  const dataDir = path.resolve(input.dataDir);
  const now = (input.now ?? Date.now)();
  const unchanged: FreshStartResult = { kind: 'failed', message: 'Your data folder was not moved. Close other Autark windows or apps using it, then try again.' };
  let lock: CompanyOwnership;
  try { lock = companyOwnership(dataDir, 'exclusive'); } catch { return unchanged; }
  using owner = lock;
  let request: { version?: unknown; schema?: unknown; at?: unknown; restore?: unknown; appSchema?: unknown };
  try {
    requireReplacement();
    if (!TOKEN.test(token) || !lstatSync(dataDir).isDirectory() || heldByRunningApp(dataDir, input.platform)) return unchanged;
    const file = requestFile(dataDir, token);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 1024) return unchanged;
    request = JSON.parse(readFileSync(file, 'utf8'));
    if (!request || request.version !== input.version || typeof request.at !== 'number' || now - request.at > 10 * 60_000) return unchanged;
    unlinkSync(file);
  } catch { return unchanged; }
  if (request.restore === true) return typeof request.appSchema === 'number' ? bringBackOld(input, dataDir, now, request.appSchema, owner) : unchanged;

  const aside = asideName(dataDir, now);
  const oldFolder = oldFolderOnly(dataDir);
  const original = oldFolder ? path.join(path.dirname(dataDir), OLD_FOLDER) : aside;
  const schema = oldFolder ? readSchema(path.join(original, DATABASE))
    : typeof request.schema === 'number' ? request.schema : readSchema(path.join(dataDir, DATABASE), owner);
  const note: OldProfileNote = {
    reason: oldFolder ? 'old_folder' : 'start_fresh',
    path: original, at: now,
    ...(typeof schema === 'number' && schema > 0 ? { schema } : {}),
  };
  let staged: string | undefined;
  let started = false;
  try {
    // Prepare the new folder and marker first, so lack of write permission or space
    // cannot move the old folder without also making a fresh folder ready.
    staged = mkdtempSync(path.join(path.dirname(dataDir), '.autark-fresh-'));
    writeFileSync(path.join(staged, OLD_PROFILE_FILE), JSON.stringify(note, null, 2), { flag: 'wx', mode: 0o600 });
    using outgoing = companyOwnership(aside, 'exclusive');
    const complete = owner.beginReplacement(aside);
    started = true;
    const swapped = swapIn(dataDir, aside, staged, input);
    if (swapped !== 'stranded') {
      persistChanges(swapped === 'swapped' ? [path.join(dataDir, OLD_PROFILE_FILE)] : [], [path.dirname(dataDir)]);
      complete();
    }
    if (swapped === 'unchanged') return unchanged;
    if (swapped === 'stranded') return { kind: 'failed', message: `Autark could not finish starting fresh. Your data is safe in ${aside}. Nothing was deleted.` };
    return { kind: 'moved', note, aside };
  } catch {
    return started ? { kind: 'failed', message: `Fresh start incomplete. Preserve both folders, including ${aside}.` } : unchanged;
  } finally {
    if (staged) {
      // Only remove the marker and temp directory we created, never any profile.
      try { unlinkSync(path.join(staged, OLD_PROFILE_FILE)); } catch { /* moved or not written */ }
      try { rmdirSync(staged); } catch { /* moved or no longer empty */ }
    }
  }
}
