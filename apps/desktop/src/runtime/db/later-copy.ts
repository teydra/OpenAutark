// The pre-update copy of a held file (held-copy.ts; 3.1.8, 25.12.2026): what is still to be copied stands in
// <data>/backups/pre-upgrade/<id>.pending, from before the migration until the copy is finished. It is finished beside the running
// app; at a quit or a failed migration before the connection closes; after a kill at the next start, before anything opens
// the database.
// Owns: the pending notes, when a held file is copied, tried again and released. Never: lists or counts a pending copy as
// one that is there (the note is no manifest), keeps a copy that is not the old state, releases the hold without a copy
// while the app runs, fills the disk with a copy that does not fit.

import { readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '../../host/inside-process.ts';
import type { UpgradeBackupInfo } from '../../shared/model/repair.ts';
import type { Db } from './database.ts';
import { copyNow, dropPart, fileSize, HeldFile, isOldState, type OldState } from './held-copy.ts';
import { backupDir, KEEP_BACKUPS, listUpgradeBackups, message, needRoom, pruneBackups, roomForMb, writeFlushed, writeManifest, type CopyOptions } from './upgrade-copies.ts';

/** A copy beside the running app that failed is tried again after this long, or up to half as long again; the hold stays until one is finished. */
const AGAIN_MS = [60_000, 10 * 60_000];
const PENDING = '.pending';

export interface LaterOptions extends CopyOptions {
  /** Tests: the hold, e.g. one that is refused. */
  holdFn?: typeof HeldFile.hold;
}

/** What <id>.pending holds: the copy to be made and what the held file must still look like. */
interface Pending { info: UpgradeBackupInfo; old: OldState }

/** A copy that failed beside the running app more than once. */
export interface FailingCopy {
  id: string;
  /** Where it belongs, and the free room it needs there. */
  folder: string;
  needMb: number;
  error: string;
}

/** The notes of copies still to be finished. */
export function pendingFiles(dataDir: string): string[] {
  try { return readdirSync(backupDir(dataDir)).filter((name) => name.endsWith(PENDING)); } catch { return []; }
}

/** Flushed before it counts: after a power cut it must be there whenever a write of the migration is. */
function writePending(dataDir: string, pending: Pending): void {
  writeFlushed(path.join(backupDir(dataDir), `${pending.info.id}${PENDING}`), JSON.stringify(pending));
}

function readPending(file: string): Pending | undefined {
  try {
    const { info, old } = JSON.parse(readFileSync(file, 'utf8')) as Partial<Pending>;
    if (!info || !old || `${info.id}${PENDING}` !== path.basename(file)) return undefined;
    return [info.schema, info.createdAt, old.schema, old.mark, old.size].every(Number.isFinite) && typeof info.appVersion === 'string' ? { info, old } : undefined;
  } catch { return undefined; }
}

/** The copies still to be finished: no way back yet (listUpgradeBackups names those). */
export function pendingCopies(dataDir: string): UpgradeBackupInfo[] {
  return pendingFiles(dataDir).flatMap((name) => readPending(path.join(backupDir(dataDir), name))?.info ?? []);
}

/** The finished, checked copy `part` becomes the listed one; only then its pending note goes. */
function keepCopy(options: LaterOptions, pending: Pending, part: string): void {
  const { id } = pending.info;
  const target = path.join(backupDir(options.dataDir), `${id}.db`);
  renameSync(part, target);
  writeManifest(options.dataDir, { ...pending.info, bytes: fileSize(target) });
  rmSync(path.join(backupDir(options.dataDir), `${id}${PENDING}`), { force: true });
  pruneBackups(options.dataDir, options.keep ?? KEEP_BACKUPS, id);
}

/** Why the last start's copy could not be finished; `schema` = the old state's. */
export class UnfinishedCopy extends Error {
  readonly schema: number;
  constructor(schema: number, cause: unknown) { super(message(cause), { cause }); this.schema = schema; }
}

/**
 * The last start ended before its copy was finished: the database file is still the old state (held-copy.ts), so it is
 * copied now, before anything opens it. When it is not any more – something else opened the data in between – there is
 * nothing left to copy: said in the log, and the start goes on as without a copy of that update. Throws UnfinishedCopy when
 * the copying itself fails: the start must not open the only old state there is.
 */
export function finishPending(options: LaterOptions): void {
  const dir = backupDir(options.dataDir);
  for (const name of pendingFiles(options.dataDir)) {
    const file = path.join(dir, name);
    const pending = readPending(file);
    if (!pending || listUpgradeBackups(options.dataDir).some((info) => info.id === pending.info.id)) {
      if (!pending) options.log?.warn('pre-update copy: the note of an unfinished one cannot be read', { name });
      rmSync(file, { force: true });
      continue;
    }
    const started = Date.now();
    const part = path.join(dir, `${pending.info.id}.db.part`);
    let whole = false;
    try {
      for (const left of readdirSync(dir)) if (left.endsWith('.part')) rmSync(path.join(dir, left), { force: true });
      if (fileSize(options.file) === pending.old.size) {
        needRoom(options, dir, pending.old.size); // the file alone is copied; its WAL nobody could make smaller now
        copyNow(options.file, part);
        whole = isOldState(part, pending.old);
        if (whole) keepCopy(options, pending, part);
      }
    } catch (error) {
      dropPart(part);
      throw new UnfinishedCopy(pending.old.schema, error);
    }
    if (whole) { options.log?.info('pre-update copy finished', { id: pending.info.id, how: 'next start', ms: Date.now() - started }); continue; }
    dropPart(part);
    rmSync(file, { force: true });
    options.log?.warn('pre-update copy lost: the data was written to by something else before it was finished', { id: pending.info.id });
  }
}

/** The copy of a held file: made beside the running app, or at the latest before its connection closes. */
class LaterCopy {
  /** Hears of every failed try beside the app but the first. */
  onFailing?: (copy: FailingCopy) => void;
  /** Hears that the copy was finished beside the app; one finished at a quit or a start is seen by the next start's data tasks. */
  onKept?: () => void;
  private readonly db: Db;
  private readonly options: LaterOptions;
  private readonly held: HeldFile;
  private pending: Pending;
  private done = false;
  private closing = false;
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(db: Db, options: LaterOptions, held: HeldFile, info: UpgradeBackupInfo) {
    this.db = db;
    this.options = options;
    this.held = held;
    this.pending = { info, old: held.old };
    writePending(options.dataDir, this.pending);
  }

  migrated(at: number): void {
    this.pending = { ...this.pending, info: { ...this.pending.info, migratedAt: at } };
    writePending(this.options.dataDir, this.pending);
  }

  get waiting(): boolean { return !this.done; }

  /** Copies in the background; a failure is tried again, the old file stays held until then. */
  start(attempt = 0): Promise<void> {
    if (this.done || this.closing) return Promise.resolve();
    return this.running ??= this.beside().catch((error: unknown) => {
      if (this.closing) return;
      // Spread out: the companies of one PC share its disk, and all at once again they would fail together again.
      const again = Math.round(AGAIN_MS[Math.min(attempt, AGAIN_MS.length - 1)] * (1 + Math.random() / 2));
      const failing: FailingCopy = { id: this.pending.info.id, folder: backupDir(this.options.dataDir), needMb: roomForMb(this.held.old.size), error: message(error) };
      this.options.log?.warn('pre-update copy not finished; the old data stays held and it is tried again', { id: failing.id, error: failing.error, againMs: again });
      this.flushEachCommit(true);
      if (attempt > 0) this.tell(() => this.onFailing?.(failing));
      this.timer = setTimeout(() => { void this.start(attempt + 1); }, again);
      this.timer.unref();
    }).finally(() => { this.running = undefined; });
  }

  private async beside(): Promise<void> {
    const started = Date.now();
    const part = this.part('later');
    const room = (bytes: number): void => { needRoom(this.options, path.dirname(part), bytes); };
    try {
      room(this.held.old.size);
      if (!await this.held.copyBeside(part, () => { room(this.held.old.size - fileSize(part)); }) || this.closing) return;
      this.keep(part);
    } finally { dropPart(part); } // kept, it has its own name by now
    this.log('beside the app', started);
    this.tell(() => this.onKept?.());
  }

  private tell(told: () => void): void {
    try { told(); } catch (problem) { this.options.log?.warn('pre-update copy: nobody could be told', { error: message(problem) }); }
  }

  /** Before the connection closes (quit, a failed migration): finished now. Not possible: the next start does it. */
  beforeClose(): void {
    this.closing = true;
    clearTimeout(this.timer);
    this.held.stop();
    if (this.done) return;
    dropPart(this.part('later')); // now: the process may end before beside() does it, and the copy here needs its room
    const started = Date.now();
    const part = this.part('closing'); // its own name: the last piece of the other one may still be on its way
    try {
      needRoom(this.options, path.dirname(part), this.held.old.size);
      copyNow(this.held.file, part);
      this.keep(part);
      this.log('before closing', started);
    } catch (error) {
      dropPart(part);
      this.options.log?.warn('pre-update copy not finished before closing; the next start does it', { id: this.pending.info.id, error: message(error) });
    }
  }

  /** After the connection closed: a reader still open ends last, and a read-only last close leaves the file as it is. */
  afterClose(): void { this.held.release(); }

  private part(name: string): string { return path.join(backupDir(this.options.dataDir), `${this.pending.info.id}.${name}.part`); }

  private keep(part: string): void {
    if (!isOldState(part, this.held.old)) throw new Error('the copy is not the old state');
    keepCopy(this.options, this.pending, part);
    this.done = true;
    this.held.release();
    this.flushEachCommit(false);
  }

  /**
   * SQLite flushes the WAL only at a checkpoint, and while the file is held there is none: a power cut could take back
   * everything since the hold. For the minute a copy takes that is let be (database.ts: NORMAL, without a flush per
   * commit); held on after a failure, every commit is flushed.
   */
  private flushEachCommit(on: boolean): void {
    try { this.db.exec(`PRAGMA synchronous = ${on ? 'FULL' : 'NORMAL'}`); } catch (error) { this.options.log?.debug('pre-update copy: how soon a commit is on the disk stays as it was', { on, error: message(error) }); }
  }

  private log(how: string, started: number): void {
    this.options.log?.info('pre-update copy finished', {
      id: this.pending.info.id, how, ms: Date.now() - started, mb: Math.round(this.held.old.size / 1048576), walMb: Math.round(fileSize(`${this.held.file}-wal`) / 1048576),
    });
  }
}

const laterCopies = new WeakMap<Db, LaterCopy>();

/** The migration finished: noted for the copy still to be made. False when none is. */
export function laterMigrated(db: Db, at: number): boolean {
  const later = laterCopies.get(db);
  later?.migrated(at);
  return later !== undefined;
}

/**
 * Holds the old file and notes the copy still to be made; undefined when that cannot be had (the copy is made now). Where
 * an app may start no program (inside-process.ts) `cp` is missing, so the copy is made at once there, as before.
 */
export function copyLater(db: Db, options: LaterOptions, info: UpgradeBackupInfo): UpgradeBackupInfo | undefined {
  if (isInside()) return undefined;
  const held = (options.holdFn ?? HeldFile.hold)(db, options.file, info.schema);
  if (!held) return undefined;
  try {
    const later = new LaterCopy(db, options, held, info);
    laterCopies.set(db, later);
    db.guardClose({ before: () => later.beforeClose(), after: () => later.afterClose() });
    return info;
  } catch (error) {
    held.release();
    rmSync(path.join(backupDir(options.dataDir), `${info.id}${PENDING}`), { force: true });
    options.log?.warn('pre-update copy: the old file could not be held, so it is copied now', { error: message(error) });
    return undefined;
  }
}

/**
 * After 'runtime ready': makes the copy this start still owes, beside the running app. Nothing to do: resolves at once.
 * `onFailing` hears of every try that fails but the first, `onKept` that the copy is there.
 */
export function finishPreUpdateCopy(db: Db, onFailing?: (copy: FailingCopy) => void, onKept?: () => void): Promise<void> {
  const later = laterCopies.get(db);
  if (!later) return Promise.resolve();
  later.onFailing = onFailing;
  later.onKept = onKept;
  return later.start();
}

/** True while the old file is held for its copy: until then no checkpoint can empty the WAL. */
export function preUpdateCopyWaiting(db: Db): boolean {
  return laterCopies.get(db)?.waiting ?? false;
}
