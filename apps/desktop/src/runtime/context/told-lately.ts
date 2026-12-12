// "## Told the person lately" of the live part (06.12.2026, owner: "dass praktisch mir zwei Leute selber in verschiedenen
// Chats schreiben und das ist halt Überfüllung für mich"): one voice per topic across chats. What my colleagues told a person
// in the last WINDOW_MS – one line per send, newest last, at most MAX_LINES: when, who, where (every chat it went to,
// 12.12.2026: one post to four threads stood four times), the first words –, from every chat a person is in, also the ones I am
// not in, so a second agent sees what the person already heard before writing about the same thing. Only agents' normal
// lines: never a person's words, no quiet or status line, none of mine – and only rows the run's principal may read
// (scopeOf, Rebuild A §2): a line it may not see brings neither its words nor its chat's name.
// Owns: that section's query and lines. Never: more than the first words of a line, or a person's own lines.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { scopeOf, type ScopeOf } from '../ranges/scope.ts';
import { clockText, profileZone } from './time.ts';

/** How far back the section looks. */
export const WINDOW_MS = 30 * 60_000;
/** Lines shown at most (the newest). */
export const MAX_LINES = 8;
/** First words shown of each line. */
export const FIRST_WORDS = 90;
/** Copies without a send id (posted before 12.12.2026) are one send only this close together (on the data of that day every
 *  such set lay within 2 seconds); the same words later are another line. */
export const SAME_SEND_MS = 5_000;

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'people' | 'tasks'>>;

/** Who the section is read by: the run's principal, and the rule that names a row's scope. */
export interface Reader {
  principal: NonNullable<ReturnType<ScopeOf>>;
  scopeOf?: ScopeOf;
}

/** Agents' normal lines since `since` in chats with a person among their members, newest first, none by `agentId` – those the
 *  reader may see. All of the window's: the cap counts sends, after they are put together. */
function recentLines(services: Services, agentId: string, since: number, reader: Reader): Message[] {
  const scope = reader.scopeOf ?? scopeOf;
  return services.db.all<Record<string, unknown>>(
    `SELECT m.* FROM conversations c JOIN messages m ON m.conversation_id = c.id
     WHERE c.last_message_at >= ? AND c.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = c.id AND mb.kind = 'human' AND mb.left_at IS NULL)
       AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id != ? AND m.kind = 'text' AND m.silent = 0
       AND m.state = 'final' AND trim(m.body) != ''
     ORDER BY m.created_at DESC, m.rowid DESC`,
    [since, since, agentId],
  ).map(toMessage).filter((message) => {
    const of = scope(services.db, message);
    return of === 'company' || of === reader.principal;
  });
}

/** Where a line was said, as the reader needs it: "a 1:1 with Gerd", or `ch_… "Title"`. */
function where(services: Services, chatId: string, authorId: string): string {
  const active = services.chats.members(chatId).filter((member) => !member.leftAt);
  const person = active.find((member) => member.kind === 'human');
  if (active.length === 2 && person) return `a 1:1 with ${memberName(services, person.memberId) ?? (person.memberId === HUMAN_ID ? 'the person' : 'a person')}`;
  const title = excerpt(chatTitleFor(services, chatId, authorId), 60);
  return title ? `${chatId} "${title}"` : chatId;
}

/** One send: its newest copy and every chat it stands in. */
interface Send { row: Message; id?: string; chats: Set<string> }

/** The newest MAX_LINES sends since `since`, oldest first. One send is the copies with one send id (agents/chat-line.ts);
 *  copies from before the id: the same words of the same colleague within SAME_SEND_MS. */
function toldSends(services: Services, agentId: string, since: number, reader: Reader): Array<{ row: Message; chats: string[] }> {
  const sends: Send[] = [];
  for (const row of recentLines(services, agentId, since, reader)) { // newest first
    const id = typeof row.meta.send === 'string' ? row.meta.send : undefined;
    const known = sends.find((send) => id !== undefined ? send.id === id
      : send.id === undefined && send.row.authorId === row.authorId && send.row.body.trim() === row.body.trim() && send.row.createdAt - row.createdAt <= SAME_SEND_MS);
    if (known) known.chats.add(row.conversationId);
    else if (sends.length < MAX_LINES) sends.push({ row, ...(id !== undefined ? { id } : {}), chats: new Set([row.conversationId]) });
  }
  return sends.reverse().map(({ row, chats }) => ({ row, chats: [...chats].reverse() }));
}

/** The section, '' when no colleague told a person anything the reader may see within WINDOW_MS. */
export function toldLatelySection(services: Services, agentId: string, reader: Reader): string {
  const said = toldSends(services, agentId, services.clock.now() - WINDOW_MS, reader);
  if (!said.length) return '';
  const zone = profileZone(services);
  const lines = said.map(({ row, chats }) => {
    const author = memberName(services, row.authorId) ?? 'a colleague';
    const places = chats.map((chatId) => where(services, chatId, row.authorId)).join(', ');
    return `- ${clockText(row.createdAt, zone)} ${author} in ${places}: "${excerpt(row.body, FIRST_WORDS)}"`;
  });
  return ['## Told the person lately', 'What colleagues told a person in the last 30 minutes – before I write about the same thing, I add only what is new, where they said it.', ...lines].join('\n');
}
