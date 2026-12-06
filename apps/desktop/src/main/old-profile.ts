// An old profile this version cannot open goes aside by itself (04.12.2026, Konrad/Stanislaus: a customer and a Linux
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
// Owns: the decision to set a profile aside, the rename, the note and its one log line (the folder's name only).
// Never: deletes, copies or changes the old data (a rename that failed leaves one line in its logs, as the repair start
// after it does), overwrites a folder, or touches another company's folder.

import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { MIN_UPGRADE_SCHEMA, OLD_FOLDER, OLD_PROFILE_FILE, UNREADABLE, type OldProfileNote, type OldProfileReason } from '../shared/model/old-profile.ts';

const DATABASE = 'workforce.db';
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

function walBytes(file: string): number {
  try { return statSync(`${file}-wal`).size; } catch { return 0; }
}

/**
 * The stored schema through a read-only handle that is always closed; 'unreadable' for a damaged file; undefined when it
 * cannot tell (a lock). Without pending WAL content the file is opened `immutable`: SQLite then creates no -wal/-shm
 * beside it and takes no lock, so the folder goes aside byte for byte as it was. An immutable read that finds the file
 * damaged is read once more the ordinary way (which honours locks): a running instance's checkpoint is no damage.
 */
function readSchema(file: string): number | 'unreadable' | undefined {
  const quiet = walBytes(file) === 0 ? peekSchema(file, true) : undefined;
  return quiet === undefined || quiet === 'unreadable' ? peekSchema(file, false) : quiet;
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
export function oldProfileVerdict(dataDir: string, version: string): OldProfileVerdict | undefined {
  const file = path.join(dataDir, DATABASE);
  if (!existsSync(file)) {
    if (!oldFolderOnly(dataDir)) return undefined;
    const schema = readSchema(path.join(path.dirname(dataDir), OLD_FOLDER, DATABASE));
    return { reason: 'old_folder', ...(typeof schema === 'number' && schema > 0 ? { schema } : {}) };
  }
  const schema = readSchema(file);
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
    if (!existsSync(candidate)) return candidate;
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

function hasEntries(dir: string): boolean {
  try { return readdirSync(dir).length > 0; } catch { return false; }
}

/** The top of main/index.ts: sets an old profile aside when this version cannot open it; never throws. */
export function moveAsideOldProfile(input: MoveAsideInput): MoveAside {
  const dataDir = path.resolve(input.dataDir);
  const now = (input.now ?? Date.now)();
  let verdict: OldProfileVerdict | undefined;
  try { verdict = oldProfileVerdict(dataDir, input.version); } catch { return { kind: 'none' }; }
  if (!verdict) return { kind: 'none' };
  if (heldByRunningApp(dataDir, input.platform)) return { kind: 'held' };
  // The old name's folder stays where it is; "Autark" goes aside only when something lies in it (a repair start's journal).
  const move = verdict.reason !== 'old_folder' || hasEntries(dataDir);
  const aside = move ? asideName(dataDir, now) : undefined;
  if (aside) {
    const code = renameWithRetry(dataDir, aside, input);
    if (code) {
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
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(dataDir, OLD_PROFILE_FILE);
    writeFileSync(`${file}.part`, `${JSON.stringify(note, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${file}.part`, file);
  } catch { /* the start goes on fresh; only the first run's line is missing */ }
  const schema = verdict.schema !== undefined ? `, schema ${verdict.schema}` : '';
  logLine(dataDir, aside
    ? `old profile set aside (${verdict.reason}${schema}): ${path.basename(aside)} – nothing deleted`
    : `old profile left in "${OLD_FOLDER}" (${verdict.reason}); starting fresh`, now);
  return { kind: 'moved', note, ...(aside ? { aside } : {}) };
}
// Explicit Start fresh: only the next process carrying this one-use token may act. No path
// is taken from argv or from the request file; the selected company's userData is the target.
export const FRESH_FLAG = '--repair-fresh=';
const TOKEN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const requestFile = (dir: string, token: string) => path.join(dir, `.repair-fresh-${token}.json`);

export function stageFreshStart(dataDir: string, version: string, schema?: number): string {
  if (!lstatSync(dataDir).isDirectory()) throw new Error('Data folder is not a local directory');
  const token = randomUUID();
  writeFileSync(requestFile(dataDir, token), JSON.stringify({ version, schema, at: Date.now() }), { flag: 'wx', mode: 0o600 });
  return token;
}

export type FreshStartResult = { kind: 'moved'; note: OldProfileNote; aside: string } | { kind: 'failed'; message: string };

export function applyFreshStart(input: MoveAsideInput, token: string): FreshStartResult {
  const dataDir = path.resolve(input.dataDir);
  const now = (input.now ?? Date.now)();
  const unchanged: FreshStartResult = { kind: 'failed', message: 'Your data folder was not moved. Close other Autark windows or apps using it, then try again.' };
  let request: { version?: unknown; schema?: unknown; at?: unknown };
  try {
    if (!TOKEN.test(token) || !lstatSync(dataDir).isDirectory() || heldByRunningApp(dataDir, input.platform)) return unchanged;
    const file = requestFile(dataDir, token);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 1024) return unchanged;
    request = JSON.parse(readFileSync(file, 'utf8'));
    if (!request || request.version !== input.version || typeof request.at !== 'number' || now - request.at > 10 * 60_000) return unchanged;
    unlinkSync(file);
  } catch { return unchanged; }

  const aside = asideName(dataDir, now);
  const oldFolder = oldFolderOnly(dataDir);
  const original = oldFolder ? path.join(path.dirname(dataDir), OLD_FOLDER) : aside;
  const schema = oldFolder ? readSchema(path.join(original, DATABASE))
    : typeof request.schema === 'number' ? request.schema : readSchema(path.join(dataDir, DATABASE));
  const note: OldProfileNote = {
    reason: oldFolder ? 'old_folder' : 'start_fresh',
    path: original, at: now,
    ...(typeof schema === 'number' && schema > 0 ? { schema } : {}),
  };
  let staged: string | undefined;
  try {
    // Prepare the new folder and marker first, so lack of write permission or space
    // cannot move the old folder without also making a fresh folder ready.
    staged = mkdtempSync(path.join(path.dirname(dataDir), '.autark-fresh-'));
    writeFileSync(path.join(staged, OLD_PROFILE_FILE), JSON.stringify(note, null, 2), { flag: 'wx', mode: 0o600 });
    if (renameWithRetry(dataDir, aside, input)) return unchanged;
    if (renameWithRetry(staged, dataDir, input)) {
      if (!existsSync(dataDir) && !renameWithRetry(aside, dataDir, input)) return unchanged;
      return { kind: 'failed', message: `Autark could not finish starting fresh. Your data is safe in ${aside}. Nothing was deleted.` };
    }
    return { kind: 'moved', note, aside };
  } catch { return unchanged; }
  finally {
    if (staged) {
      // Only remove the marker and temp directory we created, never any profile.
      try { unlinkSync(path.join(staged, OLD_PROFILE_FILE)); } catch { /* moved or not written */ }
      try { rmdirSync(staged); } catch { /* moved or no longer empty */ }
    }
  }
}
