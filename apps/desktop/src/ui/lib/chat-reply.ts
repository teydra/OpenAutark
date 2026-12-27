// A direct or task room returned by the runtime, reconciled with the list already on screen.
// Owns: the handoff from a reply to the current address. Never: picks the room by its number alone after a move.
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { resolveChat } from './chat-target.ts';
import { conversations, upsertChat } from './store.ts';

/** A direct or task reply may already be out of date. Prefer its unique live row; do not
 * recreate the old number when it has moved, or navigate to the row that replaced it. */
export function roomFromReply(chat: ConversationSummary): string | undefined {
  if (chat.chatRef && conversations.peek().some((row) => row.chatRef === chat.chatRef && row.id !== chat.id)) {
    return resolveChat(chat.chatRef)?.conversationId;
  }
  if (upsertChat(chat).chatRef !== chat.chatRef) return undefined;
  return chat.chatRef ? resolveChat(chat.chatRef)?.conversationId : chat.id;
}
