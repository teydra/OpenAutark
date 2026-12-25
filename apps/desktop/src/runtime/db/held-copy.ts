// The pre-update copy of a large database, made while the app already runs (3.1.8, 25.12.2026). The window stayed empty
// for as long as the whole file was copied (10 s at 0.5 GB, 39 s at 1.4 GB), and the file grows with every run. Now the old
// file is its own safety copy until the real one is finished: with the WAL emptied, a second connection opens a read
// transaction whose end mark is 0, and while it is open no checkpoint of any connection or process may write to the
// database file (sqlite.org/wal.html, WAL_READ_LOCK(0) in wal.c) – the migration and everything after it stay in the WAL.
// Once the runtime is ready the file is copied in the background, and then the reader ends.
// Killed before that: the file is still the old state, as long as nothing that may write opened and closed it (the last
// close of a writing connection checkpoints, that of a read-only one does not). So the next start finishes the copy before
// it opens the database. `user_version` is the seal: raised by one right after the hold, that write stays in the WAL, and
// a database file that shows the raised number was written to since.
// Owns: the hold, copying a live database file, checking a copy. Never: manifests and pruning (upgrade-copies.ts), a write to
// the live file itself.

import { closeSync, copyFileSync, fsyncSync, openSync, rmSync, statSync, writeSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { execFile, execFileSync, type ChildProcess } from '../../host/child-process.ts';
import type { Db } from './database.ts';

const PIECE_BYTES = 4 * 1024 * 1024;
/** Flushed this often, so that the disk never gets the whole file at once at the end. */
const FLUSH_BYTES = 64 * 1024 * 1024;
const PAUSE_MS = 5;
/** How often the room on the disk is looked at while `cp` copies. */
const WATCH_MS = 250;

export function fileSize(file: string): number {
  try { return statSync(file).size; } catch { return 0; }
}

/** When a `cp` is taken for hung: after 10 minutes and what 5 MB/s need on top (a large file on a slow disk takes hours). */
const cpLimitMs = (file: string): number => Math.round(10 * 60_000 + fileSize(file) / 5000);

/**
 * Runs `act` while the database file alone is the data as it is now: the WAL emptied into it and this connection holding
 * the write lock (in WAL mode only the WAL and the checkpoint change the data, and the lock keeps both still). undefined
 * when the WAL cannot be emptied (another connection still reads an old state) or `act` fails.
 */
export function withWholeFile<T>(db: Db, file: string, act: () => T): T | undefined {
  let locked = false;
  let wait = 5000;
  try {
    wait = Number(db.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout ?? 5000);
    db.exec('PRAGMA busy_timeout = 0'); // someone else busy with the file: the other way at once, no waiting on them first
    const done = db.get<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
    if (!done || Number(done.busy) !== 0) return undefined;
    db.exec('BEGIN IMMEDIATE');
    locked = true;
    if (fileSize(`${file}-wal`) !== 0) return undefined; // a write came between the checkpoint and the lock
    return act();
  } catch {
    return undefined;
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
  else execFileSync('cp', [file, part], { stdio: 'ignore', timeout: cpLimitMs(file) });
}

/**
 * The copy as a plain rollback-journal file, as VACUUM INTO writes it (header bytes 18/19, what journal_mode=DELETE
 * writes): a WAL-mode header would leave -wal/-shm beside it at every open, and no open from a read-only folder.
 */
const PLAIN = Buffer.from([1, 1]);
const PLAIN_AT = 18;

/** Copies the live file to `part` and flushes it (blocks until done). Throws when it fails. */
export function copyNow(file: string, part: string): void {
  copyLiveFile(file, part);
  const handle = openSync(part, 'r+');
  try {
    writeSync(handle, PLAIN, 0, PLAIN.length, PLAIN_AT);
    fsyncSync(handle);
  } finally { closeSync(handle); }
}

/** The state a held file has: what a copy of it must show. */
export interface OldState { schema: number; mark: number; size: number }

/** SQLITE_CORRUPT and SQLITE_NOTADB: the content itself, not a passing fault of the disk or a lock. */
const DAMAGED = new Set([11, 26]);

/**
 * True when the copy `part` is the held state: nothing was written into the database file since. A damaged one is not it
 * (false: the start goes on to the rescue in quarantine.ts); a passing fault throws, so that nobody gives the old state up for it.
 */
export function isOldState(part: string, old: OldState): boolean {
  if (fileSize(part) !== old.size) return false;
  try {
    using raw = new DatabaseSync(part, { readOnly: true });
    const mark = raw.prepare('PRAGMA user_version').get() as { user_version: number };
    const schema = raw.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string } | undefined;
    return Number(mark.user_version) === old.mark && Number(schema?.value) === old.schema;
  } catch (error) {
    if (DAMAGED.has(Number((error as { errcode?: number }).errcode) & 0xff)) return false;
    throw error;
  }
}

/** The old state of the database file, held still by a read transaction until release(). */
export class HeldFile {
  readonly file: string;
  readonly old: OldState;
  private readonly reader: DatabaseSync;
  private stopped = false;
  private child?: ChildProcess;

  private constructor(file: string, old: OldState, reader: DatabaseSync) {
    this.file = file;
    this.old = old;
    this.reader = reader;
  }

  /** Holds the file as it is now and sets the seal; undefined when it cannot be held (then nothing is held or changed). */
  static hold(db: Db, file: string, schema: number): HeldFile | undefined {
    const held = withWholeFile(db, file, () => {
      const reader = new DatabaseSync(file, { readOnly: true });
      try {
        reader.exec('BEGIN');
        const stored = reader.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string } | undefined; // the read that takes the lock
        if (Number(stored?.value) !== schema) throw new Error('another schema than the one read before');
        const mark = Number((reader.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
        return new HeldFile(file, { schema, mark, size: fileSize(file) }, reader);
      } catch (error) {
        reader.close();
        throw error;
      }
    });
    if (!held) return undefined;
    try {
      db.exec(`PRAGMA user_version = ${(held.old.mark + 1) % 0x7fffffff}`);
      if (fileSize(`${file}-wal`) === 0) throw new Error('the seal is not in the WAL');
      return held;
    } catch {
      held.release();
      return undefined;
    }
  }

  /**
   * Copies the held file to `part` beside the running app; false when stop() ended it. Throws when it fails, and as soon
   * as `room` does: asked again and again on the way, because others write to the same disk.
   */
  async copyBeside(part: string, room: () => void): Promise<boolean> {
    if (process.platform === 'win32') await this.inPieces(part, room);
    else await this.withCp(part, room); // never a descriptor of the live file in this process (copyLiveFile)
    if (this.stopped) return false;
    const handle = await open(part, 'r+');
    try {
      await handle.write(PLAIN, 0, PLAIN.length, PLAIN_AT);
      await handle.sync();
    } finally { await handle.close(); }
    return !this.stopped;
  }

  /** Ends a copy that runs beside the app; the hold stays. */
  stop(): void {
    this.stopped = true;
    this.child?.kill();
  }

  /** Ends the hold: from now on checkpoints write into the database file again. */
  release(): void {
    try { this.reader.close(); } catch { /* closed before */ }
  }

  private async inPieces(part: string, room: () => void): Promise<void> {
    const source = await open(this.file, 'r');
    try {
      if (this.stopped) return; // no new file once the closing copy cleared up
      const target = await open(part, 'w', 0o600);
      try {
        const buffer = Buffer.allocUnsafe(PIECE_BYTES);
        for (let at = 0; !this.stopped;) {
          const { bytesRead } = await source.read(buffer, 0, buffer.length, at);
          if (bytesRead === 0) break;
          room();
          for (let written = 0; written < bytesRead;) written += (await target.write(buffer, written, bytesRead - written, at + written)).bytesWritten;
          const flushed = Math.floor(at / FLUSH_BYTES);
          at += bytesRead;
          if (Math.floor(at / FLUSH_BYTES) > flushed) await target.sync();
          await pause(PAUSE_MS);
        }
      } finally { await target.close(); }
    } finally { await source.close(); }
  }

  private async withCp(part: string, room: () => void): Promise<void> {
    let full: Error | undefined;
    let watch: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const child = execFile('cp', [this.file, part], { timeout: cpLimitMs(this.file) }, (error) => {
          const failed = full ?? error;
          if (failed && !this.stopped) reject(failed); else resolve();
        });
        this.child = child;
        const look = (): void => { try { room(); } catch (error) { full = error as Error; child.kill(); } };
        look();
        watch = setInterval(look, WATCH_MS);
      });
    } finally { clearInterval(watch); }
  }
}

/** Removes a half-written copy; a file still in use goes at the next update (upgrade.ts clears every .part). */
export function dropPart(part: string): void {
  try { rmSync(part, { force: true }); } catch { /* the next update clears it */ }
}
