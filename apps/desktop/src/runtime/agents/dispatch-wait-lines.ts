// A waiting line whose agent's home PC is out of reach gets one status line per chat, and the line stays until that is
// over (3.1.185). Its words name no PC relation – a phone and every other PC read the same chat, so "this PC" would be
// wrong on most of them, and "offline" would be only the view of the PC that writes it ("can't be reached right now").
// The open lines are kept in kv ('away-lines', one per agent and chat, the message's id), so a restart still finds them.
// One rule ends them: settleAway re-checks every stored line against what is true now – the agent is still there, still on
// the PC the line names, and that PC is still out of reach – and takes or rewrites the rest. The dispatcher calls it at its
// start and on every agent and device change, so no case (takeover by a third PC, archived agent, removed PC, a move to
// another offline PC, a link up before the start) needs code of its own.
// Owns: which chats get the home-PC waiting line, and taking it away again. Never: claims, moves or drops a wake, or dials a PC.

import type { RuntimeServices } from '../contracts.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { fromEmployer } from '../devices/sync/employee.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'away-lines';

/** What is kept of an open line: the PC the agent waits for, and the status message in the chat. */
interface OpenLine { away: string; messageId: string }

/** The chats where a line for the agent waits (its unclaimed message and answer wakes). */
function waitingChats(services: RuntimeServices, agentId: string): Set<string> {
  return new Set(services.wakes.list(agentId).filter((wake) => !wake.claimedAt && wake.conversationId && (wake.reason === 'message' || wake.reason === 'answer')).map((wake) => wake.conversationId!));
}

/** The waiting line's words: true from every device ("can't be reached" is no one PC's view), no "this PC". */
export const awayText = (name: string, pc: string): string => `${name} works on ${pc}, and that PC can't be reached right now. Your message waits and goes to ${name} as soon as the PC is back.`;

/** A line for an agent whose home PC is out of reach now: one status line per chat, kept until settleAway ends it (also at the agent's next pump while its PC is back). */
export function noteAway(services: RuntimeServices, agentId: string, home: string): void {
  try {
    const record = new DevicesRepo(services.db).get(home);
    if (!record) return;
    if (services.devices.online(home)) { settleAway(services); return; } // reachable: no line, and the one that waited for it goes (the pump finds it before the device event does)
    const kv = new KvRepo(services.db);
    const name = services.org.get(agentId)?.name ?? 'The agent';
    for (const conversationId of waitingChats(services, agentId)) {
      const key = `${agentId}:${conversationId}`;
      if (kv.has(NS, key)) continue;
      const line = services.chats.status(conversationId, { type: 'note', text: awayText(name, record.name), details: { waiting: { away: home, open: true } } }, { authorId: agentId });
      kv.set(NS, key, { away: home, messageId: line.id } satisfies OpenLine, services.clock.now());
    }
  } catch (error) {
    services.log.warn('away line not written', { agentId, error: String(error) });
  }
}

/** Takes the stored line away: the kv entry and its message (the person may have removed that already). */
function drop(services: RuntimeServices, kv: KvRepo, key: string, value: OpenLine): void {
  kv.delete(NS, key);
  try { if (services.chats.message(value.messageId)) services.chats.removeMessage(value.messageId, SYSTEM_ID); } catch { /* the person removed it already */ }
}

/**
 * The one end of a waiting line: every stored line stays only while the agent exists, is not archived, its PC (as the
 * agent row says now) is the one the line names, and that PC is still out of reach. A line that fails this goes; an agent
 * that moved to another PC that is out of reach too gets its line again, naming the new PC.
 */
export function settleAway(services: RuntimeServices): void {
  try {
    const kv = new KvRepo(services.db);
    const moved = new Set<string>();
    for (const { key, value } of kv.list<OpenLine>(NS)) {
      const agentId = key.slice(0, key.indexOf(':'));
      const agent = services.org.get(agentId);
      const live = Boolean(agent && !agent.archivedAt);
      if (live && homeElsewhere(services, agentId) === value.away && !services.devices.online(value.away)) continue;
      drop(services, kv, key, value);
      if (live) moved.add(agentId);
    }
    for (const agentId of moved) {
      const home = homeElsewhere(services, agentId);
      if (home && !services.devices.online(home) && !fromEmployer(services.db, agentId)) noteAway(services, agentId, home);
    }
  } catch (error) {
    services.log.warn('away lines not settled', { error: String(error) });
  }
}
