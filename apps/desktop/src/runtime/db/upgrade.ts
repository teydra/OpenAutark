// Opening the database for this app version (upgrade safety, 23.10.2026). Reads the stored schema
// before anything migrates and refuses data written by a newer app; before the first migration of
// an older schema it takes ONE consistent copy of the data as it was – one per app version: a retry
// of the same version after a failed migration takes none (the database file copied with the WAL emptied and the write
// lock held, else `VACUUM INTO`; 20.12.2026: VACUUM INTO alone kept starts empty for minutes; 25.12.2026, 3.1.8: a file
// larger than WHOLE_BYTES is held still instead and copied once the runtime is ready – held-copy.ts, later-copy.ts):
// <data>/backups/pre-upgrade/<version>-s<schema>.db plus a .json manifest, written to .part and renamed, only with enough
// free disk space. Then it migrates; a finished migration stamps the copy's `migratedAt`. A copy made from data an
// incomplete update left behind is `partial`. Data this version cannot open or update – a failed migration, a damaged
// file, a schema older than MIN_UPGRADE_SCHEMA or newer than it knows – is carried table by table into a fresh
// database while the old files stay whole in quarantine (quarantine.ts, D2 20.12.2026: no repair screen, no Try again);
// a first start in "Autark" while the folder of the old name still holds data starts fresh beside it and notes that folder.
// Only what keeps the data from being kept aside (no disk space, the copy failing) still throws an UpgradeError.
// Owns: when a copy is made and how, the failure stages; the copies on disk are upgrade-copies.ts.
// Never: migrates without the copy or the hold, overwrites an existing copy, deletes live data, or puts SQL text or paths
// of the person's files into an error message beyond the data folder's own names.

import { privateFile, companyOwnership } from '../../host/company-ownership.ts';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { UpgradeBackupInfo } from '../../shared/model/repair.ts';
import { Db } from './database.ts';
import { copyNow, fileSize, withWholeFile } from './held-copy.ts';
import { copyLater, finishPending, laterMigrated, pendingFiles, UnfinishedCopy, type LaterOptions } from './later-copy.ts';
import { MIN_UPGRADE_SCHEMA, migrate, OLD_FOLDER, olderData, SCHEMA_VERSION } from './migrate.ts';
import { listQuarantine, noteLegacyFolder, salvage, type QuarantineReason } from './quarantine.ts';
import { backupDir, KEEP_BACKUPS, listUpgradeBackups, message, needRoom, pruneBackups, writeManifest } from './upgrade-copies.ts';

export { finishPreUpdateCopy, pendingCopies, preUpdateCopyWaiting, type FailingCopy } from './later-copy.ts';
export { backupDir, listUpgradeBackups, upgradeBackupFile } from './upgrade-copies.ts';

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

/** Up to this size the copy is made before the migration (a second or two); a larger file is held and copied later. */
const WHOLE_BYTES = 128 * 1024 * 1024;
const UNREADABLE = /malformed|not a database|file is encrypted|SQLITE_(?:CORRUPT|NOTADB)/i;
const PASSING = /database or disk is full|disk I\/O error|database is locked|SQLITE_(?:FULL|IOERR|BUSY|LOCKED)/i;

interface OpenOptions extends LaterOptions {
  /** Tests: from which size the old file is held and copied later. */
  wholeBytes?: number;
  /** Tests: a migration step in place of migrate() (e.g. one that fails). */
  migrateFn?: (db: Db) => void;
}

/** The schema stored in the database (0 = new or empty file). */
export function storedSchema(db: Db): number {
  const table = db.get<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'`);
  if (!table) return 0;
  const row = db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`);
  const value = row ? Number(row.value) : 0;
  return Number.isFinite(value) ? value : 0;
}

function closeQuietly(db: Db | undefined): void {
  try { db?.close(); } catch { /* already closed */ }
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
  try {
    finishPending(options); // before anything here opens the database: the last close of a writing connection changes the file
  } catch (error) {
    throw new UpgradeError('backup_failed', `The safety copy of the last update could not be finished: ${message(error)}`, { dataSchema: error instanceof UnfinishedCopy ? error.schema : undefined, cause: error });
  }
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
  if (from > 0 && from < SCHEMA_VERSION) markMigrated(db, options);
  return db;
}

/** True when `file` holds older data this version will copy and migrate, or a copy is still to be finished (read-only peek; false when unreadable, new or refused). */
export function upgradePending(file: string): boolean {
  if (!existsSync(file)) return false;
  if (pendingFiles(path.dirname(file)).length) return true; // the last start's copy is finished first (finishPending)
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

/** The migration of this version finished: its copy is a state the migration started from cleanly. */
function markMigrated(db: Db, options: OpenOptions): void {
  try {
    if (laterMigrated(db, (options.now ?? Date.now)())) return;
    const own = listUpgradeBackups(options.dataDir).find((info) => info.appVersion === options.version);
    if (own && own.migratedAt === undefined) writeManifest(options.dataDir, { ...own, migratedAt: (options.now ?? Date.now)() });
  } catch (error) {
    options.log?.warn('pre-update copy not marked as migrated', { error: message(error) }); // only pruning uses the mark
  }
}

/** How the copy is made: the database file as it is, VACUUM INTO, none (this version's copy was there already), or held and copied later. */
type CopyHow = 'file' | 'vacuum' | 'kept' | 'later';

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
  needRoom(options, dir);
  const part = `${target}.part`;
  rmSync(target, { force: true });
  // The newest earlier copy whose migration never finished: the data now is what that update left behind.
  const partial = before.length > 0 && before[0].migratedAt === undefined;
  const made: UpgradeBackupInfo = {
    id, appVersion: options.version, schema: options.from, bytes: 0, createdAt: (options.now ?? Date.now)(),
    ...(partial ? { partial: true as const } : {}),
  };
  if (fileSize(options.file) > (options.wholeBytes ?? WHOLE_BYTES)) {
    const later = copyLater(db, options, made);
    if (later) return { info: later, how: 'later' };
  }
  const how = copyDatabase(db, options.file, part);
  renameSync(part, target);
  const info: UpgradeBackupInfo = { ...made, bytes: fileSize(target) };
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
  return withWholeFile(db, file, () => { copyNow(file, part); return true; }) ?? false;
}
