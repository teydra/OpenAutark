// The end of a stay (stays.ts), and the agent's read mark while it lasts. While a part stays, its main part is shown none of
// the person's lines in that chat; from the moment it ends, all that is still open there is the main part's again. So the end
// says, in one transaction, what is no longer open and what is:
//   answered – the person's lines the part read (after `from`, up to `seen`) are settled in the agent's open lines
//              (context/orders.ts), else ten days of answered lines come back to the main part at once;
//   unread   – lines meant for this agent that the part did not get to: one wake names them. It carries a note, because a
//              plain one is dropped as stale when the main part has read that chat meanwhile (agents/dispatch-groups.ts).
// Own file: orders.ts asks stays.ts who holds a chat, and the end needs orders.ts.
// Owns: what an ended stay leaves behind. Never: a split's row or its result (runner.ts, results.ts tell the main part).

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { settleOrders } from '../context/orders.ts';
import { messageRef } from '../context/message-ref.ts';
import { dropStay, due, stayOf, type Stay, type StayNote } from './stays.ts';

/** The most lines the wake names one by one. */
const NAMED = 12;
/** The most lines looked through for them. */
const LOOKED = 200;

export interface StayEnd {
  stay: Stay;
  /** The person's lines settled here, first and last, for the part's result ("3.1.70 #12 to #40"). */
  answered?: { first: number; last: number; count: number };
  /** Lines that nobody has read yet are left, and the main part has a wake that names them. */
  left: boolean;
  /** What it was told and no turn of it that ended well has had. */
  notes: StayNote[];
}

/**
 * The agent's read mark follows the part's bookmark. Only from `from` on: below it stand lines the main turn that began the
 * stay was given, and until that turn has ended well they are not read.
 */
export function readAlong(s: Pick<RuntimeServices, 'chats'>, stay: Pick<Stay, 'agentId' | 'conversationId' | 'from' | 'seen'>): void {
  const member = s.chats.get(stay.conversationId) && s.chats.members(stay.conversationId).find((one) => one.memberId === stay.agentId);
  if (member && member.readSeq >= stay.from && member.readSeq < stay.seen) s.chats.markRead(stay.conversationId, stay.agentId, stay.seen);
}

/**
 * The part no longer stays: it ended, let go of its place, or the task went elsewhere. `title` is how the main part knows
 * it; `wake: false` when what is left there is no longer this agent's. Undefined when it stayed nowhere.
 */
export function endStay(s: RuntimeServices, splitId: string, title: string, options: { wake?: false } = {}): StayEnd | undefined {
  return s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (!stay) return undefined;
    const { agentId, conversationId, taskId, from, seen, rung, notes } = stay;
    dropStay(s.db, stay);
    readAlong(s, stay);
    const persons = s.db.all<{ id: string; seq: number }>(
      `SELECT id, seq FROM messages WHERE conversation_id = ? AND seq > ? AND seq <= ? AND author_kind = 'human' AND kind IN ('text', 'answer')
         AND state <> 'streaming' ORDER BY seq`, [conversationId, from, seen]);
    if (persons.length) settleOrders(s, agentId, { done: persons.map((line) => line.id) });
    const left = options.wake !== false && due(s.db, stay);
    if (left) {
      const refs = s.chats.messages(conversationId, { afterSeq: seen, limit: LOOKED })
        .filter((m: Message) => m.seq <= rung && m.authorId !== agentId && m.kind !== 'status' && m.state !== 'streaming').map(messageRef);
      const more = refs.length - NAMED;
      s.wakes.wake({
        agentId, reason: 'message', conversationId, ...(taskId ? { taskId } : {}),
        note: `My part "${title}" stayed here and has ended. These lines came for me and it has not read them, so I answer them now: ${refs.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more after them` : ''}.`,
      });
    }
    return {
      stay, left, notes,
      ...(persons.length ? { answered: { first: Number(persons[0]!.seq), last: Number(persons.at(-1)!.seq), count: persons.length } } : {}),
    };
  });
}
