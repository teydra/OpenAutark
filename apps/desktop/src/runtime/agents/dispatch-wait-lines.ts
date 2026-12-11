// A waiting line whose agent's home PC is out of reach gets one status line per chat, and the line stays until that is
// over (3.1.185): the home PC is back (clearAway, called from the dispatcher), or the agent runs here after all. Its words
// name no PC relation – a phone and every other PC read the same chat, so "this PC" would be wrong on most of them.
// Reachability comes from the mesh's live link (devices.online): the stored row can stay 'online' after a crash or a kill.
// The open lines are kept in kv ('away-lines', one per agent and chat, the message's id), so a restart still finds them.
// Owns: which chats get the home-PC waiting line, and taking it away again. Never: claims, moves or drops a wake, or dials a PC.

import type { RuntimeServices } from '../contracts.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'away-lines';

/** What is kept of an open line: the PC the agent waits for, and the status message in the chat. */
interface OpenLine { away: string; messageId: string }

/** The chats where a line for the agent waits (its unclaimed message and answer wakes). */
function waitingChats(services: RuntimeServices, agentId: string): Set<string> {
  return new Set(services.wakes.list(agentId).filter((wake) => !wake.claimedAt && wake.conversationId && (wake.reason === 'message' || wake.reason === 'answer')).map((wake) => wake.conversationId!));
}

/** The waiting line's words: read right on any device, so no "this PC". */
export const awayText = (name: string, pc: string): string => `${name} works on ${pc}, which is offline right now – your message goes over as soon as it is back.`;

/** A line for an agent whose home PC is out of reach now: one status line per chat, kept until clearAway. */
export function noteAway(services: RuntimeServices, agentId: string, home: string): void {
  try {
    const record = new DevicesRepo(services.db).get(home);
    if (!record) return;
    if (services.devices.online(home)) { clearAway(services, { agentId }); return; }
    const kv = new KvRepo(services.db);
    const name = services.org.get(agentId)?.name ?? 'The agent';
    for (const conversationId of waitingChats(services, agentId)) {
      const key = `${agentId}:${conversationId}`;
      if (kv.has(NS, key)) continue;
      const line = services.chats.status(conversationId, { type: 'note', text: awayText(name, record.name), details: { waiting: { away: home } } }, { authorId: agentId });
      kv.set(NS, key, { away: home, messageId: line.id } satisfies OpenLine, services.clock.now());
    }
  } catch (error) {
    services.log.warn('away line not written', { agentId, error: String(error) });
  }
}

/** Takes the waiting lines away that match (an agent's, or those for a PC that is back): its message is through or on its way. */
export function clearAway(services: RuntimeServices, match: { agentId?: string; home?: string }): void {
  try {
    const kv = new KvRepo(services.db);
    for (const { key, value } of kv.list<OpenLine>(NS, match.agentId ? `${match.agentId}:` : '')) {
      if (match.home && value.away !== match.home) continue;
      kv.delete(NS, key);
      try { if (services.chats.message(value.messageId)) services.chats.removeMessage(value.messageId, SYSTEM_ID); } catch { /* the person removed it already */ }
    }
  } catch (error) {
    services.log.warn('away line not cleared', { match, error: String(error) });
  }
}
