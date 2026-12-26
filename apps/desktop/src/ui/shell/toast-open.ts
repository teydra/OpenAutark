// Open on a status-line toast (26.12.2026): a message leads to the person's own chat, never a peek into
// Team activity or a colleague's chat. A notice may outlive membership, or beat the chat's summary here.
// A to-do has its own door even if its source chat is no longer ours. Voice and call buttons are separate.
// Owns: the toast's Open action. Never: filters delivery, opens an unrelated chat or changes read access.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { appAddress, navigate, route, type Route } from '../lib/router.ts';
import { session } from '../lib/session.ts';
import { conversationMap, ensureConversation } from '../lib/store.ts';
import { dismissToast, pushToast, toastError, toasts, type Toast } from '../lib/toasts.ts';
import { openTask } from '../tasks/jump.ts';

/** Except in a read-only view of another CEO's chat, "human" is this window's viewer (people/perspective.ts). */
function ownChat(chat: ConversationSummary): boolean {
  return !chat.readOnly && !chat.settings.system && !chat.settings.hiddenFromList
    && chat.members.some((member) => member.memberId === HUMAN_ID && member.kind === 'human' && member.leftAt === undefined);
}

function destination(toast: Toast): Route | undefined {
  if (toast.conversationId) return { view: 'chat', id: toast.conversationId };
  if (toast.taskId) return { view: 'tasks', task: toast.taskId };
  try { return toast.route ? appAddress(toast.route) : undefined; }
  catch { return undefined; } // a malformed address must not take away the other notices
}

/** Reactive while the notice shows; check again at the click, not just when drawing the button. */
export function toastOpen(toast: Toast): (() => Promise<void>) | undefined {
  const target = destination(toast);
  if (!target) return undefined;
  const id = target.view === 'chat' ? target.id : target.view === 'meeting' ? target.chat
    : target.view === 'calls' ? target.chat ?? target.settings : undefined;
  const viewer = session.value;
  const current = () => viewer === session.peek() && toasts.peek().includes(toast);
  const shown = id && conversationMap.value.get(id);
  if (shown && !ownChat(shown) && !toast.taskId) return undefined;

  return async () => {
    if (!current()) return; // replaced, dismissed or another viewer
    if (id) {
      // Only a missing summary without a to-do needs a lookup. Don't jump after the person went elsewhere.
      const here = route.peek();
      let chat = conversationMap.peek().get(id);
      if (!shown && !toast.taskId && !chat) {
        try { chat = await ensureConversation(id); }
        catch (error) { if (current()) toastError(error, 'Could not open the chat'); return; }
        if (route.peek() !== here || !current()) return;
        if (conversationMap.peek().get(id) !== chat) chat = undefined; // never open a replacement under the same id
      }
      if (chat && ownChat(chat)) {
        if (chat.task) openTask(chat.id);
        else navigate(target);
      } else if (toast.taskId) openTask(toast.taskId);
      else {
        dismissToast(toast.id);
        pushToast({ title: 'This chat is no longer available to open here' });
        return;
      }
    } else if (toast.taskId) openTask(toast.taskId);
    else navigate(target);
    dismissToast(toast.id);
  };
}
