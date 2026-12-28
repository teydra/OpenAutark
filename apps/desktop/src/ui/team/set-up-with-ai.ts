// "Set up with AI" for things that have no screen of their own (connect an app or a calendar, a model for a use): the
// Manager's 1:1 chat opens with a prepared request in its composer – the person adds the missing detail and sends it.
// Owns: the hand-off and the request texts. Never: makes the change (the AI does, with its tools) or sends anything.

import { managerAgent } from '../../shared/text/manager-chat.ts';
import { draftFor, updateDraft } from '../chat/composer/draft.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { agents } from '../lib/store.ts';
import { roomFromReply } from '../lib/chat-reply.ts';
import { pushToast, toastError } from '../lib/toasts.ts';

/** The request under whatever the person had already typed there (a draft is never overwritten). */
export function withRequest(existing: string, request: string): string {
  return existing.trim() ? `${existing.trimEnd()}\n${request}` : request;
}

/** Opens the Manager's 1:1 with `request` in its composer. */
export async function setUpWithAi(request: string): Promise<void> {
  const manager = managerAgent(agents.value);
  if (!manager) { pushToast({ title: 'No Manager yet', body: 'Hire a Manager first, then ask it to set this up.' }); return; }
  try {
    const chat = await rpc.call('chats.direct', { memberId: manager.id });
    const id = roomFromReply(chat);
    if (!id) throw new Error('The chat changed. Open the Manager’s chat again.');
    updateDraft(id, { text: withRequest(draftFor(id).peek().text, request) });
    go.chat(id);
  } catch (error) {
    toastError(error, 'Could not open the chat');
  }
}
