// Open on a status-line toast (26.12.2026): a message leads to the person's own chat, never a peek into
// Team activity or a colleague's chat. A notice may outlive membership, or beat the chat's summary here.
// A to-do has its own door even if its source chat is no longer ours. Voice and call buttons are separate.
// A meeting's reminder opens the meeting screen: a company meeting for everyone, an invite-only one for the invited.
// Owns: the toast's Open action, and whether a notice of Windows may open its chat. Never: filters delivery, opens an unrelated chat or changes read access.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { onForYouList } from '../../shared/model/todo-later.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { appAddress, navigate, route, type Route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { session } from '../lib/session.ts';
import { conversationMap, ensureConversation, roomOf } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { dismissToast, pushToast, toastError, toasts, type Toast } from '../lib/toasts.ts';
import { openTask } from '../tasks/jump.ts';

/** Except in a read-only view of another CEO's chat, "human" is this window's viewer (people/perspective.ts). */
function viewerIn(chat: ConversationSummary): boolean {
  return !chat.readOnly && chat.members.some((member) => member.memberId === HUMAN_ID && member.kind === 'human' && member.leftAt === undefined);
}

/** A chat of the viewer's own, also one that is hidden from the list. */
function ownChat(chat: ConversationSummary): boolean {
  return !chat.settings.system && viewerIn(chat);
}

/**
 * May a click on a notice of Windows open this chat (boot/desktop.ts)? It can lie there after the person left, and it
 * carries no more than an id: a task's room opens as that task, an app chat or a meeting has its own door, and a chat
 * nobody here knows yet opens as it always did. Only a plain chat the viewer is not in stays shut.
 */
export async function noticeOpens(id: string): Promise<boolean> {
  const chat = conversationMap.peek().get(id) ?? await ensureConversation(id).catch(() => undefined);
  return !chat || chat.task === true || chatSection(chat) === 'system' || viewerIn(chat);
}

/** A later CEO can be invited by their own person id, not the shared human row. Only the runtime
 * knows which seat is ours. An active person makes the button possible; chats.get decides at the click. */
function meetingButton(chat: ConversationSummary): boolean {
  return !chat.readOnly && isMeeting(chat.settings) && (!isRestricted(chat.settings) ||
    chat.members.some((m) => m.kind === 'human' && m.leftAt === undefined));
}

/** The Windows notice and the in-app reminder use the same check. Ignore a late answer after navigation or removal. */
export async function openMeetingNotice(id: string, current = () => true): Promise<void> {
  const viewer = session.peek(), here = route.peek(), held = conversationMap.peek().get(id);
  const chat = await (held && isRestricted(held.settings) ? rpc.call('chats.get', { id }) : ensureConversation(id))
    .catch(() => undefined);
  if (!current() || session.peek() !== viewer || route.peek() !== here) return;
  const live = conversationMap.peek().get(id);
  if (chat && chat.id === id && live && live.chatRef === chat.chatRef && (!held || held.chatRef === live.chatRef)
    && meetingButton(live) && meetingButton(chat)) {
    navigate({ view: 'meeting', chat: id });
    return;
  }
  navigate({ view: 'calls' });
  pushToast({ title: 'This meeting is no longer open to you' });
}

function destination(toast: Toast): Route | undefined {
  if (toast.conversationId) return { view: 'chat', id: toast.conversationId };
  if (toast.taskId) return { view: 'tasks', task: toast.taskId };
  try { return toast.route ? appAddress(toast.route) : undefined; }
  catch { return undefined; } // a malformed address must not take away the other notices
}

/** A task opens a chat too. A personal part opens its own room, an agent's its parent's, never its old thread. If the task
 * hasn't arrived we can't tell which room that is: offer the list, not a guess at a thread. */
function taskDestination(id: string): Route | undefined {
  const task = taskViews.value.get(id);
  const room = conversationMap.value.get(task ? roomOf(task) : id);
  if (!task) return room && !ownChat(room) ? undefined : { view: 'tasks' };
  // Being assigned a part does not make its parent a personal chat. Only use
  // the assignment when there is no room summary yet (e.g. a new to-do).
  const personal = room ? room.task && ownChat(room) : onForYouList(task);
  return personal ? { view: 'tasks', task: id } : undefined;
}

/** Reactive while the notice shows; check again at the click, not just when drawing the button. */
export function toastOpen(toast: Toast): (() => Promise<void>) | undefined {
  const target = destination(toast);
  if (!target) return undefined;
  const id = target.view === 'chat' ? target.id : target.view === 'meeting' ? target.chat
    : target.view === 'calls' ? target.chat ?? target.settings : undefined;
  const taskId = target.view === 'tasks' ? target.task : toast.taskId;
  const viewer = session.value;
  const current = () => viewer === session.peek() && toasts.peek().includes(toast);
  if (target.view === 'meeting') {
    const known = conversationMap.value.get(target.chat);
    if (known && !meetingButton(known)) return undefined;
    return async () => {
      if (!current()) return;
      await openMeetingNotice(target.chat, current);
      if (current()) dismissToast(toast.id);
    };
  }
  const resolve = (chat?: ConversationSummary): Route | undefined => {
    if (chat && ownChat(chat)) return chat.task ? taskDestination(chat.id) : target;
    if (taskId) return taskDestination(taskId);
    return id ? undefined : target;
  };
  const shown = id ? conversationMap.value.get(id) : undefined;
  const lookup = id && !shown && !taskId;
  if (!lookup && !resolve(shown)) return undefined;

  return async () => {
    if (!current()) return; // replaced, dismissed or another viewer
    let chat = id ? conversationMap.peek().get(id) : undefined;
    if (id && lookup && !chat) {
      // Only a missing summary without a to-do needs a lookup. Don't jump after the person went elsewhere.
      const here = route.peek();
      try { chat = await ensureConversation(id); }
      catch (error) { if (current()) toastError(error, 'Could not open the chat'); return; }
      if (route.peek() !== here || !current()) return;
      if (conversationMap.peek().get(id) !== chat) chat = undefined; // never open a replacement under the same id
    }
    const next = resolve(chat);
    if (!next) {
      dismissToast(toast.id);
      pushToast({ title: 'This chat is no longer available to open here' });
      return;
    }
    if (next.view === 'tasks' && next.task) {
      if (target.view === 'tasks' && !toast.taskId) navigate(target); // keep a link's date and owner
      else openTask(next.task);
    } else navigate(next);
    dismissToast(toast.id);
  };
}
