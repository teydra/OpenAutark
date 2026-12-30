// Thin wrapper around node:sqlite (built into Node 24 / Electron 44). All SQL goes through
// here so a later swap (e.g. better-sqlite3) is a one-file change.
// Owns: connection, pragmas, prepared-statement cache, transactions, JSON column helpers.
// Never: business logic. Repositories in src/runtime/store/* build on this.

import { companyOwnership, privateFile, type CompanyOwnership } from '../../host/company-ownership.ts';
import { basename, dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type Row = Record<string, unknown>;
export type Params = Record<string, SQLInputValue> | SQLInputValue[];

/** The rows are kept or gone: nothing a caller waiting for that does may turn it into an error, or keep the next one from its turn. */
function told(what: string, act: () => void): void {
  try { act(); } catch (error) { console.error(`[db] after ${what}`, error); }
}

export class Db {
  private readonly ownership?: CompanyOwnership;
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;
  private guard?: { before(): void; after(): void };
  /** What waits for the open transaction to be kept (afterCommit). */
  private later: Array<{ act: () => void; undone?: () => void }> = [];

  constructor(path: string, options: { readonly?: boolean } = {}) {
    if (path !== ':memory:') {
      path = resolve(path);
      privateFile(path); // reject file aliases even when the basename differs
      if (basename(path).toLowerCase() === 'workforce.db') this.ownership = companyOwnership(dirname(path), 'shared');
    }
    let raw: DatabaseSync | undefined;
    try {
      raw = new DatabaseSync(path, { timeout: 5000, readOnly: options.readonly ?? false });
      this.raw = raw;
      if (!options.readonly) {
        this.raw.exec(`
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;
          PRAGMA foreign_keys = ON;
          PRAGMA temp_store = MEMORY;
          PRAGMA cache_size = -16000;
          PRAGMA wal_autocheckpoint = 1000;
          PRAGMA secure_delete = ON; -- deleted rows (forgotten knowledge, removed chats) leave no bytes behind
        `);
      }
    } catch (error) {
      raw?.close();
      this.ownership?.close();
      throw error;
    }
  }

  private statement(sql: string): StatementSync {
    let statement = this.cache.get(sql);
    if (!statement) {
      statement = this.raw.prepare(sql);
      if (this.cache.size > 400) this.cache.clear(); // bounded; statements are cheap to re-prepare
      this.cache.set(sql, statement);
    }
    return statement;
  }

  get<T = Row>(sql: string, params: Params = []): T | undefined {
    const statement = this.statement(sql);
    return (Array.isArray(params) ? statement.get(...params) : statement.get(params)) as T | undefined;
  }

  all<T = Row>(sql: string, params: Params = []): T[] {
    const statement = this.statement(sql);
    return (Array.isArray(params) ? statement.all(...params) : statement.all(params)) as T[];
  }

  run(sql: string, params: Params = []): { changes: number; lastInsertRowid: number | bigint } {
    const statement = this.statement(sql);
    const result = Array.isArray(params) ? statement.run(...params) : statement.run(params);
    return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * Runs `fn` in a transaction (nested calls join the outer one via savepoints). B-059 #20: a COMMIT or RELEASE that
   * fails (disk full, I/O error) is rolled back like a failing `fn` – SQLite may have rolled back already, so that
   * rollback is best effort –, the original error is thrown and the depth drops exactly once, so the next tx() works.
   */
  tx<T>(fn: () => T): T {
    const outer = this.depth === 0;
    const name = `sp${this.depth}`;
    const before = this.later.length;
    this.raw.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
    this.depth++;
    let result: T;
    let dropped: typeof this.later = [];
    try {
      result = fn();
      this.raw.exec(outer ? 'COMMIT' : `RELEASE ${name}`);
    } catch (error) {
      dropped = this.later.splice(before); // what was undone is not acted on
      try { this.raw.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`); } catch { /* already rolled back by SQLite */ }
      throw error;
    } finally {
      this.depth--;
      for (const { undone } of dropped) if (undone) told('a rollback', undone);
    }
    if (outer) for (const { act } of this.later.splice(0)) told('a commit', act);
    return result;
  }

  /**
   * tx() whose rows are on the disk when it returns: NORMAL (above) flushes a commit only at the next checkpoint, so a power
   * cut could take it back. For a commit that a file written right after it relies on. Inside another tx() it is that one's.
   */
  txOnDisk<T>(fn: () => T): T {
    if (this.depth) return this.tx(fn);
    const { synchronous } = this.raw.prepare('PRAGMA synchronous').get() as { synchronous: number };
    this.raw.exec('PRAGMA synchronous = FULL');
    try { return this.tx(fn); } finally { this.raw.exec(`PRAGMA synchronous = ${synchronous}`); }
  }

  /**
   * Runs `act` once the rows written up to here are kept: at once without an open transaction, else right after the outer
   * COMMIT, in the order asked. A rollback, also of the nested tx() it was asked in, drops it. For whatever leaves the
   * database because of a row (a run that starts, an event): begun before the COMMIT, it stays when the row does not.
   * `undone` runs instead when it is dropped, right after that rollback. A transaction further out can still be open then:
   * what depends on that one too asks afterCommit again.
   */
  afterCommit(act: () => void, undone?: () => void): void {
    if (this.depth === 0) act();
    else this.later.push({ act, ...(undone ? { undone } : {}) });
  }

  /** 25.12.2026 (3.1.8): what has to happen right before and right after this connection closes (the pre-update copy, upgrade.ts). */
  guardClose(guard: { before(): void; after(): void }): void {
    this.guard = guard;
  }

  close(): void {
    this.guard?.before();
    try { this.raw.exec('PRAGMA optimize'); } catch { /* best effort */ }
    this.cache.clear();
    try { this.raw.close(); } finally { this.guard?.after(); }
    this.ownership?.close();
  }
}

/** Parses a JSON column; returns `fallback` for null/invalid values (and reads 0/1 as a boolean) – the readers every device uses. */
export { bool, json } from '../../shared/model/from-row.ts';

/** Serializes a value for a JSON column. */
export function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/** SQLite has no booleans: 0/1 for a parameter. */
export const int = (value: boolean): number => (value ? 1 : 0);
