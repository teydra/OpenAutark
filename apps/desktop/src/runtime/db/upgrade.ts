// Opening the database for this app version (upgrade safety, 23.10.2026). Reads the stored schema
// before anything migrates and refuses data written by a newer app; before the first migration of
// an older schema it takes ONE consistent copy of the data as it was – one per app version: a retry
// of the same version after a failed migration takes none (the database file copied with the WAL emptied and the write
// lock held, else `VACUUM INTO`; 20.12.2026: VACUUM INTO alone kept starts empty for minutes)
// <data>/backups/pre-upgrade/<version>-s<schema>.db plus a .json manifest; written to .part and
// renamed, only with enough free disk space) and then migrates; a finished migration stamps the
// copy's `migratedAt`. A copy made from data an incomplete update left behind is `partial`.
// Pruning keeps the newest KEEP_BACKUPS copies and always the newest clean (not partial) one – the
// real rollback point a released version can open. 24.12.2026: once that one's update has run for SETTLED_MS, the older
// ones go too (dropOlderCopies, a step of compose/quiet-cleanup.ts). Data this version cannot open or update – a failed
// migration, a damaged file, a schema older than MIN_UPGRADE_SCHEMA or newer than it knows – is carried table by table into
// a fresh database while the old files stay whole in quarantine (quarantine.ts, D2 20.12.2026: no repair screen, no Try again);
// a first start in "Autark" while the folder of the old name still holds data starts fresh beside it and notes that folder.
// Only what keeps the data from being kept aside (no disk space, the copy failing) still throws an UpgradeError.
// Owns: the pre-migration copies, their manifests and pruning, the failure stages.
// Never: migrates without the copy, overwrites an existing copy, deletes the newest clean copy or
// live data, or puts SQL text or paths of the person's files into an error message beyond the data
// folder's own names.

import { privateFile, companyOwnership } from '../../host/company-ownership.ts';
import { execFileSync } from '../../host/child-process.ts';
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { UpgradeBackupInfo } from '../../shared/model/repair.ts';
import type { Logger } from '../contracts.ts';
import { Db } from './database.ts';
import { MIN_UPGRADE_SCHEMA, migrate, OLD_FOLDER, olderData, SCHEMA_VERSION } from './migrate.ts';
import { listQuarantine, noteLegacyFolder, salvage, type QuarantineReason } from './quarantine.ts';

type UpgradeStage = 'schema_newer' | 'migration_failed' | 'backup_failed' | 'data_unreadable';

/** A start that must not go on with this data (the repair screen explains it). */
export class UpgradeError extends Error {
  readonly stage: UpgradeStage;
  readonly dataSchema?: number;
  readonly appSchema: number;

  constructor(stage: UpgradeStage, message: string, extra: { dataSchema?: number; cause?: unknown } = {}) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = 'UpgradeError';
    this.stage = stage;
    this.dataSchema = extra.dataSchema;
    this.appSchema = SCHEMA_VERSION;
  }
}

export function isUpgradeError(error: unknown): error is UpgradeError {
  return error instanceof UpgradeError || (error instanceof Error && error.name === 'UpgradeError' && typeof (error as { stage?: unknown }).stage === 'string');
}

/** How many pre-update copies stay (each is a full copy of the database). */
export const KEEP_BACKUPS = 2;
/** An update that ran this long is not taken back past its own copy. */
export const SETTLED_MS = 7 * 24 * 60 * 60 * 1000;
/** Room left on the disk after the copy, on top of its own size. */
const SPARE_BYTES = 64 * 1024 * 1024;
const UNREADABLE = /malformed|not a database|file is encrypted|SQLITE_(?:CORRUPT|NOTADB)/i;
const PASSING = /database or disk is full|disk I\/O error|database is locked|SQLITE_(?:FULL|IOERR|BUSY|LOCKED)/i;

interface OpenOptions {
  /** The database file (<data>/workforce.db). */
  file: string;
  dataDir: string;
  /** This app's version (names the copy). */
  version: string;
  now?: () => number;
  /** Free bytes on the disk of `dir`; undefined = unknown (the copy is tried anyway). */
  freeBytes?: (dir: string) => number | undefined;
  keep?: number;
  log?: Logger;
  /** Tests: a migration step in place of migrate() (e.g. one that fails). */
  migrateFn?: (db: Db) => void;
}

export function backupDir(dataDir: string): string {
  return path.join(dataDir, 'backups', 'pre-upgrade');
}

/** The schema stored in the database (0 = new or empty file). */
export function storedSchema(db: Db): number {
  const table = db.get<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'`);
  if (!table) return 0;
  const row = db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`);
  const value = row ? Number(row.value) : 0;
  return Number.isFinite(value) ? value : 0;
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);
}

function closeQuietly(db: Db | undefined): void {
  try { db?.close(); } catch { /* already closed */ }
}

function defaultFree(dir: string): number | undefined {
  try { const stats = statfsSync(dir); return Number(stats.bavail) * Number(stats.bsize); } catch { return undefined; }
}

/**
 * Opens `file`, takes the pre-update copy when this version migrates older data, and migrates.
 * Throws UpgradeError (database closed) when the start must not go on.
 */
export function openDatabase(options: OpenOptions): Db {
  // Overlap the probe with the lifetime lease taken by Db.
  using ownership = companyOwnership(path.dirname(options.file), 'shared');
  const legacy = unmoved(options);
  if (legacy) {
    noteLegacyFolder(options.dataDir, legacy, options.now);
    options.log?.warn('the folder of the old name still holds data; starting fresh beside it (the Manager gets a task)');
  }
  privateFile(options.file);
  const salvaged = (reason: QuarantineReason, detail: string, fromSchema: number): Db => {
    try {
      salvage({ file: options.file, dataDir: options.dataDir, reason, detail, fromSchema, now: options.now, log: options.log, freeBytes: options.freeBytes });
    } catch (error) {
      const stage = /free disk space/.test(message(error)) ? 'backup_failed' : 'migration_failed';
      throw new UpgradeError(stage, `The data could not be kept aside: ${message(error)}`, { dataSchema: fromSchema, cause: error });
    }
    return new Db(options.file);
  };
  try { probe(options.file); } catch (error) { return salvaged('data_unreadable', message(error), 0); }
  let db: Db | undefined;
  let from: number;
  try {
    db = new Db(options.file);
    from = storedSchema(db);
  } catch (error) {
    closeQuietly(db);
    if (UNREADABLE.test(message(error))) return salvaged('data_unreadable', message(error), 0);
    throw error;
  }
  if (from > SCHEMA_VERSION) {
    closeQuietly(db);
    return salvaged('schema_newer', `The data was saved by a newer version of Autark (schema ${from}; this version knows ${SCHEMA_VERSION}).`, from);
  }
  if (from > 0 && from < MIN_UPGRADE_SCHEMA) { // older than this version updates: carried table by table instead
    closeQuietly(db);
    return salvaged('schema_older', olderData(from), from);
  }
  if (from > 0 && from < SCHEMA_VERSION) {
    try {
      const started = Date.now();
      const { info: copy, how } = ensurePreUpgradeBackup(db, { ...options, from });
      options.log?.info('pre-update copy ready', { id: copy.id, schema: from, to: SCHEMA_VERSION, how, ms: Date.now() - started });
    } catch (error) {
      closeQuietly(db);
      throw new UpgradeError('backup_failed', `The safety copy before the update could not be made: ${message(error)}`, { dataSchema: from, cause: error });
    }
  }
  try {
    (options.migrateFn ?? ((target: Db) => { migrate(target); }))(db);
  } catch (error) {
    let reached = from;
    try { reached = storedSchema(db); } catch { /* keep the schema read before */ }
    closeQuietly(db);
    // A full disk, a lock or an I/O fault says nothing about the data: the next start tries again, nothing is moved.
    if (PASSING.test(message(error))) throw new UpgradeError('migration_failed', `Updating the data from schema ${reached} failed: ${message(error)}`, { dataSchema: reached, cause: error });
    if (UNREADABLE.test(message(error))) return salvaged('data_unreadable', message(error), reached);
    return salvaged('migration_failed', `Updating the data from schema ${reached} failed: ${message(error)}`, reached);
  }
  if (from > 0 && from < SCHEMA_VERSION) markMigrated(options);
  return db;
}

/** True when `file` holds older data this version will copy and migrate (read-only peek; false when unreadable, new or refused). */
export function upgradePending(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    using ownership = companyOwnership(path.dirname(file), 'shared');
    privateFile(file);
    using raw = new DatabaseSync(file, { readOnly: true });
    const row = raw.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value?: string } | undefined;
    const schema = Number(row?.value ?? 0);
    return schema >= MIN_UPGRADE_SCHEMA && schema < SCHEMA_VERSION;
  } catch {
    return false;
  }
}

/**
 * No data here yet, this is the "Autark" folder and the folder of the old name beside it still holds a database that
 * was never noted before: its path (the start goes on fresh, the Manager gets a task naming it), else undefined.
 */
function unmoved(options: Pick<OpenOptions, 'file' | 'dataDir'>): string | undefined {
  if (existsSync(options.file) || path.basename(path.resolve(options.dataDir)) !== 'Autark') return undefined;
  const old = path.join(path.dirname(path.resolve(options.dataDir)), OLD_FOLDER);
  if (!existsSync(path.join(old, path.basename(options.file)))) return undefined;
  return listQuarantine(options.dataDir).some((report) => report.reason === 'legacy_folder') ? undefined : old;
}

/**
 * Reads the schema list once through a raw handle that is always closed: a damaged file fails here
 * (thrown, the caller salvages) instead of inside Db's constructor, whose half-open handle would keep the file
 * locked on Windows (the salvage must be able to swap it).
 */
function probe(file: string): void {
  if (!existsSync(file)) return;
  try {
    using raw = new DatabaseSync(file, { readOnly: true });
    raw.prepare(`SELECT count(*) FROM sqlite_master`).get();
  } catch (error) {
    if (UNREADABLE.test(message(error))) throw error;
    // Anything else (a lock, a WAL that needs writing) is left to the real open below.
  }
}

function safeVersion(version: string): string {
  return version.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40) || 'unknown';
}

function readManifest(file: string): UpgradeBackupInfo | undefined {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<UpgradeBackupInfo>;
    if (typeof value.id !== 'string' || typeof value.appVersion !== 'string' || typeof value.schema !== 'number' || typeof value.createdAt !== 'number') return undefined;
    return {
      id: value.id, appVersion: value.appVersion, schema: value.schema, bytes: Number(value.bytes) || 0, createdAt: value.createdAt,
      ...(typeof value.migratedAt === 'number' ? { migratedAt: value.migratedAt } : {}),
      ...(value.partial === true ? { partial: true as const } : {}),
    };
  } catch {
    return undefined;
  }
}

function writeManifest(dataDir: string, info: UpgradeBackupInfo): void {
  const file = path.join(backupDir(dataDir), `${info.id}.json`);
  writeFileSync(`${file}.part`, `${JSON.stringify({ ...info, targetSchema: SCHEMA_VERSION }, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** The migration of this version finished: its copy is a state the migration started from cleanly. */
function markMigrated(options: OpenOptions): void {
  try {
    const own = listUpgradeBackups(options.dataDir).find((info) => info.appVersion === options.version);
    if (own && own.migratedAt === undefined) writeManifest(options.dataDir, { ...own, migratedAt: (options.now ?? Date.now)() });
  } catch (error) {
    options.log?.warn('pre-update copy not marked as migrated', { error: message(error) }); // only pruning uses the mark
  }
}

/** The pre-update copies whose database file exists, newest first. */
export function listUpgradeBackups(dataDir: string): UpgradeBackupInfo[] {
  const dir = backupDir(dataDir);
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const list: UpgradeBackupInfo[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const info = readManifest(path.join(dir, name));
    if (info && info.id === name.slice(0, -5) && existsSync(path.join(dir, `${info.id}.db`))) list.push(info);
  }
  return list.sort((a, b) => b.createdAt - a.createdAt || b.schema - a.schema);
}

/** The database file of copy `id` (validated: one of listUpgradeBackups). */
export function upgradeBackupFile(dataDir: string, id: string): string | undefined {
  return listUpgradeBackups(dataDir).some((info) => info.id === id) ? path.join(backupDir(dataDir), `${id}.db`) : undefined;
}

function fileSize(file: string): number {
  try { return statSync(file).size; } catch { return 0; }
}

/** How the copy was made: the database file as it is, VACUUM INTO, or none (this version's copy was there already). */
type CopyHow = 'file' | 'vacuum' | 'kept';

/**
 * A copy of the data as it is now – once per app version: a retry of the same version
 * (after a failed migration, or after a restore) keeps the copy it already made – then prunes.
 */
function ensurePreUpgradeBackup(db: Db, options: OpenOptions & { from: number }): { info: UpgradeBackupInfo; how: CopyHow } {
  const dir = backupDir(options.dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = `${safeVersion(options.version)}-s${options.from}`;
  const target = path.join(dir, `${id}.db`);
  const before = listUpgradeBackups(options.dataDir);
  const existing = before.find((info) => info.appVersion === options.version) ?? before.find((info) => info.id === id);
  if (existing) return { info: existing, how: 'kept' };
  for (const name of readdirSync(dir)) if (name.endsWith('.part')) rmSync(path.join(dir, name), { force: true });
  const needed = fileSize(options.file) + fileSize(`${options.file}-wal`);
  const free = (options.freeBytes ?? defaultFree)(dir);
  if (free !== undefined && free < needed * 1.1 + SPARE_BYTES) {
    throw new Error(`not enough free disk space (about ${Math.ceil((needed * 1.1 + SPARE_BYTES) / 1048576)} MB needed, ${Math.floor(free / 1048576)} MB free)`);
  }
  const part = `${target}.part`;
  rmSync(target, { force: true });
  const how = copyDatabase(db, options.file, part);
  renameSync(part, target);
  // The newest earlier copy whose migration never finished: the data now is what that update left behind.
  const partial = before.length > 0 && before[0].migratedAt === undefined;
  const info: UpgradeBackupInfo = {
    id, appVersion: options.version, schema: options.from, bytes: fileSize(target), createdAt: (options.now ?? Date.now)(),
    ...(partial ? { partial: true as const } : {}),
  };
  writeManifest(options.dataDir, info);
  pruneBackups(options.dataDir, options.keep ?? KEEP_BACKUPS, id);
  return { info, how };
}

/**
 * Writes the copy to `part`. 20.12.2026 (0.3.71 on teydra-server): VACUUM INTO took 26 s to 165 s per company – it
 * rebuilds every table and index, with temp_store = MEMORY on a PC with 1.6 GB free, while every company of the PC
 * did the same at once – and the window stayed empty that long; the same 213 MB copied as a file took 1 s instead of
 * 4. With the WAL emptied into the database file and this connection holding the write lock, that file alone is
 * the data as it is now (in WAL mode only the WAL and the checkpoint change it, and the lock keeps both still), so
 * it is copied as it is and flushed. When the WAL cannot be emptied (another connection still reads an old state) or
 * the copy fails, VACUUM INTO as before.
 */
function copyDatabase(db: Db, file: string, part: string): 'file' | 'vacuum' {
  if (copyFile(db, file, part)) return 'file';
  rmSync(part, { force: true });
  db.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
  return 'vacuum';
}

function copyFile(db: Db, file: string, part: string): boolean {
  let locked = false;
  let wait = 5000;
  try {
    wait = Number(db.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout ?? 5000);
    db.exec('PRAGMA busy_timeout = 0'); // someone else busy with the file: VACUUM INTO at once, no waiting on them first
    const done = db.get<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
    if (!done || Number(done.busy) !== 0) return false;
    db.exec('BEGIN IMMEDIATE');
    locked = true;
    if (fileSize(`${file}-wal`) !== 0) return false; // a write came between the checkpoint and the lock
    copyLiveFile(file, part);
    const handle = openSync(part, 'r+');
    try {
      // The copy as a plain rollback-journal file, as VACUUM INTO wrote it (header bytes 18/19, what journal_mode=DELETE
      // writes): a WAL-mode header would leave -wal/-shm beside it at every open, and no open from a read-only folder.
      writeSync(handle, Buffer.from([1, 1]), 0, 2, 18);
      fsyncSync(handle);
    } finally { closeSync(handle); }
    return true;
  } catch {
    return false;
  } finally {
    if (locked) { try { db.exec('ROLLBACK'); } catch { /* nothing was written */ } }
    try { db.exec(`PRAGMA busy_timeout = ${Number.isFinite(wait) ? wait : 5000}`); } catch { /* the connection's default stays */ }
  }
}

/**
 * Copies the open database file. On macOS and Linux closing ANY descriptor of a file drops all of this process's POSIX
 * locks on it (sqlite.org/howtocorrupt.html 2.2) – a copy in this process would leave the runtime's connection without
 * its lock, and the next other connection to close would delete the WAL under it. So there `cp` copies, in its own
 * process; on Windows a lock belongs to its handle, and the copy here touches none of SQLite's.
 */
function copyLiveFile(file: string, part: string): void {
  if (process.platform === 'win32') copyFileSync(file, part);
  else execFileSync('cp', [file, part], { stdio: 'ignore', timeout: 10 * 60_000 });
}

/** Keeps the newest `keep` copies, always `current`, and always the newest clean copy (the real rollback point). */
function pruneBackups(dataDir: string, keep: number, current: string): void {
  const list = listUpgradeBackups(dataDir);
  const clean = list.find((info) => !info.partial)?.id;
  let kept = 0;
  for (const info of list) {
    if (info.id === current || info.id === clean || kept < keep - 1) { if (info.id !== current) kept++; continue; }
    deleteCopy(dataDir, info.id);
  }
}

/**
 * Deletes the copies older than the newest clean one, once the update that one was made for has run SETTLED_MS: the way
 * back leads through the newest clean copy alone. A copy from before data was set aside in quarantine stays: it may be the
 * last one that can be read of what is to be fetched from there. Answers how many went.
 */
export function dropOlderCopies(dataDir: string, now: number): number {
  const list = listUpgradeBackups(dataDir);
  const at = list.findIndex((info) => !info.partial);
  const clean = list[at];
  if (clean?.migratedAt === undefined || now - clean.migratedAt < SETTLED_MS) return 0;
  const setAside = listQuarantine(dataDir).map((report) => report.at);
  const older = list.slice(at + 1).filter((info) => info.schema <= clean.schema // a clock that ran ahead put a newer one behind
    && setAside.every((when) => when < info.createdAt));
  for (const info of older) deleteCopy(dataDir, info.id);
  return older.length;
}

/** The data first: a manifest alone names no copy, but a copy without one would lie there for good. */
function deleteCopy(dataDir: string, id: string): void {
  rmSync(path.join(backupDir(dataDir), `${id}.db`), { force: true });
  rmSync(path.join(backupDir(dataDir), `${id}.json`), { force: true });
}
