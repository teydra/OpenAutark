// First sync counts history as read. While a moved agent waits for its hand-over, that looks just like
// the agent reading a line itself. Keep which steps were ours: neither PC's clock can tell them apart.
// Owns: local sequence ranges advanced by first sync. Never: deciding what the agent still needs to see.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';

/** agents/move-reads.ts stores an arrival under the agent id until the read marks have arrived. */
export const MARKS_NS = 'move.marks';
type Range = [number, number];
const prefix = (agentId: string) => `first:${JSON.stringify(agentId)}:`;

export function firstRanges(db: Db, agentId: string, chatId: string): Range[] {
  return new KvRepo(db).get<Range[]>(MARKS_NS, prefix(agentId) + chatId) ?? [];
}

export function clearFirstRanges(db: Db, agentId: string): void {
  new KvRepo(db).deletePrefix(MARKS_NS, prefix(agentId));
}

/** A hand-over can move the mark back. The next turn can then really read those lines. */
export function trimFirstRanges(db: Db, agentId: string, chatId: string, through: number): void {
  const ranges = firstRanges(db, agentId, chatId);
  const end = ranges.at(-1);
  if (!end || end[1] <= through) return;
  const kept = ranges.filter(([start]) => start <= through);
  const last = kept.at(-1);
  const key = prefix(agentId) + chatId;
  const kv = new KvRepo(db);
  if (last) {
    last[1] = Math.min(last[1], through);
    kv.set(MARKS_NS, key, kept, 0);
  } else kv.delete(MARKS_NS, key);
}

/** In the same sync transaction as the insert. Only a member caught up just before this line advances.
 * Usually no agent is waiting; even during a move a whole run of first-sync lines takes one pair. */
export function advanceFirstReads(db: Db, chatId: string, seq: number, at: number, skip = ''): void {
  const waiting = db.all<{ member_id: string }>(
    `SELECT m.member_id FROM members m JOIN kv k ON k.ns = ? AND k.key = m.member_id
      WHERE m.conversation_id = ? AND m.read_seq = ? AND m.member_id <> ?`, [MARKS_NS, chatId, seq - 1, skip]);
  db.run('UPDATE members SET read_seq = ? WHERE conversation_id = ? AND read_seq = ? AND member_id <> ?', [seq, chatId, seq - 1, skip]);
  for (const { member_id: agentId } of waiting) {
    const ranges = firstRanges(db, agentId, chatId);
    const last = ranges.at(-1);
    if (last && last[1] === seq - 1) last[1] = seq;
    else ranges.push([seq, seq]);
    new KvRepo(db).set(MARKS_NS, prefix(agentId) + chatId, ranges, at);
  }
}
