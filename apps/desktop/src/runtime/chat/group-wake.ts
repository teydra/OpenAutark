// Who hears an un-addressed normal line in a chat with two or more agents: the chat's top agents – the agent members
// whose manager is not a member of this chat. Several tops → all of them; none (a cycle, an unknown org) → the caller's
// fallback, the chat lead. No model call: the same rule for every author – chat/delivery-route.ts asks without the author,
// so a manager's own line reaches the agents right under it.
// 06.12.2026 (owner: "hier schreiben jetzt irgendwie alle … das ist halt Überfüllung für mich"): such a line is nobody's
// own (chat/delivery-route.ts marks no one addressed), so a woken agent's closing words stay in its run log – only a
// <chat> block reaches the group; "not me" is noise. Should no agent answer a person's such line, the chat's lead gets one
// nudge after NUDGE_MS (nudgeNote), withdrawn by the first agent line in that chat. One per chat (reminderHolder).
// Owns: that selection, who holds the nudge and the notes a woken agent reads. Never: wakes anyone, or looks at the author.

import type { OrgService, RuntimeServices } from '../contracts.ts';
import type { Member } from '../../shared/model/chat.ts';
import { replyModeOf } from './reply-modes.ts';

/**
 * The wake note of an un-addressed group line (read by the agent in its own voice). The dispatcher treats a wake with
 * it like a plain line wake (agents/dispatch-groups.ts plainNote).
 */
export const GROUP_NOTE = 'The newest line here names no one: it is for the one whose matter it is. I answer it with a <chat> block if it is mine – my closing words stay in my run log –, otherwise I stay silent: "not me" is noise. If no one claims it, the lead checks once.';

/** How long a person's un-addressed group line may stand without any agent's line before the lead is nudged. */
export const NUDGE_MS = 5 * 60_000;

/** Coalesce key of the lead's nudge for `conversationId` (one per chat; the first agent line there withdraws it). */
export const nudgeKey = (conversationId: string) => `unanswered:${conversationId}`;

/** The nudge's note (in its reader's voice): line `seq` named no one and none of us answered it within NUDGE_MS. */
export const nudgeNote = (seq: number) => `Line #${seq} here names no one and none of us has answered it for 5 minutes. I check once whose it is: I answer it with a <chat> block if it is mine, hand it on with an @mention to the one it concerns, or stay silent when it was settled elsewhere.`;

/**
 * Who gets the chat's one nudge: its lead, unless that one answers only @mentions – then the first agent who does not.
 * What another of `holders` still has moves there, due as before, or is withdrawn when nobody is left to hear it.
 */
export function reminderHolder(s: Pick<RuntimeServices, 'chats' | 'wakes'>, conversationId: string, holders: readonly Member[]): string | undefined {
  const heard = s.chats.members(conversationId).filter((m) => m.kind === 'agent' && replyModeOf(s.chats, conversationId, m.memberId) !== 'mentions').map((m) => m.memberId);
  const lead = s.chats.lead(conversationId);
  const to = lead && heard.includes(lead) ? lead : heard[0];
  for (const { kind, memberId } of holders) {
    if (kind !== 'agent' || memberId === to) continue;
    if (to) s.wakes.moveKey?.(memberId, nudgeKey(conversationId), to);
    else s.wakes.cancelKey?.(memberId, nudgeKey(conversationId));
  }
  return to;
}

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
