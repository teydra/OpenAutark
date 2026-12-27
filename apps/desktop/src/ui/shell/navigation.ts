// Small navigation actions shared by rail, palette and mobile tabs.
// Owns: "open chats" (last personal chat or the list), remembering only chats of my own and when to fold Team activity.
// Never: renders.

import { computed, effect, signal } from '@preact/signals';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { listSection } from '../chat/archive.ts';
import { isTaskRoom } from '../chat/threads.ts';
import { navigate, route } from '../lib/router.ts';
import { session } from '../lib/session.ts';
import { activeConversationId, conversationMap, isMobile, shownConversationId } from '../lib/store.ts';

const LAST_KEY = 'wf.lastChat';

// Manual choices live in this window, above the phone's switch between list and chat. Search only reveals rows.
export const teamFolds = { team: signal(false), direct: signal(false) };

function closeTeam(): void {
  teamFolds.team.value = false;
  teamFolds.direct.value = false;
}

/** Check the live row both ways: it can arrive after the route, or cease to be mine while away. */
function personalChat(id: string | null): string | null {
  const chat = id && conversationMap.value.get(id);
  return chat && listSection(chat) === 'main' && !isTaskRoom(chat) ? chat.id : null;
}

export function rememberLastChat(): () => void {
  const personal = computed(() => personalChat(activeConversationId.value));
  const stopLast = effect(() => {
    const id = personal.value;
    if (id) { try { localStorage.setItem(LAST_KEY, id); } catch { /* ignore */ } }
  });
  // The unfiltered row can arrive late. Track the route object so clicking the same chat counts,
  // but a preview update while browsing the team from my chat does not close it again.
  const ownRoute = computed(() => {
    const id = shownConversationId.value;
    const chat = id && conversationMap.value.get(id);
    return chat && listSection(chat) && chatSection(chat) === 'main' ? route.value : null;
  });
  const stopRoute = ownRoute.subscribe((at) => { if (at) closeTeam(); });
  const viewer = computed(() => session.value?.person?.id ?? session.value?.kind);
  const stopViewer = viewer.subscribe(closeTeam);
  return () => { stopLast(); stopRoute(); stopViewer(); };
}

export function lastChatId(): string | null {
  try { return personalChat(localStorage.getItem(LAST_KEY)); } catch { return null; }
}

/** Desktop: reopen the last personal chat. Phone: show the chat list. */
export function openChats(): void {
  const last = isMobile.value ? null : lastChatId();
  navigate(last ? { view: 'chat', id: last } : { view: 'chats' });
}
