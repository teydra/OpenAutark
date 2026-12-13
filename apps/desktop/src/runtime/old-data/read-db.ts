// The old data's database, read without changing a byte of the folder it lies in (old-data takeover, 07.12.2026). Without
// pending WAL content the file is opened read-only and `immutable`: SQLite then takes no lock and creates no -wal or -shm
// beside it (as main/old-profile.ts reads the schema). With WAL content, workforce.db and its -wal are copied into a folder
// of the new data's tmp/ and the copy is read, then removed. Columns are read by name (PRAGMA table_info), so any schema
// from the first public one (91) to this app's reads the same: a column an older schema lacks reads as missing.
// Owns: opening, closing and the read-only queries of the old database. Never: opens it writable, writes, locks or
// creates a file in the old folder, or returns a secret's plain value.

import { companyOwnership, type CompanyOwnership } from '../../host/company-ownership.ts';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const OLD_DATABASE = 'workforce.db';

type Row = Record<string, unknown>;

export interface OldAgent { id: string; name: string; role: string; archived: boolean }
export interface OldChat { id: string; title: string; messages: number; lines: Array<{ author: string; kind: string; body: string; at: number }> }
export interface OldTask { id: string; title: string; notes: string; status: string; owner: string; parentId?: string; at: number }
export interface OldSecret { id: string; label: string; kind: string; cipher?: Uint8Array; hint?: string; description?: string; source?: string; route?: string; tags?: string[]; groupId?: string; field?: string }
export interface OldGroup { id: string; label: string; kind: string; description?: string; source?: string; route?: string; tags?: string[] }

const text = (value: unknown): string => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value));
const opt = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
const num = (value: unknown): number => (typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : Number(value) || 0);
function tagsOf(value: unknown): string[] | undefined {
  try { const list = JSON.parse(text(value)) as unknown; return Array.isArray(list) ? list.filter((tag): tag is string => typeof tag === 'string') : undefined; } catch { return undefined; }
}

function walBytes(file: string): number {
  try { return statSync(`${file}-wal`).size; } catch { return 0; }
}

export class OldDb {
  private readonly ownership: CompanyOwnership;
  private readonly raw: DatabaseSync;
  private readonly copyDir?: string;
  private readonly tables = new Map<string, Set<string>>();

  private constructor(raw: DatabaseSync, ownership: CompanyOwnership, copyDir?: string) {
    this.ownership = ownership;
    this.raw = raw;
    this.copyDir = copyDir;
  }

  /** Opens `<oldDir>/workforce.db` (see the header); `tempRoot` holds a copy when the WAL has content. Throws when it cannot be read. */
  static open(oldDir: string, tempRoot: string): OldDb {
    const file = path.join(oldDir, OLD_DATABASE);
    const ownership = companyOwnership(oldDir, 'shared');
    let copyDir: string | undefined;
    let raw: DatabaseSync | undefined;
    try {
      if (!existsSync(file)) throw new Error('no database in the old folder');
      if (walBytes(file) > 0) {
        mkdirSync(tempRoot, { recursive: true });
        copyDir = mkdtempSync(path.join(tempRoot, 'old-data-'));
        copyFileSync(file, path.join(copyDir, OLD_DATABASE));
        copyFileSync(`${file}-wal`, path.join(copyDir, `${OLD_DATABASE}-wal`));
        raw = new DatabaseSync(path.join(copyDir, OLD_DATABASE)); // the copy is ours: SQLite folds the WAL in
      } else {
        const url = pathToFileURL(file);
        url.searchParams.set('immutable', '1');
        raw = new DatabaseSync(url, { readOnly: true });
      }
      raw.prepare('SELECT count(*) FROM sqlite_master').get();
      return new OldDb(raw, ownership, copyDir);
    } catch (error) {
      try { raw?.close(); } catch { /* closed */ }
      ownership.close();
      if (copyDir) rmSync(copyDir, { recursive: true, force: true });
      throw error;
    }
  }

  close(): void {
    try { this.raw.close(); } catch { /* closed */ }
    this.ownership.close();
    if (this.copyDir) rmSync(this.copyDir, { recursive: true, force: true });
  }

  /** The stored schema (0: none). */
  schema(): number {
    if (!this.columns('meta').size) return 0;
    const row = this.raw.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as Row | undefined;
    return num(row?.value);
  }

  /** A table's columns (empty: no such table). */
  columns(table: string): Set<string> {
    let known = this.tables.get(table);
    if (!known) {
      const exists = this.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
      const rows = exists ? this.raw.prepare(`PRAGMA table_info("${table.replace(/"/g, '""')}")`).all() as Row[] : [];
      known = new Set(rows.map((row) => text(row.name)));
      this.tables.set(table, known);
    }
    return known;
  }

  /** `wanted` columns of `table` that exist, as a select list (a missing one reads NULL under its name). */
  private select(table: string, wanted: readonly string[]): string {
    const have = this.columns(table);
    return wanted.map((name) => (have.has(name) ? `"${name}"` : `NULL AS "${name}"`)).join(', ');
  }

  private all(sql: string, ...params: Array<string | number>): Row[] {
    return this.raw.prepare(sql).all(...params) as Row[];
  }

  agents(): OldAgent[] {
    if (!this.columns('agents').size) return [];
    return this.all(`SELECT ${this.select('agents', ['id', 'name', 'role', 'archived_at'])} FROM agents ORDER BY rowid`)
      .map((row) => ({ id: text(row.id), name: text(row.name) || text(row.id), role: text(row.role), archived: row.archived_at !== null && row.archived_at !== undefined }));
  }

  /** Every chat with its newest `perChat` lines (oldest first) and how many it has. */
  chats(perChat: number): OldChat[] {
    if (!this.columns('conversations').size || !this.columns('messages').size) return [];
    const chats = this.all(`SELECT ${this.select('conversations', ['id', 'title', 'created_at'])} FROM conversations ORDER BY created_at, rowid`);
    const order = this.columns('messages').has('seq') ? 'seq' : 'rowid';
    const fields = this.select('messages', ['author_id', 'kind', 'body', 'created_at']);
    return chats.map((chat) => {
      const id = text(chat.id);
      const count = num((this.raw.prepare('SELECT count(*) AS n FROM messages WHERE conversation_id = ?').get(id) as Row).n);
      const lines = this.all(`SELECT ${fields} FROM messages WHERE conversation_id = ? ORDER BY ${order} DESC LIMIT ?`, id, perChat).reverse()
        .map((row) => ({ author: text(row.author_id), kind: text(row.kind) || 'text', body: text(row.body), at: num(row.created_at) }));
      return { id, title: text(chat.title) || 'Untitled chat', messages: count, lines };
    });
  }

  /** Tasks and to-dos that were not finished. */
  openTasks(): OldTask[] {
    if (!this.columns('tasks').size) return [];
    return this.all(`SELECT ${this.select('tasks', ['id', 'title', 'notes', 'status', 'assignee_kind', 'assignee_id', 'parent_id', 'created_at'])} FROM tasks
      WHERE status NOT IN ('done', 'dropped') ORDER BY created_at, rowid`)
      .map((row) => ({
        id: text(row.id), title: text(row.title), notes: text(row.notes), status: text(row.status),
        owner: text(row.assignee_kind) === 'human' ? 'human' : text(row.assignee_id) || text(row.assignee_kind), ...(opt(row.parent_id) ? { parentId: text(row.parent_id) } : {}), at: num(row.created_at),
      }));
  }

  /** The secret rows with their encrypted values (only decrypted by the caller, through this app's key). */
  secrets(): OldSecret[] {
    if (!this.columns('secrets').size) return [];
    const rows = this.all(`SELECT ${this.select('secrets', ['id', 'label', 'kind', 'cipher', 'hint', 'description', 'source', 'route', 'tags', 'group_id', 'field'])} FROM secrets ORDER BY rowid`);
    return rows.map((row) => ({
      id: text(row.id), label: text(row.label), kind: text(row.kind),
      ...(row.cipher instanceof Uint8Array ? { cipher: new Uint8Array(row.cipher) } : {}),
      ...(opt(row.hint) ? { hint: text(row.hint) } : {}), ...(opt(row.description) ? { description: text(row.description) } : {}),
      ...(opt(row.source) ? { source: text(row.source) } : {}), ...(opt(row.route) ? { route: text(row.route) } : {}),
      ...(tagsOf(row.tags) ? { tags: tagsOf(row.tags) } : {}), ...(opt(row.group_id) ? { groupId: text(row.group_id) } : {}), ...(opt(row.field) ? { field: text(row.field) } : {}),
    }));
  }

  groups(): OldGroup[] {
    if (!this.columns('secret_groups').size) return [];
    return this.all(`SELECT ${this.select('secret_groups', ['id', 'label', 'kind', 'description', 'source', 'route', 'tags'])} FROM secret_groups ORDER BY rowid`)
      .map((row) => ({
        id: text(row.id), label: text(row.label), kind: text(row.kind) || 'other', ...(opt(row.description) ? { description: text(row.description) } : {}),
        ...(opt(row.source) ? { source: text(row.source) } : {}), ...(opt(row.route) ? { route: text(row.route) } : {}), ...(tagsOf(row.tags) ? { tags: tagsOf(row.tags) } : {}),
      }));
  }
}
