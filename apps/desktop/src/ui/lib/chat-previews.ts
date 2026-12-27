// Live batches (chats.loaded) and snapshots (loadAll) bring the same summaries. Their last lines go into
// the chats' lists once; a newer edit or a different chat under the same number wins over a late snapshot.
// Owns: storing those previews and asking for gaps. Never: changes a chat's identity or chooses which chats to show.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { behind, messages, putMessage, refreshSoon } from './chat-lines.ts';
import { conversationMap } from './chat-map.ts';

/** The most chats one (re)connect, or one chats.loaded, refreshes; the others refresh when opened or when their next line comes. */
const CATCH_UP_MAX = 20;

/** What the PC said before, said again. */
export const same = (held: unknown, next: unknown): boolean => JSON.stringify(held) === JSON.stringify(next);

/** Each chat's `last` goes into its list; lists lacking it catch up, newest first, at most CATCH_UP_MAX. */
export function putNewest(chats: readonly ConversationSummary[], changed?: ReadonlyMap<string, string | undefined>): void {
  let caught = 0;
  for (const chat of chats.filter((one) => one.last).sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0))) {
    const held = conversationMap.peek().get(chat.id);
    if (!held || held.chatRef !== chat.chatRef || chat.last?.conversationId !== chat.id) continue;
    if (changed?.has(chat.id) && changed.get(chat.id) === chat.chatRef) continue;
    const last = chat.last, list = messages.get(chat.id)?.peek(), missing = !!list && behind(list, last);
    putMessage(last, true, false);
    if (missing && caught < CATCH_UP_MAX) { refreshSoon(chat.id); caught += 1; }
  }
}
