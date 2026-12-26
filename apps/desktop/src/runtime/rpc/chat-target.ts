// A number can change while a line waits on a phone, or during an upload.
// Owns: checking an expected identity at the point of use. Never: grants access or redirects a write.
import { WorkforceError } from '../../shared/errors.ts';
import type { EventName } from '../../shared/api/events.ts';
import type { RuntimeServices } from '../contracts.ts';

/** Stamp a line once, while this PC forwards the event, not when another window receives it. */
export function chatEvent(s: Pick<RuntimeServices, 'db'>, event: EventName, data: unknown): unknown {
  if (event !== 'message.created' && event !== 'message.updated' && event !== 'message.removed') return data;
  const line = data as { id: string; conversationId: string; chatRef?: string };
  if (line.chatRef || !line.conversationId || !line.id) return data;
  const sql = event === 'message.removed'
    ? 'SELECT chat_ref FROM conversations WHERE id = ?'
    : 'SELECT c.chat_ref FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.id = ? AND m.id = ?';
  const chatRef = s.db.get<{ chat_ref: string }>(sql, event === 'message.removed' ? [line.conversationId] : [line.conversationId, line.id])?.chat_ref;
  return chatRef ? { ...line, chatRef } : data;
}

/** Older, unbound callers keep their contract. A bound caller must refresh its view and retry, not discard its work. */
export function checkChatTarget(s: Pick<RuntimeServices, 'chats'>, conversationId: string, chatRef: unknown): void {
  if (chatRef === undefined) return;
  if (typeof chatRef !== 'string' || !chatRef || !conversationId || s.chats.get(conversationId)?.chatRef !== chatRef) {
    throw new WorkforceError('unavailable', 'Waiting for the chat list to refresh.');
  }
}
