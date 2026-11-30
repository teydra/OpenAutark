// The unit index of the version-vector sync (identity-sync §3.5, P6): per unit (kind, key) the stamp of its newest change
// (`v`, text `u.d.c`), its time (`at`), whether it is a removal (`gone`: a tombstone) and the hash of its state as stamped
// here (`h`). The state lives in its own table (rows, numbers …): this is only "which change of it do I hold". A new local
// change takes the next stamp of this device (numbers.next) and an `at` past the old one, so it wins over every version
// it replaces; one that arrives is kept with its own stamp. Selection for a linked device: every unit whose stamp's
// counter is past that device's vector entry for the stamp's source. Tombstones go when every device's vector passed them
// (6d, vector.ts decides who counts).
// Owns: sync_units. Never: reads or writes a unit's state, decides access, or sends anything.

import { createHash } from 'node:crypto';
import type { Db } from '../../db/database.ts';
import { parseStamp, sourceOf, type Stamp } from '../../../shared/stamp.ts';
import type { Vector } from './vector.ts';

/** A unit's version as kept here. */
export interface Version { v: Stamp; at: number; gone: boolean; h: string }
/** A unit's place in the index. */
export interface Indexed extends Version { kind: string; key: string }

interface Row { kind: string; key: string; v: string; at: number; gone: number; h: string }
const toIndexed = (row: Row): Indexed => ({ kind: row.kind, key: row.key, v: row.v, at: Number(row.at), gone: Boolean(row.gone), h: row.h });

/** A stable hash of a JSON value (object keys sorted) – what tells a real change from an event that changed nothing. */
export function hashOf(value: unknown): string {
  const stable = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(stable);
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, stable((item as Record<string, unknown>)[key])]));
  };
  return createHash('sha1').update(JSON.stringify(stable(value) ?? null)).digest('hex');
}

/** How many index rows one page of a selection reads. */
export const PAGE = 400;

export class Units {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(kind: string, key: string): Version | undefined {
    const row = this.db.get<Row>('SELECT * FROM sync_units WHERE kind = ? AND key = ?', [kind, key]);
    return row ? toIndexed(row) : undefined;
  }

  /** Keeps `version` as the newest change of the unit (the caller compared it). Throws on a value that is no stamp (a bug). */
  put(kind: string, key: string, version: Version): void {
    const parts = parseStamp(version.v);
    if (!parts) throw new Error(`not a stamp: ${version.v}`);
    this.db.run(
      `INSERT INTO sync_units (kind, key, v, src, c, at, gone, h) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind, key) DO UPDATE SET v = excluded.v, src = excluded.src, c = excluded.c, at = excluded.at, gone = excluded.gone, h = excluded.h`,
      [kind, key, version.v, `${parts.user}.${parts.device}`, parts.counter, version.at, version.gone ? 1 : 0, version.h],
    );
  }

  /** The keys of `kind` among `keys` that have no index row yet (units that never were stamped). */
  missing(kind: string, keys: readonly string[]): string[] {
    if (!keys.length) return [];
    const have = new Set(this.db.all<{ key: string }>(
      `SELECT key FROM sync_units WHERE kind = ? AND key IN (SELECT value FROM json_each(?))`, [kind, JSON.stringify(keys)],
    ).map((row) => row.key));
    return keys.filter((key) => !have.has(key));
  }

  /**
   * One page of `kind`'s units the vector `seen` does not cover (stamp counter past its entry for the stamp's source),
   * after `after` (the last unit of the page before), in the order they changed (time, then source and counter – what
   * was here before the sync in the order it was stamped, which is the order it was made).
   */
  lacking(kind: string, seen: Vector, after?: Indexed, limit = PAGE): Indexed[] {
    const from = after ? [after.at, sourceOf(after.v) ?? '', parseStamp(after.v)?.counter ?? 0, after.key] : [-1, '', 0, ''];
    return this.db.all<Row>(
      `SELECT kind, key, v, at, gone, h FROM sync_units
        WHERE kind = ? AND (at, src, c, key) > (?, ?, ?, ?) AND c > COALESCE(json_extract(?, '$."' || src || '"'), 0)
        ORDER BY at, src, c, key LIMIT ?`,
      [kind, ...from, JSON.stringify(seen), limit],
    ).map(toIndexed);
  }

  /** The tombstones (removals still indexed), oldest first. */
  tombstones(limit = 1000): Indexed[] {
    return this.db.all<Row>('SELECT kind, key, v, at, gone, h FROM sync_units WHERE gone = 1 ORDER BY at LIMIT ?', [limit]).map(toIndexed);
  }

  /** Forgets a tombstone (6d: every device passed it) – only while it still is that removal. */
  forget(kind: string, key: string, v: Stamp): void {
    this.db.run('DELETE FROM sync_units WHERE kind = ? AND key = ? AND v = ? AND gone = 1', [kind, key, v]);
  }

  /** How many units the index holds, and how many of them are tombstones (STATUS.md, tests). */
  counts(): { units: number; tombstones: number } {
    const row = this.db.get<{ units: number; tombstones: number }>('SELECT COUNT(*) AS units, COALESCE(SUM(gone), 0) AS tombstones FROM sync_units');
    return { units: Number(row?.units ?? 0), tombstones: Number(row?.tombstones ?? 0) };
  }
}
