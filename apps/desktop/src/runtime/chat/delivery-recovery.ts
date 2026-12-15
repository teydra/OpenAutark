// Owns: the `pending_deliveries` ledger - writing a line's pending id and handing unsettled ids back after a restart.
// A text line and its pending id commit together. Delivery consumes the id with the routing decision, never the line.
// Only fresh messages the PC is responsible for enter here, not updates or mirrored copies from another PC of mine.
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';

export function queueDelivery(db: Db, id: string, scopedAt?: number): void {
  // Judge a backlog line's age on arrival. It must not expire if the PC crashes before routing it.
  const cutoff = scopedAt === undefined ? null : scopedAt - 3 * 86_400_000;
  db.run(`INSERT INTO pending_deliveries(message_id, scoped)
          SELECT id, ? IS NOT NULL FROM messages WHERE id=? AND kind='text' AND state!='streaming'
          AND (? IS NULL OR (author_kind='human' AND silent=0 AND created_at>=?))`, [cutoff, id, cutoff, cutoff]);
}

/** A company line on a member's PC is a backlog candidate until the whole batch (including read marks) lands.
 * Admit only the newest unanswered human line. A crash before admission repeats this check, not a scan of all chats.
 * Read just ids from the last page, never 50 complete messages per arriving line. */
export function deliveryMessage(s: Pick<RuntimeServices, 'db' | 'chats'>, id: string, scoped: boolean): Message | undefined {
  if (scoped) {
    const admitted = s.db.run(`UPDATE pending_deliveries SET scoped=0 WHERE message_id=? AND scoped=1 AND EXISTS (
      SELECT 1 FROM messages m WHERE m.id=pending_deliveries.message_id
        AND (SELECT MAX(read_seq) FROM members WHERE conversation_id=m.conversation_id AND kind='agent' AND left_at IS NULL) < m.seq
        AND m.id = (
          SELECT id FROM (SELECT id, kind, silent, state, seq FROM messages WHERE conversation_id=m.conversation_id ORDER BY seq DESC LIMIT 50)
          WHERE kind='text' AND silent=0 AND state!='streaming' ORDER BY seq DESC LIMIT 1
        )
    )`, [id]);
    if (!admitted.changes) {
      s.db.run('DELETE FROM pending_deliveries WHERE message_id=? AND scoped=1', [id]);
      return;
    }
  }
  return s.chats.message(id);
}
