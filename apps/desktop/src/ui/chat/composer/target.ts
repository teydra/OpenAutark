// Whom the composer's message addresses (split from Composer.tsx): the agents its text @mentions (sent as `mentions`).
// Owns: this lookup. Never: sends, or changes the draft.

import type { ConversationSummary } from '../../../shared/model/chat.ts';
import { agentMembers } from '../../lib/avatar.tsx';
import { agentMap } from '../../lib/store.ts';

/** Agent ids addressed with "@Name" in the text (members only). */
export function mentionsIn(text: string, chat: ConversationSummary): string[] {
  return agentMembers(chat).filter((id) => {
    const name = agentMap.value.get(id)?.name;
    return !!name && text.includes(`@${name}`);
  });
}
