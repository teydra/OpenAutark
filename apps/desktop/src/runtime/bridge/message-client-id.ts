// bridge 0.3.24 – a line a sender gave before this release: up to 0.3.23 a message got a random id and the sender's key
// went into the messages.client_id column; from 0.3.24 the key names the message itself (chat/message-repo.ts
// messageIdFor). A sender that repeats such a line across the update (a connector's resend, a phone's retry) still gets
// that row back instead of a second line (MessageRepo.sent). Point 30 of Einfach-Runde 2 (30.11.2026) first named this
// "rows from 0.3.20", but 0.3.21 to 0.3.23 – above the update floor – still write client_id, so it stays until it is due.
// Delete it with its call two releases after 0.3.24; the column itself (schema, the sync's skip list) goes with a migration.
// Owns: that one lookup. Never: writes client_id.

import type { Db } from '../db/database.ts';

/** The row a send with `clientId` stored in `conversationId` before 0.3.24 (its key in client_id), or undefined. */
export function sentBefore(db: Db, conversationId: string, clientId: string): Record<string, unknown> | undefined {
  return db.get<Record<string, unknown>>('SELECT * FROM messages WHERE conversation_id = ? AND client_id = ?', [conversationId, clientId]);
}
