// Two CEOs in one company: a CEO's phone or browser keeps the chats of its own person only (ui/pwa/units.ts shows what it
// keeps), while the PCs of both hold every chat, because the agents on them work in it. Here the PC that answers a phone
// leaves out the other CEO's own chats with an agent (chat/own-pair.ts). A chat the phone may hold from before goes as
// removed; its lines are not sent, and the ones it holds show nowhere without their chat.
// Whose a chat is can change while the chat itself does not (a device given away, a CEO who becomes an employee), and a phone
// takes only what is newer. So each turn of a chat – left out, or there again – is kept with its time, and the chat goes under
// its own time and a maker that ends in the turn's: the last turn wins. Each PC keeps its own turns, so of two PCs that answer
// one phone the one that saw the change later wins, and until both have seen it they may answer differently. Any real change
// of the chat is newer again. `mark` stands in the list's id (serve.ts epochFor): after a turn the phone asks once from the
// start, and no such id ever comes back.
// Owns: that choice for one answer, and the turns (kv 'sync.phone.chats', by CEO). Never: speaks for a PC or an employee's device, or says whose a chat is.

import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { ownChats } from '../../chat/own-pair.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { json } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import { windowed } from './access.ts';
import { hashOf } from './feed.ts';
import type { Peer, Wire } from './kinds/kind.ts';

export interface PhoneChats {
  mark: string;
  /** The line as this phone gets it; undefined: not at all. */
  give(wire: Wire): Wire | undefined;
}

interface Row { id: string; createdBy: string; createdAt: number; settings: string; memberId: string; kind: 'human' | 'agent' | 'external' }

const TURNS_NS = 'sync.phone.chats';
/** Since when this PC leaves a chat out for a CEO's phones (`out`), or gives it again. */
interface Turn { at: number; out: boolean }

/** What to leave out for `to`; undefined: nothing – it is a PC or an employee's, or the company has no such chat. */
export function phoneChats(s: Pick<RuntimeServices, 'db' | 'numbers' | 'clock'>, to: Peer): PhoneChats | undefined {
  if (!windowed(to.device) || to.user.role !== 'ceo') return undefined;
  const own = ownChats(s);
  if (!own) return undefined;
  const chats = new Map<string, { chat: { id: string; createdBy: string; createdAt: number; settings: ConversationSettings }; members: Array<Pick<Row, 'memberId' | 'kind'>> }>();
  for (const row of s.db.all<Row>(
    `SELECT c.id, c.created_by AS createdBy, c.created_at AS createdAt, c.settings, m.member_id AS memberId, m.kind
     FROM conversations c LEFT JOIN members m ON m.conversation_id = c.id AND m.left_at IS NULL
     WHERE ? OR c.settings LIKE '%"ownOf"%' OR c.settings LIKE '%"meeting":"restricted"%'`, [own.several ? 1 : 0])) {
    const held = chats.get(row.id) ?? { chat: { id: row.id, createdBy: row.createdBy, createdAt: Number(row.createdAt), settings: json<ConversationSettings>(row.settings, {}) }, members: [] };
    if (row.memberId !== null) held.members.push({ memberId: row.memberId, kind: row.kind }); // nobody left: still a meeting to hide
    chats.set(row.id, held);
  }
  const hidden = new Set([...chats.values()].filter(({ chat, members }) => own.hiddenFrom(to.user.ref, chat, members)).map(({ chat }) => chat.id));
  const turns = turnsOf(s, to.user.ref, hidden);
  const turned = Object.keys(turns).sort();
  if (!turned.length) return undefined;
  return {
    mark: hashOf(turned.map((id) => [id, turns[id].at, turns[id].out])).slice(0, 12),
    give: (wire) => {
      if (wire.k === 'messages') return hidden.has(String(wire.s?.conversation_id ?? '')) ? undefined : wire;
      const turn = wire.k === 'conversations' && Object.hasOwn(turns, wire.id) ? turns[wire.id] : undefined;
      return turn ? { ...wire, by: `${wire.by}~${String(turn.at).padStart(13, '0')}`, s: turn.out ? null : wire.s } : wire;
    },
  };
}

/** The turns for the CEO `ref`, with those that `hidden` brings now; written only when there is one. */
function turnsOf(s: Pick<RuntimeServices, 'db' | 'clock'>, ref: string, hidden: ReadonlySet<string>): Record<string, Turn> {
  const kv = new KvRepo(s.db);
  const turns = kv.get<Record<string, Turn>>(TURNS_NS, ref) ?? {};
  const there = (id: string) => s.db.get('SELECT 1 AS found FROM conversations WHERE id = ?', [id]) !== undefined; // a deleted chat goes as removed anyway
  const now = [
    ...[...hidden].filter((id) => !turns[id]?.out).map((id) => ({ id, out: true })),
    ...Object.keys(turns).filter((id) => turns[id].out && !hidden.has(id) && there(id)).map((id) => ({ id, out: false })),
  ];
  for (const { id, out } of now) turns[id] = { at: Math.max(s.clock.now(), (turns[id]?.at ?? 0) + 1), out };
  if (now.length) kv.set(TURNS_NS, ref, turns, s.clock.now());
  return turns;
}
