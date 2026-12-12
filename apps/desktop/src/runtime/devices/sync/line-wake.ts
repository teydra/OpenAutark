// ORENDA 02.12.2026 (task_6qgdrg87, Konrad: every PC is equal – whoever writes to an agent reaches it, wherever it runs):
// a line a person wrote on the company's PC lands here as a row of the company (apply.ts took.scoped, this PC is a member's device).
// A sender before 0.3.28 hands over no wake (and the company's PC does not hand one to a member's device, wakes.ts), so this PC
// delivers the line like a local one – once per message (only a unit that was not here yet counts), for the newest line of a chat
// only (a backlog after a reconnect wakes each agent once per chat), and only a line nobody answered yet and not older than the
// recovery window. A 0.3.28 sender's own wake merges with this one (same chatWakeKey), so a turn starts once. An agent that runs
// on another PC is left alone by the dispatcher (fromEmployer: its wakes end there), so this wakes only who runs here.
// Owns: this decision. Never: wakes an agent itself, or writes a unit.

import type { RuntimeServices } from '../../contracts.ts';
import { RECOVER_WINDOW_MS } from '../../chat/delivery-recovery.ts';
import { inputLines } from '../../context/input-lines.ts';

/** `ids`: the messages of a batch from the company's PC that were written here just now (not known here before). */
export function wakeOnLines(s: RuntimeServices, ids: string[]): void {
  if (!ids.length) return;
  const fresh = new Set(ids);
  const chats = new Set<string>();
  for (const id of ids) { try { const message = s.chats.message(id); if (message) chats.add(message.conversationId); } catch { /* gone again */ } }
  for (const chat of chats) {
    try {
      const page = inputLines(s.chats, chat, { limit: 50 }).lines;
      const newest = [...page].reverse().find((message) => message.kind === 'text' && !message.silent && message.state !== 'streaming');
      if (!newest || !fresh.has(newest.id) || newest.authorKind !== 'human') continue;
      if (s.clock.now() - newest.createdAt > RECOVER_WINDOW_MS) continue;
      const agents = s.chats.members(chat).filter((member) => member.kind === 'agent' && !member.leftAt);
      if (!agents.length || agents.some((member) => member.readSeq >= newest.seq)) continue; // answered (read) already: it starts nothing
      s.delivery.onMessage(newest);
    } catch (error) { s.log.warn('synced line not delivered', { conversationId: chat, error: String(error) }); }
  }
}
