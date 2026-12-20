// Per-table quarantine (D2 / 2#6, 20.12.2026 – replaces the repair screen and its Try-again loop). When this version
// cannot open or update the data (a migration fails, the file is damaged, its schema is older than this version updates
// or newer than it knows), the start does not stop: a fresh database at this version's schema takes every table whose
// rows still fit (column by column, each table in its own savepoint), and the old files are kept whole in
// <data>/quarantine/<stamp>/ with a report.json naming what came over and what did not. The salvaged schema and rows are
// then written into workforce.db itself, through SQLite in one transaction – the file is never renamed or replaced
// (company-ownership.ts keeps that closed). The next start opens it at this version, so the same problem never comes
// back; the Manager gets one task per report to bring back the rest carefully (quarantine-task.ts).
// Owns: the salvage copy, refilling workforce.db, the quarantine folder and its report.
// Never: deletes or changes a quarantined file, touches workforce.db without the complete copy first, renames a file
// over workforce.db, or puts row content into the report or the log.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, statfsSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SIDECARS } from '../../host/company-ownership.ts';
import type { Logger } from '../contracts.ts';
import { Db } from './database.ts';
import { migrate, SCHEMA_VERSION } from './migrate.ts';

export type QuarantineReason = 'migration_failed' | 'data_unreadable' | 'schema_older' | 'schema_newer' | 'legacy_folder';

export interface QuarantinedTable { table: string; rows: number; why: string }
export interface QuarantineReport {
  id: string;
  reason: QuarantineReason;
  /** The first line of what failed (no row content). */
  detail: string;
  fromSchema: number;
  toSchema: number;
  at: number;
  /** The folder with the untouched old files. */
  folder: string;
  carried: { table: string; rows: number; droppedColumns?: string[]; leftOut?: number }[];
  quarantined: QuarantinedTable[];
  /** legacy_folder: the folder of the old name that still holds the data (left untouched, nothing copied). */
  source?: string;
  /** Set once the Manager has its task. */
  taskId?: string;
}

/** A first start in "Autark" while the folder of the old name still holds the data: a fresh start, and a report for the Manager. */
export function noteLegacyFolder(dataDir: string, source: string, now: () => number = Date.now): QuarantineReport {
  const at = now();
  const { id, folder } = newFolder(dataDir, at);
  const report: QuarantineReport = {
    id, reason: 'legacy_folder', detail: 'The data is still in the folder of the old name.', fromSchema: 0, toSchema: SCHEMA_VERSION, at, folder,
    carried: [], quarantined: [{ table: '*', rows: -1, why: 'not moved' }], source,
  };
  writeReport(report);
  return report;
}

export const QUARANTINE_DIR = 'quarantine';
export const REPORT_FILE = 'report.json';
const SALVAGE = 'workforce.salvage.db';
const SPARE_BYTES = 64 * 1024 * 1024;

export function quarantineDir(dataDir: string): string {
  return path.join(dataDir, QUARANTINE_DIR);
}

function size(file: string): number {
  try { return statSync(file).size; } catch { return 0; }
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function stamp(at: number): string {
  return new Date(at).toISOString().replace(/[:.]/g, '-');
}

/** A new folder for this report: never one an earlier report holds (two salvages in one millisecond). */
function newFolder(dataDir: string, at: number): { id: string; folder: string } {
  mkdirSync(quarantineDir(dataDir), { recursive: true, mode: 0o700 });
  for (let n = 0; ; n++) {
    const id = n === 0 ? stamp(at) : `${stamp(at)}-${n}`;
    const folder = path.join(quarantineDir(dataDir), id);
    try { mkdirSync(folder, { mode: 0o700 }); return { id, folder }; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
}

interface TableInfo { name: string; virtual: boolean }

/** The tables that hold data: no sqlite_* tables and no fts5 shadow tables (their virtual table is copied instead). */
function tables(db: DatabaseSync, schema: string): TableInfo[] {
  const rows = db.prepare(`SELECT name, sql FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string; sql: string | null }[];
  const virtual = rows.filter((row) => /^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(row.sql ?? '')).map((row) => row.name);
  return rows
    .filter((row) => !virtual.some((v) => row.name !== v && row.name.startsWith(`${v}_`)))
    .map((row) => ({ name: row.name, virtual: virtual.includes(row.name) }));
}

function columns(db: DatabaseSync, schema: string, table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info(${quote(table)})`).all() as { name: string }[]).map((c) => c.name);
}

function count(db: DatabaseSync, schema: string, table: string): number {
  try { return Number((db.prepare(`SELECT count(*) AS n FROM ${schema}.${quote(table)}`).get() as { n: number }).n); } catch { return -1; }
}

interface SalvageOptions {
  file: string;
  dataDir: string;
  reason: QuarantineReason;
  detail: string;
  fromSchema: number;
  now?: () => number;
  log?: Logger;
  freeBytes?: (dir: string) => number | undefined;
}

function defaultFree(dir: string): number | undefined {
  try { const stats = statfsSync(dir); return Number(stats.bavail) * Number(stats.bsize); } catch { return undefined; }
}

/**
 * Keeps the old files in quarantine, builds a fresh database with every table that still fits and writes it into
 * workforce.db in place. Every handle of this process on `file` must be closed. Throws (workforce.db untouched) when
 * the copy cannot be made.
 */
export function salvage(options: SalvageOptions): QuarantineReport {
  const at = (options.now ?? Date.now)();
  const sources = [options.file, ...SIDECARS.map((suffix) => options.file + suffix)].filter((name) => existsSync(name));
  const needed = sources.reduce((sum, name) => sum + size(name), 0) * 2.1 + SPARE_BYTES;
  const free = (options.freeBytes ?? defaultFree)(options.dataDir);
  if (free !== undefined && free < needed) {
    throw new Error(`not enough free disk space to keep the old data (about ${Math.ceil(needed / 1048576)} MB needed, ${Math.floor(free / 1048576)} MB free)`);
  }
  const { id, folder } = newFolder(options.dataDir, at);
  const part = path.join(options.dataDir, `${SALVAGE}.part`);
  let built: Built;
  try {
    // 1. The complete old files first – this copy is never opened or changed again. Not the -shm: it only indexes the
    // -wal, SQLite rebuilds it, and Windows refuses to read it while another process has it mapped.
    for (const name of sources.filter((source) => !source.endsWith('-shm'))) copyFileSync(name, path.join(folder, path.basename(name)));
    // 2. A fresh database at this version's schema, filled table by table from the old one.
    built = buildFresh(options.file, part);
    // 3. Into workforce.db in place – never a rename over it (company-ownership.ts keeps file replacement closed in
    // shipped builds: an older client that ignores the lease would keep writing to a replaced file).
    fillInPlace(options.file, part, options.log);
  } catch (error) {
    // workforce.db is as it was, so this copy goes and the next start makes its own – unless the damaged file was
    // already emptied: then this copy is all there is and stays.
    if (!(error as { emptied?: boolean }).emptied) {
      rmSync(folder, { recursive: true, force: true });
      try { rmdirSync(quarantineDir(options.dataDir)); } catch { /* holds earlier reports */ }
    }
    throw error;
  } finally {
    for (const suffix of ['', ...SIDECARS]) rmSync(part + suffix, { force: true });
  }
  const { carried, quarantined } = built;
  const report: QuarantineReport = {
    id, reason: options.reason, detail: options.detail, fromSchema: options.fromSchema, toSchema: SCHEMA_VERSION, at, folder, carried, quarantined,
  };
  writeReport(report);
  options.log?.warn('data kept in quarantine; the start goes on with what could be carried', {
    id, reason: options.reason, schema: options.fromSchema, carried: carried.length, quarantined: quarantined.map((q) => q.table),
  });
  return report;
}

interface Built { carried: QuarantineReport['carried']; quarantined: QuarantinedTable[] }

function buildFresh(file: string, part: string): Built {
  for (const suffix of ['', ...SIDECARS]) rmSync(part + suffix, { force: true });
  const fresh = new Db(part);
  const carried: QuarantineReport['carried'] = [];
  const quarantined: QuarantinedTable[] = [];
  try {
    migrate(fresh);
    const raw = fresh.raw;
    raw.exec('PRAGMA foreign_keys = OFF');
    let attached = false;
    let joined = false;
    try {
      if (existsSync(file)) { raw.prepare('ATTACH DATABASE ? AS old').run(file); joined = true; }
      raw.prepare('SELECT count(*) FROM old.sqlite_master').get();
      attached = true;
    } catch (error) {
      if (joined) try { raw.exec('DETACH DATABASE old'); } catch { /* not attached */ }
      quarantined.push({ table: '*', rows: -1, why: `the old file cannot be read: ${firstLine(error)}` });
    }
    if (attached) {
      const target = new Map(tables(raw, 'main').map((t) => [t.name, t]));
      let old: TableInfo[] = [];
      try { old = tables(raw, 'old'); } catch (error) { quarantined.push({ table: '*', rows: -1, why: `the old table list cannot be read: ${firstLine(error)}` }); }
      for (const table of old) {
        const rows = count(raw, 'old', table.name);
        const into = target.get(table.name);
        if (!into) { quarantined.push({ table: table.name, rows, why: 'this version has no such table' }); continue; }
        try {
          const have = columns(raw, 'main', table.name);
          const from = columns(raw, 'old', table.name);
          const shared = from.filter((c) => have.includes(c));
          const dropped = from.filter((c) => !have.includes(c));
          if (shared.length === 0) throw new Error('no column in common');
          const list = shared.map(quote).join(', ');
          const where = table.name === 'meta' ? ` WHERE key <> 'schema'` : '';
          raw.exec('SAVEPOINT carry');
          try {
            raw.exec(`INSERT OR REPLACE INTO main.${quote(table.name)} (${list}) SELECT ${list} FROM old.${quote(table.name)}${where}`);
            raw.exec('RELEASE carry');
          } catch (error) {
            raw.exec('ROLLBACK TO carry; RELEASE carry');
            throw error;
          }
          carried.push({ table: table.name, rows, ...(dropped.length ? { droppedColumns: dropped } : {}) });
        } catch (error) {
          quarantined.push({ table: table.name, rows, why: firstLine(error) });
        }
      }
      raw.exec('DETACH DATABASE old');
    }
    // Rows whose parent did not come over would break later updates (foreign keys); they stay only in the copy.
    const orphans = raw.prepare('PRAGMA foreign_key_check').all() as { table: string; rowid: number | null }[];
    for (const orphan of orphans) {
      if (orphan.rowid === null) continue;
      raw.prepare(`DELETE FROM main.${quote(orphan.table)} WHERE rowid = ?`).run(orphan.rowid);
      const entry = carried.find((c) => c.table === orphan.table);
      if (entry) entry.leftOut = (entry.leftOut ?? 0) + 1;
    }
    raw.exec('PRAGMA foreign_keys = ON');
    raw.exec('PRAGMA journal_mode = DELETE'); // one file to read from and remove
  } finally {
    fresh.close();
  }
  return { carried, quarantined };
}

interface MasterRow { type: string; name: string; sql: string | null }

/** The salvaged schema and rows go into `file` through SQLite (same file, its own locks, one transaction). */
function fillInPlace(file: string, part: string, log?: Logger): void {
  try {
    refill(file, part);
  } catch (error) {
    // Busy, locked or an I/O error: someone still reads it, or the disk – nothing is emptied, the start stops and tries again.
    if (!/not a database|malformed|corrupt/i.test(firstLine(error))) throw error;
    // The old file cannot even take a transaction (damaged pages): its bytes are kept whole in quarantine, so it is
    // emptied where it is – same file, no rename – and filled once more.
    log?.warn('quarantine: the old file is emptied in place and filled again', { error: firstLine(error) });
    try {
      for (const suffix of SIDECARS) rmSync(file + suffix, { force: true });
      truncateSync(file, 0);
      refill(file, part);
    } catch (again) {
      throw Object.assign(again instanceof Error ? again : new Error(String(again)), { emptied: true });
    }
  }
}

function refill(file: string, part: string): void {
  const live = new DatabaseSync(file);
  try {
    live.exec('PRAGMA busy_timeout = 2000');
    live.exec('PRAGMA foreign_keys = OFF');
    live.prepare('ATTACH DATABASE ? AS fresh').run(part);
    try {
      live.exec('BEGIN IMMEDIATE');
      try {
        const old = live.prepare(`SELECT type, name, sql FROM main.sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL`).all() as unknown as MasterRow[];
        for (const row of old.filter((r) => r.type === 'view')) live.exec(`DROP VIEW IF EXISTS main.${quote(row.name)}`);
        for (const row of old.filter((r) => r.type === 'trigger')) live.exec(`DROP TRIGGER IF EXISTS main.${quote(row.name)}`);
        const oldTables = old.filter((r) => r.type === 'table');
        const virtualFirst = [...oldTables.filter((r) => /^\s*CREATE\s+VIRTUAL/i.test(r.sql ?? '')), ...oldTables.filter((r) => !/^\s*CREATE\s+VIRTUAL/i.test(r.sql ?? ''))];
        for (const row of virtualFirst) live.exec(`DROP TABLE IF EXISTS main.${quote(row.name)}`); // a virtual table takes its shadow tables
        const fresh = live.prepare(`SELECT type, name, sql FROM fresh.sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL`).all() as unknown as MasterRow[];
        const virtual = fresh.filter((r) => r.type === 'table' && /^\s*CREATE\s+VIRTUAL/i.test(r.sql ?? '')).map((r) => r.name);
        const shadow = (name: string) => virtual.some((v) => name !== v && name.startsWith(`${v}_`));
        const own = fresh.filter((r) => r.type === 'table' && !shadow(r.name));
        for (const row of own) live.exec(row.sql!);
        for (const row of own) {
          if (virtual.includes(row.name)) {
            const list = columns(live, 'fresh', row.name).map(quote).join(', ');
            live.exec(`INSERT INTO main.${quote(row.name)} (rowid, ${list}) SELECT rowid, ${list} FROM fresh.${quote(row.name)}`);
          } else {
            live.exec(`INSERT INTO main.${quote(row.name)} SELECT * FROM fresh.${quote(row.name)}`);
          }
        }
        if (live.prepare(`SELECT 1 FROM fresh.sqlite_master WHERE name = 'sqlite_sequence'`).get()) {
          live.exec('DELETE FROM main.sqlite_sequence; INSERT INTO main.sqlite_sequence SELECT * FROM fresh.sqlite_sequence');
        }
        for (const type of ['index', 'trigger', 'view']) {
          for (const row of fresh.filter((r) => r.type === type && !shadow(r.name))) live.exec(row.sql!);
        }
        const version = (live.prepare('PRAGMA fresh.user_version').get() as { user_version?: number } | undefined)?.user_version;
        if (version) live.exec(`PRAGMA main.user_version = ${Number(version)}`); // inside the transaction, read before DETACH
        live.exec('COMMIT');
      } catch (error) {
        try { live.exec('ROLLBACK'); } catch { /* none open */ }
        throw error;
      }
    } finally {
      try { live.exec('DETACH DATABASE fresh'); } catch { /* not attached */ }
    }
  } finally {
    live.close();
  }
}

export function writeReport(report: QuarantineReport): void {
  const file = path.join(report.folder, REPORT_FILE);
  writeFileSync(`${file}.part`, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** Every quarantine report of this data folder, oldest first. */
export function listQuarantine(dataDir: string): QuarantineReport[] {
  const dir = quarantineDir(dataDir);
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const list: QuarantineReport[] = [];
  for (const name of names.sort()) {
    try {
      const report = JSON.parse(readFileSync(path.join(dir, name, REPORT_FILE), 'utf8')) as QuarantineReport;
      if (typeof report.id === 'string' && Array.isArray(report.quarantined)) list.push({ ...report, folder: path.join(dir, name) });
    } catch { /* not a report */ }
  }
  return list;
}
