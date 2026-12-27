// Live batches (chats.loaded) and snapshots (loadAll) bring the same summaries. Their last lines go into
// the chats' lists once; a newer edit or a different chat under the same number wins over a late snapshot.
// Owns: storing those previews and asking for gaps. Never: changes a chat's identity or chooses which chats to show.

import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import { behind, messages, putMessage, refreshSoon } from './chat-lines.ts';
import { conversationMap } from './chat-map.ts';

/** The most chats one (re)connect, or one chats.loaded, refreshes; the others refresh when opened or when their next line comes. */
const CATCH_UP_MAX = 20;

/** What the PC said before, said again. */
export const same = (held: unknown, next: unknown): boolean => JSON.stringify(held) === JSON.stringify(next);

/** A summary carries the line that gives the row its time and any quiet message after it (newestNote). */
function previewLines(chat: ConversationSummary): Message[] {
  return [chat.last, chat.note].filter((line): line is Message => line?.conversationId === chat.id);
}

/** A single summary, often a repeat of one in the batch: don't redraw its lines twice. */
export function putPreview(chat: ConversationSummary, refresh: boolean): void {
  for (const line of previewLines(chat)) {
    const held = messages.get(chat.id)?.peek().find((entry) => entry.id === line.id);
    if (!same(held, line)) putMessage(line, true, refresh && !held);
  }
}

/** Each chat's previews go into its list; lists lacking them catch up, newest first, at most CATCH_UP_MAX. */
export function putNewest(chats: readonly ConversationSummary[], changed?: ReadonlyMap<string, string | undefined>): void {
  let caught = 0;
  for (const chat of chats.filter((one) => one.last ?? one.note).sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0))) {
    const held = conversationMap.peek().get(chat.id);
    if (!held || held.chatRef !== chat.chatRef) continue;
    if (changed?.has(chat.id) && changed.get(chat.id) === chat.chatRef) continue;
    const lines = previewLines(chat);
    if (!lines.length) continue;
    const list = messages.get(chat.id)?.peek(), missing = !!list && behind(list, lines[lines.length - 1]);
    for (const line of lines) putMessage(line, true, false);
    if (missing && caught < CATCH_UP_MAX) { refreshSoon(chat.id); caught += 1; }
  }
}
