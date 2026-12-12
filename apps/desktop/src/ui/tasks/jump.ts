// Where a task opens, and the jump to one message. 04.12.2026 (owner: a task opens as the normal chat): `openTask(id)` is
// the one door every surface uses – list rows, waiting cards, chips, status lines, the calendar, toasts, the side pane –
// and shows #/tasks/<id>, the task's room as a chat (views.ts TaskChat; from anywhere a new history entry, from one task to
// another a replace). Back (closeTask) returns to where the person came from whenever an entry of ours stands behind it;
// only a cold start straight into a task falls back to the Tasks page. An open ask whose line stands in another chat opens that
// chat at its line instead; an ask or a part opens with its line in view (focusMessage). `jumpToMessage` only names the
// line and the chat: MessageList pages older lines in until it is there (bounded) – one copy of that, for every jump.
// Owns: openTask, closeTask, jumpToMessage, "Open in chat", the way back after a permission answer and which chats may open. Never: loads lines, copies tasks, or
// opens an anchor chat (the old To-do chat, the old Inbox) as a chat.

import type { SystemChat } from '../../shared/model/chat.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isAskTask } from '../blocks/ask.ts';
import { back, canGoBack, navigate, route } from '../lib/router.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { conversationMap, messagesFor, roomOf, shownConversationId } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { lineRoomOf } from './ask-strip-model.ts';
import { declining } from './page-state.ts';

/**
 * App-owned anchor chats that held task records before B-054 (the To-do chat, the task center's
 * Inbox): inert rows with old messages only (receipts, approval history); the person never opens
 * them as a chat – also after an event or a lookup put the hidden chat into the store.
 */
const ANCHOR_CHATS: ReadonlySet<SystemChat> = new Set<SystemChat>(['todo', 'inbox']);

/** True when the chat is visible to the human (no chat, hidden agent-only chats, the old To-do chat and Inbox cannot be opened). */
export function canOpenChat(conversationId: string | undefined): boolean {
  if (!conversationId) return false;
  const chat = conversationMap.value.get(conversationId);
  return chat !== undefined && !(chat.settings.system !== undefined && ANCHOR_CHATS.has(chat.settings.system));
}

/** Shows one message, flashed: the chat opens when another is on screen; MessageList pages back to it. */
export function jumpToMessage(conversationId: string, messageId: string): void {
  focusMessage.value = { conversationId, messageId };
  if (shownConversationId.peek() !== conversationId) navigate({ view: 'chat', id: conversationId });
}

/** "Open in chat" for a task: its anchor message, else just the chat. */
export function openTaskInChat(task: Pick<TaskView, 'conversationId' | 'messageId'>): void {
  const chatId = task.conversationId;
  if (!chatId || !canOpenChat(chatId)) return;
  if (task.messageId) jumpToMessage(chatId, task.messageId);
  else navigate({ view: 'chat', id: chatId });
}

/**
 * After the person answered a permission ask (its row notes the room that asked, tasks/approval-todo.ts): that room
 * opens, because the agent's answer arrives there (09.12.2026: a first-day user stayed on "Done · Allow once"). Nothing
 * for every other to-do, or when that room is on screen already (the card in the chat itself, chat/HeldStep.tsx). The
 * ask's own view (TodoWidget, drawn in TaskFacts/TaskStart) and its row on the Tasks page (TodoRow, 11.12.2026 task
 * 24.1.16: after "Allow once" there a tester stayed in Tasks, two taps from her chat) call this; Waiting on you and
 * Settings › Security stay where they are.
 */
export function openAskedIn(taskId: string): void {
  const room = taskViews.peek().get(taskId)?.ledger?.askedIn;
  if (!room || shownConversationId.peek() === room) return;
  if (taskViews.peek().has(room)) openTask(room);
  else if (canOpenChat(room)) navigate({ view: 'chat', id: room });
}

/** #/tasks/<id>: from anywhere else (a chat, the page, a link) a new entry, from one task to another a replace. */
function showTask(id: string): void {
  const current = route.peek();
  if (current.view !== 'tasks') { navigate({ view: 'tasks', task: id }); return; }
  if (current.task === id) return;
  navigate({ ...current, task: id }, { replace: !!current.task });
}

/** The line a task opens at in its room: an ask's own line, else a part's "Part: …" line once loaded; none for the rest. */
function lineOf(task: TaskView): { conversationId: string; messageId: string } | undefined {
  const room = roomOf(task);
  const part = room !== task.id;
  if ((part || isAskTask(task)) && task.messageId && lineRoomOf(task) === room) return { conversationId: room, messageId: task.messageId };
  if (!part) return undefined;
  const line = messagesFor(room).peek().find((message) => message.meta?.status?.details?.taskId === task.id && message.meta.status.text.startsWith('Part: '));
  return line ? { conversationId: room, messageId: line.id } : undefined;
}

/** Opens a task – the one door (see the header). */
export function openTask(id: string): void {
  const task = taskViews.peek().get(id);
  const elsewhere = task?.messageId && task.conversationId && task.conversationId !== roomOf(task) ? task.conversationId : undefined;
  // An open ask in another chat: that chat at its line – unless "Can't do…" opened it for the reason line (its start).
  if (task && elsewhere && isAskTask(task) && declining.peek() !== id && canOpenChat(elsewhere)) {
    jumpToMessage(elsewhere, task.messageId!);
    return;
  }
  showTask(id);
  const line = task ? lineOf(task) : undefined;
  if (line) focusMessage.value = line;
}

/**
 * Back from a task's chat – the one rule (Konrad 07.12.2026): to where the person came from (a chat, the page, a link,
 * the side pane) whenever an entry of ours stands behind it (router.ts canGoBack); only on a cold start straight into
 * the task the Tasks page in its place. The phone's Back (pwa/back.ts) closes a task the same way.
 */
export function closeTask(): void {
  const current = route.peek();
  if (current.view !== 'tasks' || !current.task) return;
  if (canGoBack()) back();
  else { const { task: _closed, ...rest } = current; navigate(rest, { replace: true }); }
}
