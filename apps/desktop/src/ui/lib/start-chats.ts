// Which chats' newest lines a phone asks first at its start (FCMX0UP4 change 1, 30.11.2026: "the last messages must be
// right there on the phone"; asked by store.loadAll): the chat opened last (wf.lastChat – the one "recently opened" chat
// the device keeps anyway, nothing more is stored for this), then the chats of the list with the latest activity.
// Owns: that choice and the last chat's key. Never: asks the PC, writes storage or reads any signal.

import { isTaskThread } from '../../shared/model/chat.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';

/** localStorage: the chat opened last (written by shell/navigation.ts). */
export const LAST_CHAT_KEY = 'wf.lastChat';
/** How many chats a start asks for. */
const START_CHATS = 10;

export function storedLastChat(): string | null {
  try { return localStorage.getItem(LAST_CHAT_KEY); } catch { return null; }
}

/**
 * At most START_CHATS chats of the person's list that have lines: `last` first when the list has it, then by latest
 * activity. Left out: the `open` chat (its view asks for it), threads, agents' rooms, system and archived chats.
 */
export function startChats(chats: readonly ConversationSummary[], { last, open }: { last: string | null; open: string | null }): ConversationSummary[] {
  const rank = (chat: ConversationSummary): number => (chat.id === last ? Number.MAX_SAFE_INTEGER : chat.lastMessageAt ?? chat.createdAt);
  return chats
    .filter((chat) => chat.id !== open && chat.lastSeq > 0 && chat.archivedAt === undefined
      && !chat.settings.anchorId && !isTaskThread(chat.id) && chatSection(chat) === 'main')
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, START_CHATS);
}
