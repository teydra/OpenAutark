// ORENDA 02.12.2026 (task_6qgdrg87, Konrad: every PC is equal – whoever writes to an agent reaches it, wherever it runs):
// a line a person wrote on the company's PC (the employer's, whose PC this one joined as an employee) lands here as a row.
// The writer's PC wakes nobody on this PC (rows.ts handOver: an employee's PC wakes its own), so this PC delivers the line like a
// local one – once per message (only a row that was not here yet counts), for the newest line of a chat only (a backlog after a
// reconnect wakes each agent once per chat), and only a line nobody answered yet and not older than the recovery window.
// An agent that runs on another PC is left alone by the dispatcher (fromEmployer: its wakes end there), so this wakes only who runs here.
// Owns: this decision. Never: wakes an agent itself, or writes a row.

import type { RuntimeServices } from '../../contracts.ts';
import { RECOVER_WINDOW_MS } from '../../chat/delivery-recovery.ts';

/** The rows of a batch from the employer that were written here just now (`item.t`, `existed`, `gone` as rows.ts holds them). */
export interface Applied { item: { t: string; id: string; gone?: boolean; row?: Record<string, unknown> }; existed: boolean }

export function wakeOnLines(s: RuntimeServices, applied: Applied[]): void {
  const fresh = new Set(applied.filter(({ item, existed }) => item.t === 'messages' && !item.gone && !existed).map(({ item }) => item.id));
  if (!fresh.size) return;
  const chats = new Set(applied.filter(({ item }) => fresh.has(item.id) && item.t === 'messages').map(({ item }) => String(item.row?.conversation_id)));
  for (const chat of chats) {
    try {
      const page = s.chats.messages(chat, { limit: 50 });
      const newest = [...page].reverse().find((message) => message.kind === 'text' && !message.silent && message.state !== 'streaming');
      if (!newest || !fresh.has(newest.id) || newest.authorKind !== 'human') continue;
      if (s.clock.now() - newest.createdAt > RECOVER_WINDOW_MS) continue;
      const agents = s.chats.members(chat).filter((member) => member.kind === 'agent' && !member.leftAt);
      if (!agents.length || agents.some((member) => member.readSeq >= newest.seq)) continue; // answered (read) already: it starts nothing
      s.delivery.onMessage(newest);
    } catch (error) { s.log.warn('synced line not delivered', { conversationId: chat, error: String(error) }); }
  }
}
