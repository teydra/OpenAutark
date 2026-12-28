// The page's one chat index. Both the store and page readers need the current parent without importing each other.
// Also who is told when a chat is gone for this window (store.ts removeChat).
// Owns: the summary signals and those listeners only. Never: loads pages or guesses identity from a line's send metadata.

import { computed, signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';

export const conversations = signal<ConversationSummary[]>([]);
export const conversationMap = computed(() => new Map(conversations.value.map((chat) => [chat.id, chat])));

export function currentRef(id: string): string | undefined {
  return conversationMap.peek().get(id)?.chatRef;
}

const removedListeners = new Set<(id: string) => void>();

/** Told when a chat leaves this window's list for good (removed from it, or deleted): what runs for it here ends. */
export function onChatRemoved(listener: (id: string) => void): () => void {
  removedListeners.add(listener);
  return () => { removedListeners.delete(listener); };
}

export function chatRemoved(id: string): void {
  for (const listener of removedListeners) listener(id);
}
