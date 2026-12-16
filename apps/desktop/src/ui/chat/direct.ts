// "Message" and Profile use the same default 1:1. Only offer Message when this session
// can resolve the direct chat; never substitute a new topic or group.
// Owns: opening that chat from the UI. Never: names or creates chats itself (the runtime does).

import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { upsertChat } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';

/** True when this connection opens the default 1:1 with a member directly. */
export function directReachable(): boolean {
  return can('chats.direct');
}

/** Opens the default 1:1 with `memberId`; false when it failed (a notice says why). */
export async function openDirect(memberId: string): Promise<boolean> {
  try {
    const chat = await rpc.call('chats.direct', { memberId });
    upsertChat(chat); // the row exists at once; conversation.upserted keeps it fresh
    go.chat(chat.id);
    return true;
  } catch (error) {
    toastError(error, 'Could not open the chat');
    return false;
  }
}
