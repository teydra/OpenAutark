// Repository for the generic key/value table `kv` (namespaced JSON values).
// Owns: SQL for kv. Never: interprets values (callers own their namespaces).

import { json, toJson, type Db } from '../db/database.ts';

export class KvRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  has(ns: string, key: string): boolean {
    return Boolean(this.db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ?', [ns, key]));
  }

  get<T>(ns: string, key: string): T | undefined {
    const row = this.db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [ns, key]);
    return row ? json<T | undefined>(row.value, undefined) : undefined;
  }

  set(ns: string, key: string, value: unknown, at: number): void {
    this.db.run(
      `INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [ns, key, toJson(value), at],
    );
  }

  /** Inserts a value only when the row does not already exist. */
  insert(ns: string, key: string, value: unknown, at: number): boolean {
    return this.db.run(
      `INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(ns, key) DO NOTHING`,
      [ns, key, toJson(value), at],
    ).changes > 0;
  }

  delete(ns: string, key: string): boolean {
    return this.db.run('DELETE FROM kv WHERE ns = ? AND key = ?', [ns, key]).changes > 0;
  }

  /** The rows of `ns` (only the keys that start with `prefix`, when given), by key. */
  list<T>(ns: string, prefix = ''): Array<{ key: string; value: T; updatedAt: number }> {
    return this.db
      .all<{ key: string; value: string; updated_at: number }>('SELECT key, value, updated_at FROM kv WHERE ns = ? AND substr(key, 1, ?) = ? ORDER BY key', [ns, prefix.length, prefix])
      .map((row) => ({ key: row.key, value: json<T>(row.value, undefined as T), updatedAt: Number(row.updated_at) }));
  }

  /** Removes every key of `ns` that starts with `prefix`; how many went. */
  deletePrefix(ns: string, prefix: string): number {
    return this.db.run('DELETE FROM kv WHERE ns = ? AND substr(key, 1, ?) = ?', [ns, prefix.length, prefix]).changes;
  }
}
