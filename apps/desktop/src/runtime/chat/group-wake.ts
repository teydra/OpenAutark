// Who hears an un-addressed normal line in a chat with two or more agents: the chat's top agents – the agent members
// whose manager is not a member of this chat. Several tops → all of them; none (a cycle, an unknown org) → the caller's
// fallback, the chat lead. No model call: the same rule for every author – chat/delivery-route.ts asks without the author,
// so a manager's own line reaches the agents right under it.
// Owns: that selection and the note a woken agent reads with it. Never: wakes anyone, or looks at the author or reply modes.

import type { OrgService } from '../contracts.ts';

/**
 * The wake note of an un-addressed group line (read by the agent in its own voice). The dispatcher treats a wake with
 * it like a plain line wake (agents/dispatch-groups.ts plainNote).
 */
export const GROUP_NOTE = 'The newest line here names no one. Nobody is obliged to answer: I answer if it is mine, otherwise I stay silent or hand it on with an @mention or a direct line.';

/** Of `agentIds` (the chat's agent members) those whose manager is not among them; [] when none (a cycle, no org). */
export function topAgents(org: Pick<OrgService, 'get'> | undefined, agentIds: readonly string[]): string[] {
  if (!org) return [];
  return agentIds.filter((id) => {
    try {
      const manager = org.get(id)?.managerId;
      return !manager || !agentIds.includes(manager);
    } catch {
      return false;
    }
  });
}
