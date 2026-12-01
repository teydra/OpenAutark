// Removing Autark takes the connected calendars with it (Microsoft APIs Terms of Use §5c; 01.12.2026). The Windows
// uninstaller (assets/installer.nsh, a real uninstall only, never an update) runs this over every company's data on this
// PC – the first company's folder and each one in "<it> Companies" beside it – and every database there: workforce.db,
// the copies before an update (backups/pre-upgrade/*.db) and the workforce.db of backups, exports and restores
// (backups/, exports/, before-restore-*/, before-repair-*/). Out of each go the connected calendars: their sign-ins, app
// passwords and links in the vault, their rows, their sync state and their events (deleted pages are overwritten).
// Appointments made in Autark and everything else stay; no file or folder is removed.
// Owns: this cleanup. Never: touches another row, follows a link out of a data folder, or reads or logs a value.

import { existsSync, readdirSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LOCAL_SOURCE_ID } from '../../shared/model/calendar.ts';

const DB_FILE = 'workforce.db';
/** The folders of a data folder that hold copies of its database. */
const COPY_FOLDERS = /^(backups|exports|before-restore-.+|before-repair-.+)$/;

export interface CalendarRemoval {
  /** Databases that held a connected calendar or one of its events, and no longer do. */
  cleaned: number;
  sources: number;
  events: number;
  /** Databases and folders that could not be read or cleaned: calendar data may be left there. */
  failed: string[];
}

/** A folder's entries; none when there is no such folder, and one that cannot be read is noted in `failed`. */
function entries(dir: string, failed: string[]): Dirent[] {
  try { return readdirSync(dir, { withFileTypes: true }); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) failed.push(dir);
    return [];
  }
}

/** The databases below a folder of copies: every workforce.db, and each *.db of the copies before an update. */
function copies(dir: string, failed: string[]): string[] {
  const beforeUpdate = path.basename(dir) === 'pre-upgrade';
  return entries(dir, failed).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return copies(full, failed); // a link or junction is neither: nothing outside is read
    return entry.isFile() && (entry.name === DB_FILE || (beforeUpdate && entry.name.endsWith('.db'))) ? [full] : [];
  });
}

/** Every database of one data folder: the live one and the copies. */
function databases(data: string, failed: string[]): string[] {
  const live = path.join(data, DB_FILE);
  const folders = entries(data, failed).filter((entry) => entry.isDirectory() && COPY_FOLDERS.test(entry.name));
  return [...(existsSync(live) ? [live] : []), ...folders.flatMap((entry) => copies(path.join(data, entry.name), failed))];
}

/** Takes the connected calendars out of one database; nothing is written when it holds none. */
export function removeFromDatabase(file: string): { sources: number; events: number } {
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'calendar_sources'`).get()) return { sources: 0, events: 0 };
    const count = (sql: string, ...values: string[]) => Number((db.prepare(sql).get(...values) as { n: number }).n);
    const sources = count('SELECT COUNT(*) AS n FROM calendar_sources');
    const events = count('SELECT COUNT(*) AS n FROM calendar_events WHERE source_id <> ?', LOCAL_SOURCE_ID);
    if (!sources && !events) return { sources, events };
    db.exec('PRAGMA secure_delete = ON');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM calendar_events WHERE source_id <> ?').run(LOCAL_SOURCE_ID);
      db.exec('DELETE FROM secrets WHERE id IN (SELECT secret_id FROM calendar_sources WHERE secret_id IS NOT NULL)');
      db.exec(`DELETE FROM kv WHERE ns = 'calendar-sources'`);
      db.exec('DELETE FROM calendar_sources');
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* SQLite rolled back already */ }
      throw error;
    }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); // the old pages leave the write-ahead log too
    return { sources, events };
  } finally {
    db.close();
  }
}

/** The connected calendars leave every database of every company below the first company's data folder. */
export function removeCalendarData(firstDataDir: string): CalendarRemoval {
  const result: CalendarRemoval = { cleaned: 0, sources: 0, events: 0, failed: [] };
  const first = path.resolve(firstDataDir);
  const others = `${first} Companies`;
  const companies = [first, ...entries(others, result.failed).filter((entry) => entry.isDirectory()).map((entry) => path.join(others, entry.name))];
  for (const file of companies.flatMap((data) => databases(data, result.failed))) {
    try {
      const removed = removeFromDatabase(file);
      if (!removed.sources && !removed.events) continue;
      result.cleaned++;
      result.sources += removed.sources;
      result.events += removed.events;
    } catch { result.failed.push(file); } // the others still lose theirs
  }
  return result;
}
