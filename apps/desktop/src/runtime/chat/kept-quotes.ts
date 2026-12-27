// When a task's room gets a quote (tasks/thread.ts keepLine) or new readers, keep the words only if every reader can
// read the original. Check the room as it is, not a list of changes: an owner posting, a new CEO and a room coming
// from another PC can each bring readers without an invitation. The change and the link are written in one transaction.
// Owns: this rule and the words giving way to a link. Never: decides who joins, or changes the original line.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Message } from '../../shared/model/chat.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { LINE_ELSEWHERE } from '../../shared/model/kept-line.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Row } from '../db/database.ts';
import { isSeat } from '../devices/sync/home.ts';
import { ceosReading, chatAccess } from '../people/access.ts';
import { ConversationRepo } from './conversation-repo.ts';
import { MessageRepo } from './message-repo.ts';

type QuoteDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'bus'>>;

/** A person's line kept in a thread (tools/builtin/tasks-util.ts keepPersonLine): where, which line, whose, when. */
export interface KeptQuote { conversationId: string; messageId: string; seq: number; authorId: string; at: number }

/** Every one of `people` reads the line `quote` names in the chat it was written in (the owner reads every chat). */
export function readQuote(s: QuoteDeps, people: readonly string[], quote: Pick<KeptQuote, 'conversationId' | 'at'>): boolean {
  const chat = new ConversationRepo(s.db).get(quote.conversationId);
  return people.every((id) => {
    if (id === HUMAN_ID) return true;
    const access = chat ? chatAccess(s.db, id, chat) : undefined;
    return access !== undefined && typeof quote.at === 'number' && quote.at >= access.from;
  });
}

/** The people in this room and each CEO who reads it without joining. */
export const readersOf = (s: QuoteDeps, id: string): string[] => [...new Set([
  ...new ConversationRepo(s.db).members(id).filter((member) => member.kind === 'human').map((member) => member.memberId),
  ...ceosReading(s.db, id),
])];

/** For a line about to be written here. An old copy from another PC never turns a link back into words. */
export function linkQuote(s: QuoteDeps, line: Message, previous?: Message, people?: string[]): boolean {
  const status = line.kind === 'status' ? line.meta.status : undefined;
  const quote = status?.details?.quote as KeptQuote | undefined;
  if (!quote || !status || status.text === LINE_ELSEWHERE) return false;
  // A member's PC gets the company's decision. It has only part of the history and its own names for the people.
  if (!people && isSeat(s.db)) return false;
  const before = previous?.meta.status;
  if (!(before?.details?.quote && before.text === LINE_ELSEWHERE)
    && readQuote(s, people ?? readersOf(s, line.conversationId), quote)) return false;
  line.body = LINE_ELSEWHERE;
  status.text = LINE_ELSEWHERE;
  return true;
}

const WHOLE = `kind = 'status' AND json_extract(meta, '$.status.details.quote') IS NOT NULL AND json_extract(meta, '$.status.text') <> ?`;

/** Check a changed room. Keep id, sequence, time and quote reference. No new line, even if two PCs do this together.
 * Nothing leaves the transaction before it is kept. */
export function settleQuotes(s: QuoteDeps, id: string): void {
  const rows = s.db.all<Row>(`SELECT * FROM messages WHERE conversation_id = ? AND ${WHOLE} ORDER BY seq`, [id, LINE_ELSEWHERE]);
  if (!rows.length || isSeat(s.db)) return;
  const people = readersOf(s, id);
  const messages = new MessageRepo(s.db);
  s.db.tx(() => {
    for (const row of rows) {
      const line = toMessage(row);
      if (!linkQuote(s, line, undefined, people)) continue;
      messages.update(line);
      s.db.afterCommit(() => s.bus?.emit('message.updated', line));
    }
  });
}

/** At startup and when another CEO starts reading company rooms. A member's PC only has part of the company history. */
export function settleAllQuotes(s: QuoteDeps): void {
  if (isSeat(s.db)) return;
  const rooms = s.db.all<{ id: string }>(`SELECT DISTINCT conversation_id AS id FROM messages WHERE ${WHOLE}`, [LINE_ELSEWHERE]);
  for (const { id } of rooms) settleQuotes(s, id);
}
