// Task rooms in the window (Quests 20.11.2026, owner: "pro einzelnen Task einen Chat …, also einen Verlauf"): a task's room is
// the conversation whose id is the task's (runtime/tasks/thread.ts; the runtime marks it: ConversationSummary.task – rebuild
// tasks P1, never the id's form); it opens as the task (#/tasks/<id>, tasks/TaskChat.tsx) and is in no chat list – isTaskRoom
// is the one check every list filter uses – but for "Team activity", which shows the rooms two or more agents write in
// (team-activity.ts, 26.12.2026); its unread lines are a dot on the task (hasThreadNews), not a count in the
// chat list. Rebuild tasks P6 (30.11.2026): message threads are gone;
// the threads that existed are plain sub-chats now, rows of the list like any other.
// 04.12.2026: a task opens as the normal chat – the room is drawn by chat/ChatView.tsx like any chat.
// Owns: what counts as a task's room in the lists, and which tasks' rooms hold news. Never: renders (tasks/TaskChat.tsx,
// chat/ChatView.tsx) or decides members (the runtime does).

import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { conversationMap } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';

/** A task's room – a chat-list row only as a feature's room (team-activity.ts isFeatureRoom). */
export const isTaskRoom = (chat: Pick<ConversationSummary, 'task'>): boolean => chat.task === true;

/** The tasks whose room had unread lines at the last (re)connect (chats.threadNews) – the store's summary rules once it holds the room. */
const newsAtConnect = signal<ReadonlySet<string>>(new Set());
let newsWatched = false;

function loadNews(): void {
  rpc.call('chats.threadNews').then((ids) => { newsAtConnect.value = new Set(ids); }, () => undefined); // a link without chats: no dots
}

/** Whether task `taskId`'s room holds lines the person has not read (the dot on the task). Reactive. */
export function hasThreadNews(taskId: string): boolean {
  if (!newsWatched) {
    newsWatched = true;
    rpc.onOpen(loadNews);
    if (rpc.status.peek() === 'open') loadNews();
  }
  const chat = conversationMap.value.get(taskId);
  return chat ? chat.unread > 0 : newsAtConnect.value.has(taskId);
}
