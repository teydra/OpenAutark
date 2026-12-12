// The newest line of a person in a chat (text or answer) – for a turn that has no line of its own in hand: what the person
// picked in the composer for their newest message is read off that line (routing/policies.ts newestLineChoice).
// 26.11.2026: replaces chat/suggestion-fresh.ts (F22), which told a pick made for one message from a value that stayed –
// a pick no longer stays (chat/sticky-model.ts withoutChoice).
// Owns: that lookup. Never: writes rows.

import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';

import { inputLines } from '../context/input-lines.ts';

const LOOK_BACK = 200; // lines, not status echoes

const isLine = (message: Pick<Message, 'kind'>): boolean => message.kind === 'text' || message.kind === 'answer';

/** The newest line of a person in a chat (text or answer); undefined without one or when the history cannot be read. */
export function newestPersonLine(services: Pick<RuntimeServices, 'chats'>, conversationId: string | undefined): Message | undefined {
  if (!conversationId) return undefined;
  try {
    return inputLines(services.chats, conversationId, { limit: LOOK_BACK }).lines.findLast((line) => line.authorKind === 'human' && isLine(line));
  } catch { /* no history: none */ }
  return undefined;
}
