// The one line a chat gets while no connected model can run the agent a person wrote to (22.12.2026, 2.1.112): the notice at
// the top of the window was easy to miss, and an agent stood still for days. It names why and what to do, once per outage –
// the agent's answer ends it. A wait of minutes says nothing: the turn goes on by itself before the line would help.
// The system writes it, not the agent: an own line would count as the agent having read the chat.
// Owns: that text and when it is due. Never: decides who waits (dispatch-gate.ts), wakes anyone.

import type { RuntimeServices } from '../contracts.ts';
import type { HeldWork } from '../../shared/api/events.ts';
import { OVERLOAD_COOLDOWN_MS } from '../accounts/failure.ts';

/** How far back a chat is read for the person's open line and an earlier note. */
const LOOK_BACK = 50;

export function heldText(name: string, held: HeldWork): string {
  const todo = held.paid ? 'Allow paid use or connect another account in Settings → Models.'
    : held.keyRefused ? 'Enter a new key or connect another account in Settings → Models.'
      : held.notRunning ? `Start ${held.notRunning}, or connect another account in Settings → Models.`
        : held.why.includes('Settings → Models') ? '' : 'Sign in to or connect another account in Settings → Models.';
  return [`${name} cannot answer yet.`, held.why.replace(/([^.])$/, '$1.'), todo, 'The answer follows by itself as soon as a model can run.'].filter(Boolean).join(' ');
}

/** Says it in every chat where a person waits for `agentId`'s answer and was not told yet. Never throws. */
export function sayHeld(s: RuntimeServices, agentId: string, held: HeldWork): void {
  const now = s.clock.now();
  if (held.until !== undefined && held.until - now <= OVERLOAD_COOLDOWN_MS) return;
  try {
    const due = s.wakes.list(agentId).filter((wake) => wake.claimedAt === undefined && wake.dueAt <= now && wake.reason === 'message');
    for (const chat of new Set(due.flatMap((wake) => (wake.conversationId ? [wake.conversationId] : [])))) {
      const lines = s.chats.messages(chat, { limit: LOOK_BACK });
      const since = lines.slice(lines.findLastIndex((line) => line.authorId === agentId && line.kind !== 'status') + 1);
      if (!since.some((line) => line.authorKind === 'human') || since.some((line) => line.meta.status?.details?.noModel === agentId)) continue;
      s.chats.status(chat, { type: 'note', text: heldText(s.org.get(agentId)?.name ?? 'The agent', held), details: { noModel: agentId } });
    }
  } catch (error) { s.log.warn('held line failed', { agentId, error: String(error) }); }
}
