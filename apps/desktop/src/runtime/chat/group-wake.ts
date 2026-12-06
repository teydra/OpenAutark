// Who hears an un-addressed normal line in a chat with two or more agents: the chat's top agents – the agent members
// whose manager is not a member of this chat. Several tops → all of them; none (a cycle, an unknown org) → the caller's
// fallback, the chat lead. No model call: the same rule for every author – chat/delivery-route.ts asks without the author,
// so a manager's own line reaches the agents right under it.
// 06.12.2026 (owner: "hier schreiben jetzt irgendwie alle … das ist halt Überfüllung für mich"): such a line is nobody's
// own (chat/delivery-route.ts marks no one addressed), so a woken agent's closing words stay in its run log – only a
// <chat> block reaches the group; "not me" is noise. Should no agent answer a person's such line, the chat's lead gets one
// nudge after NUDGE_MS (nudgeNote), withdrawn by the first agent line in that chat.
// Owns: that selection and the notes a woken agent reads with it. Never: wakes anyone, or looks at the author or reply modes.

import type { OrgService } from '../contracts.ts';

/**
 * The wake note of an un-addressed group line (read by the agent in its own voice). The dispatcher treats a wake with
 * it like a plain line wake (agents/dispatch-groups.ts plainNote).
 */
export const GROUP_NOTE = 'The newest line here names no one: it is for the one whose matter it is. I answer it with a <chat> block if it is mine – my closing words stay in my run log –, otherwise I stay silent: "not me" is noise. If no one claims it, the lead checks once.';

/** How long a person's un-addressed group line may stand without any agent's line before the lead is nudged. */
export const NUDGE_MS = 5 * 60_000;

/** Coalesce key of the lead's nudge for `conversationId` (one per chat; the first agent line there withdraws it). */
export const nudgeKey = (conversationId: string) => `unanswered:${conversationId}`;

/** The lead's nudge note (its own voice): line `seq` named no one and none of us answered it within NUDGE_MS. */
export const nudgeNote = (seq: number) => `Line #${seq} here names no one and none of us has answered it for 5 minutes. As this chat's lead I check once whose it is: I answer it with a <chat> block if it is mine, hand it on with an @mention to the one it concerns, or stay silent when it was settled elsewhere.`;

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
