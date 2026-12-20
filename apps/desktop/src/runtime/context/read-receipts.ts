// "## Read by" of the live part, Beta only (the chat as a tool call, agents/chat-tool.ts – CEO 20.12.2026: the agent sees
// who read its message): my own lines of the last WINDOW_MS that a person in their chat has read, one line each –
// "- 1.1.2 #232 read by Stanislaus Hees", the line named as every chat line names it (context/message-ref.ts messageRef, never
// the store's id). A person has read a line once their cursor in that chat (members.read_seq) reached
// it. As a section of the live part it reaches me only at my next wake, never inside a running call, and a resumed session
// gets it only when it changed (agents/volatile-delta.ts).
// Owns: that section and its caps. Never: an agent's reading, a line of someone else, or a chat without a person.

import type { RuntimeServices } from '../contracts.ts';
import { memberName } from '../chat/titles.ts';
import { chatToolOn } from '../agents/chat-tool.ts';
import { messageRef } from './message-ref.ts';

/** How far back my lines are looked at. */
export const RECEIPT_WINDOW_MS = 24 * 60 * 60_000;
/** My lines shown at most (the newest read ones). */
export const RECEIPT_LINES = 6;

type Services = Pick<RuntimeServices, 'db' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'org' | 'people'>>;

interface Row { conversation_id: string; seq: number; member_id: string }

/** The section for `agentId`, '' off Beta or when no person has read a line of mine within the window. */
export function readReceiptsSection(services: Services, agentId: string): string {
  if (!chatToolOn(services)) return '';
  const since = services.clock.now() - RECEIPT_WINDOW_MS;
  const rows = services.db.all<Row>(
    `SELECT m.conversation_id, m.seq, mb.member_id FROM conversations c
       JOIN messages m ON m.conversation_id = c.id
       JOIN members mb ON mb.conversation_id = c.id AND mb.kind = 'human' AND mb.left_at IS NULL AND mb.read_seq >= m.seq
     WHERE c.last_message_at >= ? AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id = ?
       AND m.kind = 'text' AND m.state = 'final'
     ORDER BY m.created_at DESC, m.seq DESC, mb.member_id`,
    [since, since, agentId],
  );
  const readers = new Map<string, string[]>();
  for (const row of rows) {
    const key = messageRef({ conversationId: row.conversation_id, seq: row.seq });
    if (!readers.has(key) && readers.size >= RECEIPT_LINES) break;
    readers.set(key, [...(readers.get(key) ?? []), memberName(services, row.member_id) ?? 'a person']);
  }
  if (!readers.size) return '';
  const lines = [...readers].reverse().map(([line, names]) => `- ${line} read by ${names.join(', ')}`);
  return ['## Read by', 'My lines of the last day that a person has read:', ...lines].join('\n');
}
