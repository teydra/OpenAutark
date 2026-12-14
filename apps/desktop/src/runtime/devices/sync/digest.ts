// Digest before state (identity-sync §3.5, P6, 30.11.2026): what a linked device already holds does not travel again.
// After the update every device stamps what it held before the sync with stamps of its own (local.ts, at 0), so at their
// first link-up the vectors cover nothing of each other's and every unit would go once each way – company-2's 423,000
// units, 347 MB each way over the meeting server's relay. So for a kind with more than LEAF such units (engine.ts),
// the link-up first compares key ranges: the sender offers ranges of its unit index (keys in the order every
// device sorts them) with the digest of their (key, content hash) lines, and the receiver answers per range 's' (it holds
// the same), 'e' (it holds nothing there) or 'd' (something else). An equal range sends nothing – the closing claim covers
// it, each side keeps its own version of those equal units –; a range the receiver lacks sends its lacking units' states as
// before; a differing range is split in FAN parts and offered again, down to LEAF units, which are offered key by key with
// their hash and version: the receiver wants a key it lacks or holds otherwise when the sender's version wins (apply.ts
// arrivingOrder), and for a key it holds the same it takes the sender's version, as apply.ts does for the same state. Only
// the wanted states travel, by the normal path. The content hash is the unit index's (units.ts hashOf of the kind's
// compared state: canonical JSON, no field that stays on one device), so equal content gives equal digests on every device.
// Only on a whole link (access.ts whole); a receiver that sees the link otherwise answers 'e' throughout, so the states go and
// the normal checks decide. Stateless: a link-up that breaks starts over from the vectors and finds what it did equal.
// Owns: the ranges, their digests and the descent. Never: what a unit is, who may have it, or writing a state (apply.ts).

import { createHash } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { isStamp } from '../../../shared/stamp.ts';
import { taken, whole, type Self } from './access.ts';
import { arrivingOrder } from './apply.ts';
import type { Link, SyncEngine } from './engine.ts';
import type { Peer } from './kinds/kind.ts';
import type { Range } from './units.ts';

export const DIGEST_METHOD = 'sync.digest';
/** Parts a differing range is split into. */
export const FAN = 16;
/** A differing range of at most this many units is offered key by key. */
export const LEAF = 16;
/** Ranges per call (about 130 characters each; a range offered key by key about 90 more per unit). */
const PER_CALL = 500;

/** One unit offered key by key: its key, content hash, stamp, time and logical time (stamp.ts compareVersions) when it has one. */
type Offered = [key: string, h: string, v: string, at: number, l?: number];
/** A range offered: its bounds, how many units this device holds in it and their digest – or, at the leaves, those units. */
interface Part extends Range { n: number; d: string; u?: Offered[] }

/** The digest of index rows (in key order): one line per unit, its key and its content hash ('' for a removal). */
export function digestOf(rows: ReadonlyArray<{ key: string; h: string }>): string {
  const hash = createHash('sha1');
  for (const row of rows) hash.update(`${row.key}\t${row.h}\n`);
  return hash.digest('hex');
}

const partOf = (range: Range, rows: ReadonlyArray<{ key: string; h: string }>): Part => ({ lo: range.lo, hi: range.hi, n: rows.length, d: digestOf(rows) });

/** Both sides compare the same public view; private units only travel as states on a capable link. */
function publicRows(engine: SyncEngine, kind: string, range: Range) {
  const hidden = engine.drafts.keys(kind);
  return engine.units.inRange(kind, range).filter(({ key }) => !hidden.has(key));
}

/** `range` of `kind` in FAN parts of equal size, cut at this device's keys. */
function split(rows: ReturnType<typeof publicRows>, range: Range): Part[] {
  const size = Math.max(1, Math.ceil(rows.length / FAN));
  const parts: Part[] = [];
  for (let start = 0; start < rows.length; start += size) {
    const slice = rows.slice(start, start + size);
    const last = start + size >= rows.length;
    parts.push(partOf({ lo: start === 0 ? range.lo : rows[start - 1].key, hi: last ? range.hi : slice[slice.length - 1].key }, slice));
  }
  return parts;
}

/** `part` offered again key by key. */
const byKey = (rows: ReturnType<typeof publicRows>, part: Part): Part => ({ ...part, u: rows.map((row): Offered => (row.l === undefined ? [row.key, row.h, row.v, row.at] : [row.key, row.h, row.v, row.at, row.l])) });

/**
 * The link-up of `kind` to `link`'s device by ranges (see the header): `send` sends the units of a range its vector lacks
 * (only `keys` when given). Ends when every range is equal or sent; a call that fails ends the link-up (the engine links up
 * again from the vectors).
 */
export async function reconcile(engine: SyncEngine, link: Link, kind: string, send: (range: Range, keys?: ReadonlySet<string>) => Promise<void>): Promise<void> {
  const all: Range = { lo: '', hi: null };
  let open: Part[] = [partOf(all, publicRows(engine, kind, all))];
  while (open.length && link.alive) {
    const next: Part[] = [];
    for (let start = 0; start < open.length && link.alive; start += PER_CALL) {
      const batch = open.slice(start, start + PER_CALL);
      const answer = await engine.call(link, DIGEST_METHOD, { k: kind, r: batch.map((part) => (part.u ? [part.lo, part.hi, part.d, part.u] : [part.lo, part.hi, part.d])) }) as { a?: unknown; w?: unknown } | undefined;
      const said = typeof answer?.a === 'string' ? answer.a : '';
      const wanted = new Set(Array.isArray(answer?.w) ? answer.w.filter((key): key is string => typeof key === 'string') : []);
      for (const [index, part] of batch.entries()) {
        const verdict = said[index];
        if (verdict === 's') continue; // it holds the same
        if (verdict === 'k' && part.u) { if (part.u.some(([key]) => wanted.has(key))) await send(part, wanted); continue; } // answered key by key
        if (verdict !== 'd') await send(part); // nothing there (or no answer for it): the states, as without digests
        else if (part.n > LEAF) next.push(...split(publicRows(engine, kind, part), part));
        else next.push(byKey(publicRows(engine, kind, part), part));
      }
    }
    open = next;
  }
}

/**
 * 'sync.digest': per offered range of `k` whether this device holds the same ('s'), nothing there ('e') or something else
 * ('d'); a range offered key by key is answered 'k', with the keys whose state this device wants in `w`.
 */
export async function answerDigest(engine: SyncEngine, params: unknown, id: string): Promise<{ a: string; w: string[] }> {
  const peer = engine.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'This device takes no sync from that device.');
  const self = engine.self();
  if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
  const { k, r } = (params ?? {}) as { k?: unknown; r?: unknown };
  const ranges = Array.isArray(r) ? r.slice(0, PER_CALL) : [];
  if (typeof k !== 'string' || !engine.kinds.has(k) || !whole(self, peer)) return { a: 'e'.repeat(ranges.length), w: [] }; // the states go; the normal checks decide
  await engine.stamped; // what was here before the sync has its version first
  let a = '';
  const w: string[] = [];
  for (const item of ranges) {
    const [lo, hi, d, u] = Array.isArray(item) ? item as unknown[] : [];
    if (typeof lo !== 'string' || (hi !== null && typeof hi !== 'string') || typeof d !== 'string') { a += 'e'; continue; }
    if (Array.isArray(u)) { // key by key – a range that grew far past a leaf on the way sends its states instead
      if (u.length > 4 * LEAF) { a += 'e'; continue; }
      a += 'k';
      w.push(...wants(engine, k, u, self, peer));
      continue;
    }
    const mine = publicRows(engine, k, { lo, hi });
    a += !mine.length ? 'e' : digestOf(mine) === d ? 's' : 'd';
  }
  return { a, w };
}

/**
 * The offered units whose state this device wants – lacking here, or held otherwise while the offered version wins (or
 * not readable: then it is wanted, and the normal path decides); the same state takes the offered version when it wins.
 */
function wants(engine: SyncEngine, kind: string, offered: unknown[], self: Self, peer: Peer): string[] {
  const out: string[] = [];
  for (const item of offered) {
    const [key, h, v, at, logical] = Array.isArray(item) ? item as unknown[] : [];
    if (typeof key !== 'string' || !key || key.length > 300) continue;
    if (typeof h !== 'string' || !isStamp(v) || typeof at !== 'number' || !Number.isFinite(at)) { out.push(key); continue; }
    const l = Number.isSafeInteger(logical) && (logical as number) >= 0 ? logical as number : undefined;
    try { if (!taken(engine.s, { k: kind, id: key, v, at, s: null }, self, peer)) continue; } catch { out.push(key); continue; } // not this device's to take from there (apply.ts skips it too)
    if (engine.refused.get(`${kind}/${key}`) === v) continue; // refused here at this version (apply.ts): not asked for again
    const local = engine.drafts.has(kind, key) ? undefined : engine.units.get(kind, key);
    const wins = !local || arrivingOrder(engine, { at, v, l }, local) > 0;
    if (!local || (wins && local.h !== h)) { out.push(key); continue; }
    if (wins) engine.units.put(kind, key, { ...local, v, at, l }); // the same state under the version that wins: only the version moves
    engine.holes.delete(`${kind}/${key}`); // here, or a version at least as new is (apply.ts)
  }
  return out;
}
