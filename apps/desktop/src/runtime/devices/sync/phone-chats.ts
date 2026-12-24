// Two CEOs in one company: a CEO's phone or browser keeps the chats of its own person only (ui/pwa/units.ts shows what it
// keeps), while the PCs of both hold every chat, because the agents on them work in it. Here the PC that answers a phone
// leaves out the other CEO's own chats with an agent (chat/own-pair.ts). A chat the phone may hold from before goes as
// removed: under the same time and a maker that sorts after the row's own, since a phone takes only what is newer. Its lines
// are not sent; the ones it holds show nowhere without their chat. Any real change of the chat is newer again.
// `mark` stands in the list's id (serve.ts epochFor): when these chats change, the phone asks once from the start.
// Owns: that choice for one answer. Never: speaks for a PC or an employee's device, or says whose a chat is.

import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { ownChats } from '../../chat/own-pair.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { json } from '../../db/database.ts';
import { windowed } from './access.ts';
import { hashOf } from './feed.ts';
import type { Peer, Wire } from './kinds/kind.ts';

export interface PhoneChats {
  mark: string;
  /** The line as this phone gets it; undefined: not at all. */
  give(wire: Wire): Wire | undefined;
}

interface Row { id: string; createdBy: string; createdAt: number; settings: string; memberId: string; kind: 'human' | 'agent' | 'external' }

/** What to leave out for `to`; undefined: nothing – it is a PC or an employee's, or the company has no such chat. */
export function phoneChats(s: Pick<RuntimeServices, 'db' | 'numbers'>, to: Peer): PhoneChats | undefined {
  if (!windowed(to.device) || to.user.role !== 'ceo') return undefined;
  const own = ownChats(s);
  if (!own) return undefined;
  const chats = new Map<string, { chat: { id: string; createdBy: string; createdAt: number; settings: ConversationSettings }; members: Array<Pick<Row, 'memberId' | 'kind'>> }>();
  for (const row of s.db.all<Row>(
    `SELECT c.id, c.created_by AS createdBy, c.created_at AS createdAt, c.settings, m.member_id AS memberId, m.kind
     FROM conversations c JOIN members m ON m.conversation_id = c.id AND m.left_at IS NULL
     WHERE ? OR c.settings LIKE '%"ownOf"%'`, [own.several ? 1 : 0])) {
    const held = chats.get(row.id) ?? { chat: { id: row.id, createdBy: row.createdBy, createdAt: Number(row.createdAt), settings: json<ConversationSettings>(row.settings, {}) }, members: [] };
    held.members.push({ memberId: row.memberId, kind: row.kind });
    chats.set(row.id, held);
  }
  const hidden = new Set([...chats.values()].filter(({ chat, members }) => own.hiddenFrom(to.user.ref, chat, members)).map(({ chat }) => chat.id));
  if (!hidden.size) return undefined;
  return {
    mark: hashOf([...hidden].sort()).slice(0, 12),
    give: (wire) => {
      if (wire.k === 'conversations' && hidden.has(wire.id)) return { ...wire, by: `${wire.by}~`, s: null };
      return wire.k === 'messages' && hidden.has(String(wire.s?.conversation_id ?? '')) ? undefined : wire;
    },
  };
}
