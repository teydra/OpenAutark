// What the phone's local page (local-page.ts) makes its lists with: a chat's stored lines in their order, its open tasks counted,
// the chats most likely tapped next, and the turn a long work gives the page.
// Owns: these rules, which need nothing of a running page. Never: reads the store, holds a list, or puts one onto the page.

import type { Message } from '../../shared/model/chat.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isSending } from '../lib/chat-order.ts';
import { conversations } from '../lib/store.ts';
import { isOpenTask } from '../lib/task-map.ts';
import type { HeldRow } from './units.ts';

/** How long the page may be held at a stretch while the whole store is made ready. */
const SLICE_MS = 8;
/** The chats whose newest lines are fetched before a tap asks for them: about what a phone's list shows. */
const NEXT_CHATS = 12;

/** A line the first screen drew, with its row's stamp then. */
export interface ShownLine { line: Message; stamp: string }

/** Which version of a row this is. */
export const stampOf = (row: HeldRow): string => JSON.stringify([row.l, row.at, row.by, row.s.conversation_id, row.s.chat_ref]);

/** Awaited between two steps of a long work: gives the page its turn once the work has held it for SLICE_MS. */
export function turns(): () => Promise<void> | undefined {
  let since = performance.now();
  return () => (performance.now() - since < SLICE_MS ? undefined : new Promise((resolve) => { setTimeout(() => { since = performance.now(); resolve(); }, 0); }));
}

/** The chats at the top of the list, of those `shown`: one of them is most likely tapped next. */
export function likelyNext(shown: ReadonlySet<string>): string[] {
  return conversations.peek().filter((chat) => shown.has(chat.id) && !chat.task)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
    .slice(0, NEXT_CHATS).map((chat) => chat.id);
}

/** Per chat the number of its open top-level tasks. */
export function openTasksByChat(views: ReadonlyMap<string, TaskView>): Map<string, number> {
  const open = new Map<string, number>();
  for (const task of views.values()) if (!task.parentId && isOpenTask(task) && task.conversationId) open.set(task.conversationId, (open.get(task.conversationId) ?? 0) + 1);
  return open;
}

/**
 * A chat's stored lines in their order: the store's `rows`, and the lines `here` that somebody else than the first screen put (an
 * action's answer is no older than its row). `complete`: a line of the first screen the rows do not name is gone.
 */
export function mergedLines(here: readonly Message[] | undefined, rows: readonly Message[], shown: ReadonlyMap<string, ShownLine>, complete: boolean): Message[] {
  const byId = new Map(rows.map((line) => [line.id, line]));
  for (const line of here ?? []) {
    if (isSending(line)) continue; // it stands after them (chat-order.ts withSending)
    const first = shown.get(line.id)?.line === line;
    if (!first || (!complete && !byId.has(line.id))) byId.set(line.id, line);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}
