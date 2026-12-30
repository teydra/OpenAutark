// The one line a chat gets while no connected model can run the agent a person wrote to (22.12.2026, 2.1.112): the notice at
// the top of the window was easy to miss, and an agent stood still for days. It names why and what to do, once per outage –
// the agent's answer ends it. A wait of minutes says nothing: the turn goes on by itself before the line would help.
// Agents of one chat that wait for the same reason share the line. The system writes it, not the agent: an own line would
// count as the agent having read the chat.
// Owns: that text and when it is due. Never: decides who waits (dispatch-gate.ts), wakes anyone.

import type { RuntimeServices } from '../contracts.ts';
import type { HeldWork } from '../../shared/api/events.ts';
import { keyWaits } from '../../shared/model/charge.ts';
import { HEARING_ONLY_PROVIDERS } from '../../shared/model/providers.ts';
import { OVERLOAD_COOLDOWN_MS } from '../accounts/failure.ts';

/** How far back a chat is read for the person's open line and an earlier note. */
const LOOK_BACK = 50;

/** `key`: a connected key waits for the person's yes (Settings › Models shows "Let agents use it" at it). */
function reasonText(held: HeldWork, key: boolean): string {
  const todo = held.paid ? (key ? 'In Settings → Models, choose "Let agents use it" at the key or connect another account.' : 'Allow paid use or connect another account in Settings → Models.')
    : held.keyRefused ? 'Enter a new key or connect another account in Settings → Models.'
      : held.notRunning ? `Start ${held.notRunning}, or connect another account in Settings → Models.`
        : held.why.includes('Settings → Models') ? '' : 'Sign in to or connect another account in Settings → Models.';
  return [held.why.replace(/([^.])$/, '$1.'), todo, 'The answer follows by itself as soon as a model can run.'].filter(Boolean).join(' ');
}

/** The chats where a person waits for `agentId`'s answer and was not told yet. */
function untold(s: RuntimeServices, agentId: string, now: number): string[] {
  const due = s.wakes.list(agentId).filter((wake) => wake.claimedAt === undefined && wake.dueAt <= now && wake.reason === 'message');
  return [...new Set(due.flatMap((wake) => (wake.conversationId ? [wake.conversationId] : [])))].filter((chat) => {
    const lines = s.chats.messages(chat, { limit: LOOK_BACK });
    const since = lines.slice(lines.findLastIndex((line) => line.authorId === agentId && line.kind !== 'status') + 1);
    return since.some((line) => line.authorKind === 'human') && !since.some((line) => [line.meta.status?.details?.noModel].flat().includes(agentId));
  });
}

/** Says it in every chat where a person waits for one of these agents and was not told yet. Never throws. */
export function sayHeld(s: RuntimeServices, held: ReadonlyArray<{ agentId: string; held: HeldWork }>): void {
  const now = s.clock.now();
  const key = held.some((one) => one.held.paid) && s.accounts.list().some((account) => keyWaits(account) && !HEARING_ONLY_PROVIDERS.includes(account.provider));
  const notes = new Map<string, { chat: string; reason: string; agents: string[] }>();
  for (const { agentId, held: work } of held) {
    if (work.until !== undefined && work.until - now <= OVERLOAD_COOLDOWN_MS) continue;
    try {
      const reason = reasonText(work, key);
      for (const chat of untold(s, agentId, now)) {
        const line = `${chat}\n${reason}`;
        const note = notes.get(line) ?? { chat, reason, agents: [] };
        note.agents.push(agentId);
        notes.set(line, note);
      }
    } catch (error) { s.log.warn('held line failed', { agentId, error: String(error) }); }
  }
  for (const { chat, reason, agents } of notes.values()) {
    try {
      const names = agents.map((id) => s.org.get(id)?.name ?? 'An agent');
      const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
      s.chats.status(chat, { type: 'note', text: `${who} cannot answer yet. ${reason}`, details: { noModel: agents } });
    } catch (error) { s.log.warn('held line failed', { chat, error: String(error) }); }
  }
}
