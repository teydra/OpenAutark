// A file arriving before the scan could overwrite a save that has no version yet. Keep the keys in batches
// with the ordinary position; once the local versions are known, ask the sender for each batch afresh.
// Keep removals too: once we acknowledge a page, the sender may prune a removal older than a month.
// Owns: the waiting list and a missing removal. Never: file bytes, permissions or what wins (apply.ts).

import type { KvRepo } from '../../store/kv.ts';
import type { Wire } from './kinds/kind.ts';
import { POSITION_NS, type Position } from './position.ts';
import { sameWho, type Page, type Who } from './serve.ts';

export interface Batch { keys: Position['retry']; removed: Wire[]; epoch: string; who: Who; moved: string }
const key = (peer: string, n: number) => `scan/${encodeURIComponent(peer)}/${n}`;

/** One ordinary turn for a batch, even when a full page of permanent failures waits. */
export function scanBatch(kv: KvRepo, peer: string, position: Position, size: number): Batch | undefined {
  if (!position.scan) return;
  const batch = kv.get<Batch>(POSITION_NS, key(peer, position.scan[0]));
  if (!batch) throw new Error('missing batch of files held for the scan');
  const keys = batch.keys.slice(0, size);
  return { ...batch, keys, removed: batch.removed.filter((row) => keys.some(([k, id]) => row.k === k && row.id === id)) };
}

/** A fresh row, an unreadable one or the continuation of a memory note supersedes an old removal.
 * Never take a saved removal across a change of identity or list. As for every fresh row, apply
 * checks current access, the version and whether the file changed on disk. */
export function withRemovals(page: Page, batch: Batch | undefined, moved: string): Wire[] {
  if (!batch?.removed.length || page.epoch !== batch.epoch || moved !== batch.moved || !sameWho(batch.who, page.who)) return page.rows;
  const seen = new Set(page.rows.map((row) => row?.k + '/' + row?.id));
  for (const pair of Array.isArray(page.skipped) ? page.skipped : []) {
    if (!Array.isArray(pair)) continue;
    const [kind, id] = pair.map(String);
    if (kind === 'memory-links') seen.add('file/' + id.slice(id.indexOf(':data:') + 1));
    else seen.add(kind + '/' + id);
  }
  return [...page.rows, ...batch.removed.filter((row) => !seen.has(row.k + '/' + row.id))];
}

/** In the transaction that advances the ordinary position. */
export function saveScan(kv: KvRepo, peer: string, at: number, position: Position, page: Page, size: number,
  held: Wire[], batch: Batch | undefined, moved: string): void {
  let [head, tail] = position.scan ?? [0, 0];
  if (batch) {
    const saved = kv.get<Batch>(POSITION_NS, key(peer, head))!;
    if (saved.keys.length <= size) kv.delete(POSITION_NS, key(peer, head++));
    else kv.set(POSITION_NS, key(peer, head), { ...saved, keys: saved.keys.slice(size) }, at);
  }
  for (let i = 0; i < held.length; i += size) {
    const rows = held.slice(i, i + size);
    kv.set(POSITION_NS, key(peer, tail++), {
      keys: rows.map((row) => [row.k, row.id]), removed: rows.filter((row) => row.s === null || (row.k === 'home' && row.s?.sha === '')),
      epoch: page.epoch, who: page.who, moved,
    } satisfies Batch, at);
  }
  if (head < tail) position.scan = [head, tail]; else delete position.scan;
}
