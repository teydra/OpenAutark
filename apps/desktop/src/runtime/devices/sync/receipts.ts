// What a linked PC confirmed of the rows sent to it (Einfach-Runde 2, point 8, 30.11.2026 – the first half of the
// identity plan's "the list is the receipt"; live 25.11.: 85 messages refused with "its chat is not here" and never sent
// again, 27.11.: the same batch of 27 rows sent 276 times, the link dying each time):
//  - its answer names the rows it could not take (`refused`: a message before its chat). Each is open again – its stamp
//    stored anew (stamps.ts), so the next catch-up sends it, after the chat that came meanwhile – at most REOPEN times
//    per process, then it is named once ("refused for good"). An older PC names none: everything counts as taken.
//  - every confirmed row is noted (key → what went), so a run that a broken link cut sends none of them again; the
//    notes hold for one cursor (a catch-up from another cursor starts empty).
//  - a failed call halves the next batch for that PC (down to one row), a confirmed one doubles it (up to BATCH); a
//    single row whose call broke the link twice in a row is named once (table, key) and left out for that PC until this
//    PC restarts or the row changes – the rest of the sync goes on instead of looping.
// Owns: that bookkeeping and how rows are cut into calls. Never: sends, moves a cursor, or logs a row's content.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../../contracts.ts';
import { selfId } from './home.ts';
import type { Item } from './rows.ts';
import { hashOf, type Stamps } from './stamps.ts';
import { compared, readRow, TABLE } from './tables.ts';

/** Characters of one call (the channel takes frames up to 8 MiB). */
export const MAX_CALL = 1_000_000;
/** The most rows of one call. */
export const BATCH = 200;
/** How often one state of a row is opened again after a refusal (each time it goes at the next catch-up). */
export const REOPEN = 3;

const keyOf = (item: Item) => `${item.t}/${item.id}`;
const digest = (json: string) => createHash('sha1').update(json).digest('base64');

export class Receipts {
  private readonly s: RuntimeServices;
  private readonly stamps: Pick<Stamps, 'get' | 'set'>;
  /** Per PC: the cursor the notes hold for, and key → digest of what it confirmed. */
  private readonly got = new Map<string, { since: number | undefined; keys: Map<string, string> }>();
  private readonly sizes = new Map<string, number>();
  /** `peer key@at` → how often that PC refused that state of the row. */
  private readonly refusals = new Map<string, number>();
  /** Per PC: the single row whose call broke the link last (`key@at`); twice in a row and it is held. */
  private readonly suspect = new Map<string, string>();
  /** `peer key@at` of the rows left out (they broke the link). */
  private readonly held = new Set<string>();
  /** The text of a row as batches() cut it (took() notes its digest without making it again). */
  private readonly json = new WeakMap<Item, string>();

  constructor(s: RuntimeServices, stamps: Pick<Stamps, 'get' | 'set'>) {
    this.s = s;
    this.stamps = stamps;
  }

  /** A catch-up of `peer` from `since` begins: notes made for another cursor go. */
  from(peer: string, since: number | undefined): void {
    const got = this.got.get(peer);
    if (!got || got.since !== since) this.got.set(peer, { since, keys: new Map() });
  }

  /** How many rows the next call to `peer` may carry. */
  size(peer: string): number { return this.sizes.get(peer) ?? BATCH; }

  /** `items` cut into calls for `peer` (≤ size rows, ≤ MAX_CALL characters), without what it confirmed or what is held. */
  batches(peer: string, items: readonly Item[]): Item[][] {
    const got = this.got.get(peer)?.keys;
    const max = this.size(peer);
    const out: Item[][] = [];
    let current: Item[] = [];
    let size = 0;
    for (const item of items) {
      const json = JSON.stringify(item);
      const noted = got?.get(keyOf(item));
      if ((noted !== undefined && noted === digest(json)) || this.held.has(`${peer} ${keyOf(item)}@${item.at}`)) continue;
      this.json.set(item, json);
      if (current.length && (current.length >= max || size + json.length > MAX_CALL)) { out.push(current); current = []; size = 0; }
      current.push(item);
      size += json.length;
    }
    if (current.length) out.push(current);
    return out;
  }

  /** `peer` answered `answer` to `batch`: what it refused is open again, the rest confirmed. Returns how many it refused. */
  took(peer: string, batch: readonly Item[], answer: unknown): number {
    const named = (answer as { refused?: unknown } | null | undefined)?.refused;
    const refused = new Set(Array.isArray(named) ? named.filter((key): key is string => typeof key === 'string') : []);
    let got = this.got.get(peer);
    if (!got) this.got.set(peer, (got = { since: Number.NaN, keys: new Map() })); // a live batch: void at the next catch-up
    let open = 0;
    for (const item of batch) {
      if (refused.has(keyOf(item))) { open++; this.reopen(peer, item); } else got.keys.set(keyOf(item), digest(this.json.get(item) ?? JSON.stringify(item)));
    }
    this.sizes.set(peer, Math.min(BATCH, this.size(peer) * 2));
    this.suspect.delete(peer);
    return open;
  }

  /** The call with `batch` to `peer` failed (`gone`: its link went with it): the next batch is half as big. */
  broke(peer: string, batch: readonly Item[], gone: boolean): void {
    if (!batch.length) return;
    this.sizes.set(peer, Math.max(1, Math.floor(Math.min(this.size(peer), batch.length) / 2)));
    if (batch.length !== 1 || !gone) return;
    const tag = `${keyOf(batch[0])}@${batch[0].at}`;
    if (this.suspect.get(peer) !== tag) { this.suspect.set(peer, tag); return; }
    this.suspect.delete(peer);
    this.held.add(`${peer} ${tag}`);
    this.s.log.warn('sync row breaks the link', { peer, table: batch[0].t, id: batch[0].id }); // once: it is left out from now on
  }

  /** A refused row's stamp stored anew (after the cursor again), unless it changed since or was refused REOPEN times. */
  private reopen(peer: string, item: Item): void {
    const key = keyOf(item);
    const tag = `${peer} ${key}@${item.at}`;
    const times = (this.refusals.get(tag) ?? 0) + 1;
    this.refusals.set(tag, times);
    if (times > REOPEN) {
      if (times === REOPEN + 1) this.s.log.warn('sync row refused for good', { peer, table: item.t, id: item.id });
      return;
    }
    // Stored a moment after now: the cursor of the run on its way (its start, at most now) never passes it.
    const after = this.s.clock.now() + 1;
    const stamp = this.stamps.get(key);
    if (stamp) { if (stamp.at === item.at) this.stamps.set(key, stamp, after); return; } // a newer state is owed anyway
    const table = TABLE.get(item.t);
    const row = table && readRow(this.s, table, item.id, selfId(this.s.db));
    if (table && row) this.stamps.set(key, { at: 0, h: hashOf(compared(table, row)) }, after); // one that never travelled: stamped as it went
  }
}
