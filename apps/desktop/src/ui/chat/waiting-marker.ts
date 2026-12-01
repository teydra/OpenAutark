// Chat-list projection of the Tasks page's "Waiting on you" cards. One card can touch several chats.
// Owns: resolving hidden message/task threads to their visible chat and rolling up hidden sub-chat markers.
// Never: decides what is a wait (waiting-cards.ts) or which children the list renders (ChatList.tsx).

import { isTaskThread, type ConversationSummary } from '../../shared/model/chat.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { awakeWaitingCards, type WaitingCard } from '../../shared/model/waiting-cards.ts';

type Chat = Pick<ConversationSummary, 'settings'>;

function rowFor(id: string | undefined, tasks: ReadonlyMap<string, Task>, chats: ReadonlyMap<string, Chat>): string | undefined {
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    if (isTaskThread(id)) {
      id = tasks.get(id)?.conversationId;
      continue;
    }
    const chat = chats.get(id);
    if (!chat) return undefined;
    if (!chat.settings.anchorId) return id;
    id = chat.settings.parentId;
  }
  return undefined;
}

export function waitingChatIds(cards: readonly WaitingCard[], tasks: ReadonlyMap<string, Task>, chats: ReadonlyMap<string, Chat>): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const card of awakeWaitingCards(cards)) for (const taskId of card.taskIds) {
    const row = rowFor(tasks.get(taskId)?.conversationId, tasks, chats);
    if (row) ids.add(row);
  }
  return ids;
}

/** A child that already has a visible row gets its own marker, not a second one on its parent. */
export function rowWaitsOnYou(ids: ReadonlySet<string>, chat: { id: string }, hidden: readonly { id: string }[]): boolean {
  return ids.has(chat.id) || hidden.some((child) => ids.has(child.id));
}
