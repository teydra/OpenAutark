// The chat line about a turn that no longer starts by itself (agents/held-turns.ts, to-do 3.1.37): what it is about, kept in the
// status line's details as `held`, so that a tap on it on any device says which work to take up again.
// Owns: that shape and reading it. Never: decides what is held.

import type { Message } from './chat.ts';

/** The work: the agent's turn in a chat, on a task, or – with neither – on an event of `source` (shared/model/origin.ts). */
export interface HeldTurn { agentId: string; conversationId?: string; taskId?: string; source?: string; label?: string }

export function heldOf(message: Pick<Message, 'kind' | 'meta'>): HeldTurn | undefined {
  const held = message.kind === 'status' ? message.meta.status?.details?.held as Partial<HeldTurn> | undefined : undefined;
  return typeof held?.agentId === 'string' ? held as HeldTurn : undefined;
}
