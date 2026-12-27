// A file arriving before the scan could overwrite a save that has no version yet. Keep the keys in batches
// with the ordinary position; once the local versions are known, ask the sender for each batch afresh.
// Keep removals too: once we acknowledge a page, the sender may prune a removal older than a month.
// Owns: the waiting list and a missing removal. Never: file bytes, permissions or what wins (apply.ts).

import type { KvRepo } from '../../store/kv.ts';
import type { Wire } from './kinds/kind.ts';
import { POSITION_NS, type Position } from './position.ts';
import { sameWho, type Page, type Who } from './serve.ts';

type Keys = Position['retry'];
interface Removal { row: Wire; epoch: string; who: Who; moved: string }
const key = (peer: string, n: number) => `scan/${encodeURIComponent(peer)}/${n}`;
const removal = (peer: string, kind: string, id: string) => `removal/${encodeURIComponent(peer)}/${kind}/${id}`;

/** One ordinary turn for a batch, even when a full page of permanent failures waits. */
export function scanBatch(kv: KvRepo, peer: string, position: Position, size: number): Keys | undefined {
  if (!position.scan) return;
  const keys = kv.get<Keys>(POSITION_NS, key(peer, position.scan[0]));
  if (!keys) throw new Error('missing batch of files held for the scan');
  return keys.slice(0, size);
}

/** A fresh row, an unreadable one or the continuation of a memory note supersedes an old removal.
 * Never take a saved removal across a change of identity or list. As for every fresh row, apply
 * checks current access, the version and whether the file changed on disk. */
export function afterFiles(kv: KvRepo, peer: string, page: Page, moved: string, asked: Keys, batch: boolean) {
  const rows = [...page.rows];
  const clear = new Set<string>();
  const seen = new Set(rows.map((row) => row?.k + '/' + row?.id));
  for (const pair of Array.isArray(page.skipped) ? page.skipped : []) {
    if (!Array.isArray(pair)) continue;
    const [kind, id] = pair.map(String);
    if (kind === 'memory-links') seen.add('file/' + id.slice(id.indexOf(':data:') + 1));
    else seen.add(kind + '/' + id);
  }
  for (const [kind, id] of asked) {
    if (kind !== 'file' && kind !== 'home') continue;
    const name = removal(peer, kind, id);
    const saved = kv.get<Removal>(POSITION_NS, name);
    if (!saved) continue;
    clear.add(name);
    if (seen.has(kind + '/' + id) || page.epoch !== saved.epoch || moved !== saved.moved || !sameWho(saved.who, page.who)) continue;
    rows.push(saved.row);
  }

  // In the same transaction as the position. A failed removal moves to ordinary retries, so a
  // locked file neither loses its removal on restart nor keeps the scan queue running forever.
  function save(position: Position, at: number, size: number, held: Wire[], failed: Keys): void {
    let [head, tail] = position.scan ?? [0, 0];
    if (batch) {
      const saved = kv.get<Keys>(POSITION_NS, key(peer, head))!;
      if (saved.length <= size) kv.delete(POSITION_NS, key(peer, head++));
      else kv.set(POSITION_NS, key(peer, head), saved.slice(size), at);
    }
    for (let i = 0; i < held.length; i += size) {
      kv.set(POSITION_NS, key(peer, tail++), held.slice(i, i + size).map((row) => [row.k, row.id]), at);
    }
    if (head < tail) position.scan = [head, tail]; else delete position.scan;
    for (const name of clear) kv.delete(POSITION_NS, name);
    const pending = new Set([...held.map((row) => row.k + '/' + row.id), ...failed.map(([k, id]) => k + '/' + id)]);
    for (const row of rows) {
      if (row?.k !== 'file' && row?.k !== 'home') continue;
      const name = removal(peer, row.k, row.id);
      if (pending.has(row.k + '/' + row.id) && (row.s === null || (row.k === 'home' && row.s?.sha === ''))) {
        kv.set(POSITION_NS, name, { row, epoch: page.epoch, who: page.who, moved } satisfies Removal, at);
      } else if (!clear.has(name) && kv.has(POSITION_NS, name)) kv.delete(POSITION_NS, name);
    }
  }
  return { rows, batch, save };
}

export type FilePage = ReturnType<typeof afterFiles>;
