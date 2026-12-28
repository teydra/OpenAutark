// Retention of the change list (R3, CEO: "nach längerem Benutzen … Verbindung zwischen Handy und PC nicht mehr"): a removed
// thing keeps a line (`gone`) so linked devices learn of the removal. Once every device of this company has taken that line
// and it is older than KEEP_GONE_MS, no device needs it any more: it goes. Live lines stay – each is the one version of a
// thing that exists, so the list is bounded by what exists plus the removals of the last weeks. A deleted chat's line stays
// too: without it a PC joining later, or one restored from an old copy, would bring the chat back (deleted-chats.ts).
// Owns: deleting such lines. Never: live lines, lines a device has not taken, or anything while a device's position is unknown.

import type { Db } from '../../db/database.ts';
import type { Numbers } from '../../numbers/types.ts';
import { KvRepo } from '../../store/kv.ts';
import { HAS_NS } from './notices.ts';
import type { Has } from './serve.ts';

/** How long a removal stays in the list after every device took it: a device restored from an older backup within it still learns of it. */
export const KEEP_GONE_MS = 30 * 24 * 60 * 60_000;
/** A scan cannot date a missing file. Its version sorts above a missing file (0 on old
 * apps) but below any real save (whole milliseconds). Keep detection time for retention
 * inside that interval; scaling by a power of two round-trips exactly in SQLite and JSON. */
const SCALE = 2 ** 52;
export const undatedRemoval = (now: number): number => Math.max(1, now) / SCALE;
/** At most once per this time (it runs after an answer to a pull). */
export const PRUNE_EVERY_MS = 60 * 60_000;
const STATE_NS = 'sync.feed';
const STATE_KEY = 'pruned';

/**
 * Deletes the removal lines (gone) that every other device of this company has taken and that are older than `keepMs`.
 * A device whose position is not known here (never asked) holds every line back. Returns how many lines went.
 */
export function pruneGone(db: Db, numbers: Pick<Numbers, 'self' | 'devices'>, now: number, keepMs = KEEP_GONE_MS): number {
  const me = numbers.self();
  if (!me) return 0;
  const kv = new KvRepo(db);
  let upTo = Number.POSITIVE_INFINITY;
  for (const device of numbers.devices({ withRemoved: true })) {
    if (device.n === me.device || device.removedAt !== undefined) continue; // one that is held (company/rules.ts) still comes back for its lines
    const has = kv.get<Has>(HAS_NS, String(device.n));
    if (!has || !Number.isSafeInteger(has.after)) return 0;
    // A device being replayed to (restored from a backup) needs the lines up to its replay mark again.
    upTo = Math.min(upTo, has.replay && has.replay > has.after ? 0 : has.after);
  }
  if (upTo === Number.POSITIVE_INFINITY) upTo = Number(db.get<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM feed')?.seq ?? 0); // no other device: nobody waits for a removal
  // The newest line stays whatever it is: the next change takes MAX(seq) + 1 (feed.ts), and without it that number would be
  // one a device already took – it would never ask for that change.
  const newest = Number(db.get<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM feed')?.seq ?? 0);
  upTo = Math.min(upTo, newest - 1);
  if (upTo <= 0) return 0;
  const old = `gone = 1 AND kind <> 'conversations' AND seq <= ?
    AND (CASE WHEN kind = 'file' AND at > 0 AND at < 1 THEN at * ${SCALE} ELSE at END) < ?`;
  const before = Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM feed WHERE ${old}`, [upTo, now - keepMs])?.n ?? 0);
  if (!before) return 0;
  db.run(`DELETE FROM feed WHERE ${old}`, [upTo, now - keepMs]);
  return before;
}

/** pruneGone at most once per PRUNE_EVERY_MS (the time of the last run is kept in kv). Never throws. */
export function pruneSometimes(db: Db, numbers: Pick<Numbers, 'self' | 'devices'> | undefined, now: number, log?: { info(message: string, data?: Record<string, unknown>): void }): number {
  if (!numbers) return 0;
  try {
    const kv = new KvRepo(db);
    const last = kv.get<number>(STATE_NS, STATE_KEY) ?? 0;
    if (now - last < PRUNE_EVERY_MS) return 0;
    kv.set(STATE_NS, STATE_KEY, now, now);
    const gone = pruneGone(db, numbers, now);
    if (gone) log?.info('sync: old removal lines pruned', { lines: gone });
    return gone;
  } catch {
    return 0;
  }
}
