// Which entry stands for a device now (2.1.163, 22.12.2026): a device that had two entries keeps one, and what still names
// the other – a message holds the key it was written with – leads to the entry that stayed, never to the number that went.
// Only a number for showing: whether a key may come in is asked of its own entry (deviceByKey), so a removed key stays out.
// A device a person took out keeps its own number, and so does a phone that was replaced by another one (their marks
// differ) or paired again since (pairing.ts); a key never leads to another person's device.
// Owns: this lookup. Never: writes a mark or a merge (devices/marks.ts).

import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { tookPlace, type Took } from './pairing.ts';
import { deviceRow, deviceRows, type DeviceRow } from './store.ts';

/** The kv namespace of the device marks (devices/marks.ts writes it): by the device's key, its mark and what took its place. */
export const MARKS_NS = 'device-marks';

export function standsFor(db: Db, row: DeviceRow): DeviceRow {
  const kv = new KvRepo(db);
  const marks = (key: string) => kv.get<Took & { mark?: string }>(MARKS_NS, key) ?? {};
  const pairing = ({ id: ref, n, addedAt }: DeviceRow) => ({ ref, n, addedAt });
  const passed = new Set<string>();
  let at = row;
  while (at.removedAt !== undefined) {
    passed.add(at.key);
    const kept = marks(at.key);
    const { mark } = kept;
    const into = kept.into && tookPlace(kept, pairing(at), kept.about ? [] : deviceRows(db).filter((one) => one.key === at.key).map(pairing));
    const next = into ? deviceRow(db, 'public_key', into) : undefined;
    if (!next || next.n === undefined || next.user !== row.user) return at;
    if (passed.has(next.key)) return row; // two entries that name each other: neither is proof
    const other = marks(next.key).mark;
    if (mark && other && mark !== other) return at;
    at = next;
  }
  return at;
}
