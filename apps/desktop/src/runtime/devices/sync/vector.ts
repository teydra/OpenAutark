// The version vectors (identity-sync §3.5, P6): per device `seen[u.d] = c` – "from user u on device d I hold everything
// up to counter c". This device's own vector grows with every stamp it makes (its own sources) and with every claim a
// linked device makes after a complete batch ("with these you have everything I have", engine.ts); the vectors of the
// other devices are what they said (their answers, their link-up) or what a device between us passed on – merged by max,
// never stamped, so passing them around can never loop. They are the delivery receipt (a line is "on device 3" when device
// 3's vector covers its stamp – receipts.ts) and the tombstone rule (a removal goes once every device passed it – 6d).
// Owns: sync_seen and the vector arithmetic. Never: decides what a claim may cover (engine.ts / access.ts) or sends.

import type { Db } from '../../db/database.ts';
import { parseStamp, type Stamp } from '../../../shared/stamp.ts';

/** A version vector: source `u.d` → the highest counter held. */
export type Vector = Record<string, number>;

const SOURCE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

/** Whether `vector` holds the change `stamp` (its counter is at or below the vector's entry for its source). */
export function covers(vector: Vector, stamp: Stamp): boolean {
  const parts = parseStamp(stamp);
  return Boolean(parts) && (vector[`${parts!.user}.${parts!.device}`] ?? 0) >= parts!.counter;
}

/** A vector as it came over a link: only well-formed sources with whole counters (anything else is left out). */
export function vectorOf(value: unknown): Vector {
  const out: Vector = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [source, counter] of Object.entries(value as Record<string, unknown>)) {
    if (SOURCE.test(source) && Number.isSafeInteger(counter) && (counter as number) > 0) out[source] = counter as number;
  }
  return out;
}

/** `vector` cut to the sources `keep` accepts (a claim of a device that holds only part of the company, engine.ts). */
export function only(vector: Vector, keep: (source: string) => boolean): Vector {
  return Object.fromEntries(Object.entries(vector).filter(([source]) => keep(source)));
}

/** The device number in a source `u.d`. */
export const deviceOfSource = (source: string): number => Number(source.split('.')[1]);
/** The user number in a source `u.d`. */
export const userOfSource = (source: string): number => Number(source.split('.')[0]);

export class Vectors {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  /** The vector of `device` as known here. */
  of(device: number): Vector {
    const out: Vector = {};
    for (const row of this.db.all<{ src: string; c: number }>('SELECT src, c FROM sync_seen WHERE device = ?', [device])) out[row.src] = Number(row.c);
    return out;
  }

  /** Every vector known here, by device number. */
  all(): Record<number, Vector> {
    const out: Record<number, Vector> = {};
    for (const row of this.db.all<{ device: number; src: string; c: number }>('SELECT device, src, c FROM sync_seen')) (out[Number(row.device)] ??= {})[row.src] = Number(row.c);
    return out;
  }

  /** Raises `device`'s vector to at least `vector` (max per source); returns whether any entry grew. */
  raise(device: number, vector: Vector): boolean {
    let grew = false;
    for (const [source, counter] of Object.entries(vector)) {
      const before = this.db.get<{ c: number }>('SELECT c FROM sync_seen WHERE device = ? AND src = ?', [device, source]);
      if (before && Number(before.c) >= counter) continue;
      this.db.run('INSERT INTO sync_seen (device, src, c) VALUES (?, ?, ?) ON CONFLICT(device, src) DO UPDATE SET c = MAX(c, excluded.c)', [device, source, counter]);
      grew = true;
    }
    return grew;
  }

  /** `device` holds the change `stamp` (one of its own stamps, or one it just took – its entry only grows). */
  note(device: number, stamp: Stamp): boolean {
    const parts = parseStamp(stamp);
    return parts ? this.raise(device, { [`${parts.user}.${parts.device}`]: parts.counter }) : false;
  }

  /** Whether `device`'s vector holds `stamp`. */
  holds(device: number, stamp: Stamp): boolean {
    const parts = parseStamp(stamp);
    if (!parts) return false;
    const row = this.db.get<{ c: number }>('SELECT c FROM sync_seen WHERE device = ? AND src = ?', [device, `${parts.user}.${parts.device}`]);
    return Number(row?.c ?? 0) >= parts.counter;
  }

  /** Forgets a device's vector (a removed device no longer holds anything back). */
  drop(device: number): void {
    this.db.run('DELETE FROM sync_seen WHERE device = ?', [device]);
  }
}
