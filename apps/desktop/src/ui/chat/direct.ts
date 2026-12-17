// "Message" and Profile use the same default 1:1. Only offer Message when this session
// can resolve the direct chat; never substitute a new topic or group.
// Owns: opening that chat from the UI. Never: names or creates chats itself (the runtime does).

import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { type ChatPanel, setChatPanel } from '../lib/shell-state.ts';
import { can } from '../lib/session.ts';
import { upsertChat } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';

/** True when this connection opens the default 1:1 with a member directly. */
export function directReachable(): boolean {
  return can('chats.direct');
}

/** Opens the default 1:1 with `memberId` (`panel`: with that side panel open); false when it failed (a notice says why). */
export async function openDirect(memberId: string, panel?: ChatPanel): Promise<boolean> {
  try {
    const chat = await rpc.call('chats.direct', { memberId });
    upsertChat(chat); // the row exists at once; conversation.upserted keeps it fresh
    if (panel) setChatPanel(chat.id, panel);
    go.chat(chat.id);
    return true;
  } catch (error) {
    toastError(error, 'Could not open the chat');
    return false;
  }
}

/** An agent's context beside its 1:1 (the chat's Context panel); without a 1:1 for this session, its Activity page's Context. */
export function openContext(agentId: string): void {
  if (directReachable()) void openDirect(agentId, 'context');
  else go.context(agentId);
}
