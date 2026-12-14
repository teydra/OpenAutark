// Repository for the tagged ranges, their tags and the learned examples. A range over one
// finished task reads that task row's result as its gist (without copying the result) – the
// stored line is always the small model's own. Where a range's data came from is read from the rows it covers when it is
// saved, never guessed.
// Owns: SQL and row↔Range/Tag mapping. Never: decides what a range or a tag is (runtime/ranges).

import { json, toJson, type Db, type Row } from '../db/database.ts';
import { GOOGLE_KEPT_MS, GOOGLE_ORIGIN, parseStream, type Range, type RangeScope, type Tag } from '../../shared/model/ranges.ts';
import { googleOrigin, restrictedOrigins, sourceOrigins, UNKNOWN_ORIGIN } from '../../shared/model/source-origins.ts';
import { compact, nul, opt, optNumber } from './rows.ts';

const GIST_CHARS = 300;

/**
 * The turns this PC ran (one parameter: its device id). Another PC's turns arrive here as copies of the agent's record,
 * without engine, model, task or split id: they are tagged where they ran. A call made here for another PC's turn
 * (source 'pc:…') is part of that turn, not a turn of its own.
 */
export const OWN_TURNS = `(runs.engine IS NOT NULL OR runs.device_id IS NULL OR runs.device_id = ?) AND COALESCE(runs.source, '') NOT LIKE 'pc:%'`;

/** `task_result` only for a stretch that began before its task was done: a later follow-up in the task's thread did not
 *  work on that result and keeps its own line. */
const SELECT = `SELECT r.*, CASE WHEN t.status = 'done' AND r.t_from <= COALESCE(t.completed_at, r.t_from) THEN json_extract(t.result, '$.summary') END AS task_result
  FROM ranges r LEFT JOIN tasks t ON t.id = r.task_id`;

function toRange(row: Row): Range {
  const result = String(row.task_result ?? '').replace(/\s+/g, ' ').trim();
  return compact({
    id: String(row.id), stream: String(row.stream), fromItem: String(row.from_item), toItem: String(row.to_item),
    tFrom: Number(row.t_from), tTo: Number(row.t_to), by: String(row.made_by),
    agentId: opt<string>(row.agent_id), taskId: opt<string>(row.task_id),
    kind: row.kind as Range['kind'],
    tags: json<string[]>(row.tags, []), keywords: json<string[]>(row.keywords, []),
    gist: result ? (result.length > GIST_CHARS ? `${result.slice(0, GIST_CHARS - 1)}…` : result) : String(row.gist),
    scope: row.scope as RangeScope, origins: json<string[]>(row.origins, []), expiresAt: optNumber(row.expires_at),
    closed: row.closed === 1, size: Number(row.size),
  }) as Range;
}

const toTag = (row: Row): Tag => ({
  name: String(row.name), kind: row.kind as Tag['kind'], aliases: json<string[]>(row.aliases, []), uses: Number(row.uses), scope: row.scope as RangeScope,
});

export interface TagExample { words: string; tags: string[]; gist: string }

export class RangeRepo {
  private readonly db: Db;
  private readonly self: string;
  readonly start: { at: number; messages: number; runs: number; ranges: number };

  constructor(db: Db, at: number, self = '') {
    this.db = db;
    this.self = self;
    // Capture only the last rowids. Timestamps alone cannot distinguish same-tick rows, edits or late finishes.
    this.start = db.get<RangeRepo['start']>(`SELECT ? AS at,
      COALESCE((SELECT MAX(rowid) FROM messages), 0) AS messages,
      COALESCE((SELECT MAX(rowid) FROM runs), 0) AS runs,
      COALESCE((SELECT MAX(rowid) FROM ranges), 0) AS ranges`, [at])!;
  }

  get(id: string): Range | undefined {
    const row = this.db.get(`${SELECT} WHERE r.id = ?`, [id]);
    return row ? toRange(row) : undefined;
  }

  /** A stream's ranges, oldest first. */
  list(stream: string): Range[] {
    return this.db.all(`${SELECT} WHERE r.stream = ? ORDER BY r.t_from, r.rowid`, [stream]).map(toRange);
  }

  /** Continue only a range created since this tagger started. Use its own gist, never the canonical task result. */
  open(stream: string): Range | undefined {
    const row = this.db.get(`SELECT * FROM ranges NOT INDEXED WHERE stream = ? AND closed = 0 AND rowid > ? ORDER BY t_to DESC, rowid DESC LIMIT 1`,
      [stream, this.start.ranges]);
    return row ? toRange(row) : undefined;
  }

  /**
   * Where the data between a range's two ends came from: the `origins` the source wrote on a row (a run
   * item's data, a message's meta), and the time of the oldest Google row.
   */
  private covered(stream: string, fromItem: string, toItem: string): { origins: string[]; oldestGoogle?: number } {
    const { kind, id } = parseStream(stream)!;
    let rows: Array<{ source: string; at: number }>;
    if (kind === 'chat') {
      rows = this.db.all(
        `SELECT meta AS source, created_at AS at FROM messages WHERE conversation_id = ? AND rowid > ? AND created_at >= ?
           AND seq BETWEEN (SELECT seq FROM messages WHERE id = ?) AND (SELECT seq FROM messages WHERE id = ?)
           AND (json_type(meta, '$.origins') IS NOT NULL OR json_type(meta, '$.origin') IS NOT NULL)`, [id, this.start.messages, this.start.at, fromItem, toItem]);
    } else {
      const end = (item: string) => this.db.get<{ ended: number; pos: number; seq: number }>(
        'SELECT runs.ended_at AS ended, runs.rowid AS pos, i.seq AS seq FROM run_items i JOIN runs ON runs.id = i.run_id WHERE i.id = ?', [item]);
      const from = end(fromItem);
      const to = end(toItem);
      if (!from || !to) return { origins: [] };
      const whose = kind === 'agent' ? 'runs.agent_id = ? AND runs.split_id IS NULL' : 'runs.split_id = ?';
      rows = this.db.all(
        `SELECT i.data AS source, i.created_at AS at FROM runs JOIN run_items i ON i.run_id = runs.id
           WHERE ${whose} AND ${OWN_TURNS} AND runs.rowid > ? AND runs.started_at >= ? AND runs.ended_at BETWEEN ? AND ?
           AND i.created_at >= ?
           AND (runs.ended_at, runs.rowid, i.seq) BETWEEN (?, ?, ?) AND (?, ?, ?)
           AND (json_type(i.data, '$.origins') IS NOT NULL OR json_type(i.data, '$.origin') IS NOT NULL)`,
        [id, this.self, this.start.runs, this.start.at, from.ended, to.ended, this.start.at, from.ended, from.pos, from.seq, to.ended, to.pos, to.seq]);
    }
    const origins = new Set<string>();
    let oldestGoogle: number | undefined;
    for (const row of rows) {
      const current = sourceOrigins(json<object>(row.source, { origins: null }));
      for (const origin of current) origins.add(origin);
      if (current.some(googleOrigin)) oldestGoogle = Math.min(oldestGoogle ?? Infinity, Number(row.at));
    }
    return { origins: [...origins].sort(), ...(oldestGoogle === undefined ? {} : { oldestGoogle }) };
  }

  /**
   * Inserts or rewrites a range and returns it as stored. `gist` is the small model's line ('' keeps the stored one; a
   * finished task's result is read, never copied). Origins are added from the covered rows, and `expires_at` – the oldest
   * Google row + GOOGLE_KEPT_MS – is never moved later nor dropped. A restricted range loses its examples.
   */
  save(range: Range): Range {
    const found = this.covered(range.stream, range.fromItem, range.toItem);
    const before = this.db.get<{ origins: string; expires_at: number | null }>('SELECT origins, expires_at FROM ranges WHERE id = ?', [range.id]);
    const origins = [...new Set([...json<string[]>(before?.origins, []), ...range.origins, ...found.origins])];
    const ends = [before?.expires_at, range.expiresAt, found.oldestGoogle === undefined ? undefined : found.oldestGoogle + GOOGLE_KEPT_MS]
      .filter((end): end is number => typeof end === 'number');
    const expiresAt = ends.length ? Math.min(...ends) : undefined;
    this.db.run(
      `INSERT INTO ranges (id, stream, from_item, to_item, t_from, t_to, made_by, agent_id, task_id, kind, tags, keywords, gist, scope,
         origins, expires_at, closed, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET to_item = excluded.to_item, t_to = excluded.t_to, made_by = excluded.made_by, task_id = excluded.task_id,
         kind = excluded.kind, tags = excluded.tags, keywords = excluded.keywords,
         gist = CASE WHEN excluded.gist = '' THEN ranges.gist ELSE excluded.gist END,
         origins = excluded.origins, expires_at = excluded.expires_at, closed = excluded.closed, size = excluded.size`,
      [range.id, range.stream, range.fromItem, range.toItem, range.tFrom, range.tTo, range.by, nul(range.agentId), nul(range.taskId), range.kind,
        toJson(range.tags), toJson(range.keywords), range.gist, range.scope, toJson(origins), nul(expiresAt), range.closed ? 1 : 0, range.size],
    );
    if (restrictedOrigins(origins)) this.db.run('DELETE FROM tag_examples WHERE range_id = ?', [range.id]);
    return this.get(range.id)!;
  }

  close(id: string): void {
    this.db.run('UPDATE ranges SET closed = 1 WHERE id = ?', [id]);
  }

  setKeywords(id: string, keywords: readonly string[]): void {
    this.db.run('UPDATE ranges SET keywords = ? WHERE id = ?', [toJson(keywords), id]);
  }

  /** Whether the same decision is already there: the same words in the same scope within a week (a yes reported twice). */
  hasDecision(scope: RangeScope, gist: string, at: number): boolean {
    return Boolean(this.db.get(`SELECT 1 FROM ranges WHERE rowid > ? AND scope = ? AND t_to BETWEEN ? AND ? AND kind IN ('decision', 'rule') AND lower(gist) = lower(?) LIMIT 1`,
      [this.start.ranges, scope, at - 7 * 86_400_000, at + 7 * 86_400_000, gist]));
  }

  removeStream(stream: string): number {
    return this.removeWhere('stream = ?', [stream]);
  }

  private removeWhere(where: string, params: Array<string | number>): number {
    this.db.run(`DELETE FROM tag_examples WHERE range_id IN (SELECT id FROM ranges WHERE ${where})`, params);
    return this.db.run(`DELETE FROM ranges WHERE ${where}`, params).changes;
  }

  /** The person's Forget: ranges, tags and examples whose words match go. */
  forget(match: (text: string) => boolean): number {
    let gone = 0;
    for (const row of this.db.all('SELECT id, gist, tags, keywords FROM ranges')) {
      if (match(`${row.gist}\n${row.tags}\n${row.keywords}`)) gone += this.removeWhere('id = ?', [String(row.id)]);
    }
    for (const row of this.db.all('SELECT rowid, name, aliases FROM tags')) {
      if (match(`${row.name}\n${row.aliases}`)) this.db.run('DELETE FROM tags WHERE rowid = ?', [Number(row.rowid)]);
    }
    for (const row of this.db.all('SELECT id, words, tags, gist FROM tag_examples')) {
      if (match(`${row.words}\n${row.tags}\n${row.gist}`)) this.db.run('DELETE FROM tag_examples WHERE id = ?', [Number(row.id)]);
    }
    return gone;
  }

  /** The tags a reader of `scope` may see: the company's, and for a person also their own. Most used first. */
  tags(scope: RangeScope): Tag[] {
    return this.db.all(`SELECT * FROM tags WHERE scope IN ('company', ?) ORDER BY uses DESC, used_at DESC`, [scope]).map(toTag);
  }

  /** The line of the first piece each tag was put on, keyed `<scope>\n<tag name>`: it shows the model what a tag stands
   *  for. The model's own stored line, never a task result. */
  firstGists(scope: RangeScope): Map<string, string> {
    // SQLite takes the bare `gist` from the row that holds the MIN.
    return new Map(this.db.all(
      `SELECT r.scope, j.value AS name, r.gist, MIN(r.t_from) FROM ranges r NOT INDEXED, json_each(r.tags) j
         WHERE r.rowid > ? AND r.scope IN ('company', ?) AND r.gist <> ''
           AND NOT EXISTS (SELECT 1 FROM json_each(r.origins) o WHERE o.value = ? OR substr(o.value, 1, ?) = ?)
         GROUP BY r.scope, j.value`, [this.start.ranges, scope, UNKNOWN_ORIGIN, GOOGLE_ORIGIN.length, GOOGLE_ORIGIN])
      .map((row) => [`${row.scope}\n${row.name}`, String(row.gist)]));
  }

  tag(scope: RangeScope, key: string): Tag | undefined {
    const row = this.db.get('SELECT * FROM tags WHERE scope = ? AND key = ?', [scope, key]);
    return row ? toTag(row) : undefined;
  }

  saveTag(key: string, tag: Tag, at: number): void {
    this.db.run(
      `INSERT INTO tags (scope, key, name, kind, aliases, uses, used_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, key) DO UPDATE SET aliases = excluded.aliases, uses = excluded.uses, used_at = excluded.used_at`,
      [tag.scope, key, tag.name, tag.kind, toJson(tag.aliases), tag.uses, at],
    );
  }

  /** Reserved for a future, independently verified search. Use only a stored model gist; never a task result. */
  addExample(rangeId: string, verifiedWords: string, at: number, keep: number): void {
    const raw = this.db.get('SELECT * FROM ranges WHERE id = ?', [rangeId]);
    const range = raw ? toRange(raw) : undefined;
    if (!range || restrictedOrigins(range.origins)) return;
    const { scope } = range;
    this.db.run('INSERT INTO tag_examples (scope, range_id, words, tags, gist, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [scope, rangeId, verifiedWords, toJson(range.tags), range.gist, at]);
    this.db.run('DELETE FROM tag_examples WHERE scope = ? AND id NOT IN (SELECT id FROM tag_examples WHERE scope = ? ORDER BY created_at DESC, id DESC LIMIT ?)', [scope, scope, keep]);
  }

  /** The newest examples a tagging call for `scope` may show the model. */
  examples(scope: RangeScope, limit: number): TagExample[] {
    return this.db.all(`SELECT * FROM tag_examples WHERE scope IN ('company', ?) ORDER BY created_at DESC, id DESC LIMIT ?`, [scope, limit])
      .map((row) => ({ words: String(row.words), tags: json<string[]>(row.tags, []), gist: String(row.gist) }));
  }
}
