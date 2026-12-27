// A person's line kept as a quote in a task's room (tasks/thread.ts keepLine): who reads its words there, and taking them
// back when somebody comes to read the room who does not read the chat they were written in (R1.1). Every member change
// goes through ChatService.setMembers, which asks here, so it holds at each door: a person's, the owner's, an agent's
// tool, a call, and somebody who leaves.
// Owns: that rule and the link-only line in the place of a whole one. Never: writes a quote or decides who is in a room.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Member } from '../../shared/model/chat.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { LINE_ELSEWHERE } from '../../shared/model/kept-line.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db, Row } from '../db/database.ts';
import { ceosReading, chatAccess } from '../people/access.ts';

type QuoteDeps = Pick<RuntimeServices, 'db' | 'chats'>;

/** A person's line kept in a thread (tools/builtin/tasks-util.ts keepPersonLine): where, which line, whose, when. */
export interface KeptQuote { conversationId: string; messageId: string; seq: number; authorId: string; at: number }

/** Every one of `people` reads the line `quote` names in the chat it was written in (the owner reads every chat). */
export function readQuote(s: QuoteDeps, people: readonly string[], quote: Pick<KeptQuote, 'conversationId' | 'at'>): boolean {
  const chat = s.chats.get(quote.conversationId);
  return people.every((id) => {
    if (id === HUMAN_ID) return true;
    const access = chat ? chatAccess(s.db, id, chat) : undefined;
    return access !== undefined && typeof quote.at === 'number' && quote.at >= access.from;
  });
}

/**
 * Who may read chat `id` now and possibly did not before its members changed from `before` to `after`: the people who
 * joined, and each CEO it is open to without being in it – a second agent who joins, or a person who leaves, can make it a
 * company chat (people/access.ts ceosReading).
 */
export function newReaders(db: Db, id: string, before: readonly Member[], after: readonly Member[]): string[] {
  const active = (members: readonly Member[]) => members.filter((member) => member.leftAt === undefined).map((member) => member.memberId);
  const were = new Set(active(before));
  return [...new Set([...active(after).filter((memberId) => !were.has(memberId)), ...ceosReading(db, id)])];
}

/**
 * For the people among `readers`: each line quoted in chat `id` whole from a chat one of them does not read gives way to
 * its link-only line (same quote, LINE_ELSEWHERE) – its words stay where they were written. However old the line is.
 */
export function keepQuotesFor(s: QuoteDeps, id: string, readers: readonly string[]): void {
  const people = readers.filter((reader) => isPersonId(reader));
  if (!people.length) return;
  const quoted = s.db.all<Row>(
    `SELECT * FROM messages WHERE conversation_id = ? AND kind = 'status' AND json_extract(meta, '$.status.details.quote') IS NOT NULL ORDER BY seq`, [id],
  ).map(toMessage);
  for (const line of quoted) {
    const status = line.meta.status;
    const quote = status?.details?.quote as KeptQuote | undefined;
    if (!status || !quote || status.text === LINE_ELSEWHERE || readQuote(s, people, quote)) continue;
    s.chats.removeMessage(line.id, SYSTEM_ID);
    s.chats.status(id, { ...status, text: LINE_ELSEWHERE }, { authorId: line.authorId, taskId: line.taskId ?? id });
  }
}
