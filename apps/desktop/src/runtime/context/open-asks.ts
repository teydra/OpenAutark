// The agent's open asks in this chat, under a person's new line (16.12.2026, research round 14 finding 2): a typed line
// closes an ask in code only as a direct reply to it (tasks/reply-answer.ts); a plain "the second one" left the card under
// "Needs you". So the turn names my open questions here, and I – not a text match – decide whether the line answers one.
// Owns: which asks it names and their one line each. Never: answers or closes an ask itself.

import type { RuntimeServices } from '../contracts.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

/** At most this many asks are named, the newest. */
const MAX_ASKS = 3;

/** One line per open ask of `agentId` anchored in this chat (its ask block or its line in the task's room); '' when none. */
export function openAsksNote(services: Pick<RuntimeServices, 'db'>, agentId: string, conversationId: string): string {
  let rows: Array<{ id: string; title: string }>;
  try {
    rows = services.db.all<{ id: string; title: string }>(
      `SELECT t.id, t.title FROM tasks t JOIN messages m ON m.id = t.message_id
        WHERE m.conversation_id = ? AND t.created_by = ? AND t.assignee_kind = 'human' AND t.status IN ('open', 'waiting')
          AND t.widget IS NOT NULL AND COALESCE(json_extract(t.widget, '$.type'), '') NOT IN ('timer', 'app')
        ORDER BY t.created_at DESC LIMIT ${MAX_ASKS}`,
      [conversationId, agentId],
    );
  } catch {
    return '';
  }
  return rows.map((row) => `(An open question of mine in this chat: "${excerpt(row.title, 120)}" (${row.id}) – if the line above answers it, I close it with tasks.update and that answer.)`).join('\n');
}
