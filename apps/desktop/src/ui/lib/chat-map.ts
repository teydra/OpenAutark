// The page's one chat index. Both the store and page readers need the current parent without importing each other.
// Owns: the summary signals only. Never: loads pages or guesses identity from a line's send metadata.

import { computed, signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';

export const conversations = signal<ConversationSummary[]>([]);
export const conversationMap = computed(() => new Map(conversations.value.map((chat) => [chat.id, chat])));

export function currentRef(id: string): string | undefined {
  return conversationMap.peek().get(id)?.chatRef;
}
