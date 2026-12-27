// The PC may still be scanning its files while it takes other lines. Never compare an incoming file with the old
// manifest: a save or a deletion while the app was closed would have no version yet. Keep only the keys, not the
// answer or its permissions. They are requested afresh in ordinary pages once the local versions are known.
// Owns: these batches, saved in the same transaction as the position. Never: reads a file or decides what wins.

import type { KvRepo } from '../../store/kv.ts';
import { POSITION_NS, type Position } from './position.ts';

/** Enqueue in page-sized batches outside the bounded retries; move one to the next ordinary request when there is room.
 * Returns whether a new request is due now. A full retry list already implies a further pull, with backoff. */
export function afterFiles(kv: KvRepo, peer: string, at: number, position: Position, held: Position['retry'], scanning: boolean, size: number): boolean {
  const key = (n: number) => `scan/${encodeURIComponent(peer)}/${n}`;
  let [head, tail] = position.scan ?? [0, 0];
  for (let i = 0; i < held.length; i += size) kv.set(POSITION_NS, key(tail++), held.slice(i, i + size), at);
  const ask = !scanning && head < tail && position.retry.length < size;
  if (ask) {
    const batch = kv.get<Position['retry']>(POSITION_NS, key(head)) ?? [];
    const room = size - position.retry.length;
    position.retry.push(...batch.slice(0, room));
    if (batch.length > room) kv.set(POSITION_NS, key(head), batch.slice(room), at);
    else kv.delete(POSITION_NS, key(head++));
  }
  if (head < tail) position.scan = [head, tail]; else delete position.scan;
  return ask;
}
