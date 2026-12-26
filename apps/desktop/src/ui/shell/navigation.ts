// Small navigation actions shared by rail, palette and mobile tabs.
// Owns: "open chats" (last personal chat or the list) and remembering only chats of my own.
// Never: renders.

import { computed, effect } from '@preact/signals';
import { listSection } from '../chat/archive.ts';
import { isTaskRoom } from '../chat/threads.ts';
import { navigate } from '../lib/router.ts';
import { activeConversationId, conversationMap, isMobile } from '../lib/store.ts';

const LAST_KEY = 'wf.lastChat';

/** Check the live row both ways: it can arrive after the route, or cease to be mine while away. */
function personalChat(id: string | null): string | null {
  const chat = id && conversationMap.value.get(id);
  return chat && listSection(chat) === 'main' && !isTaskRoom(chat) ? chat.id : null;
}

export function rememberLastChat(): () => void {
  const personal = computed(() => personalChat(activeConversationId.value));
  return effect(() => {
    const id = personal.value;
    if (id) { try { localStorage.setItem(LAST_KEY, id); } catch { /* ignore */ } }
  });
}

export function lastChatId(): string | null {
  try { return personalChat(localStorage.getItem(LAST_KEY)); } catch { return null; }
}

/** Desktop: reopen the last personal chat. Phone: show the chat list. */
export function openChats(): void {
  const last = isMobile.value ? null : lastChatId();
  navigate(last ? { view: 'chat', id: last } : { view: 'chats' });
}
