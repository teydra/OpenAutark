// "## Told the person lately" of the live part (06.12.2026, owner: "dass praktisch mir zwei Leute selber in verschiedenen
// Chats schreiben und das ist halt Überfüllung für mich"): one voice per topic across chats. What my colleagues told a person
// in the last WINDOW_MS – one line per send, newest last, at most MAX_LINES: when, who, where (every chat it went to,
// 12.12.2026: one post to four threads stood four times), the first words –, from every chat a person is in, also the ones I am
// not in, so a second agent sees what the person already heard before writing about the same thing. Only agents' normal
// lines: never a person's words, no quiet or status line, none of mine – and only rows the run's principal may read
// (scopeOf, Rebuild A §2): a line it may not see brings neither its words nor its chat's name.
// One send is only what carries one explicit send id (agents/chat-line.ts: a block or a chat.send call to several chats) from
// one author with one text; every other row – an old one without an id, a second call with the same words – is a send of its
// own, keyed by its row, never merged by its words or its time (12.12.2026, review).
// NOT in the live prompt (prompt-volatile.ts does not build it) until real row authorization (Rebuild A 0P) is the reader's rule:
// no default reader here, the caller names the principal and its scope rule.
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
interface Send { row: Message; chats: Set<string> }

/** What puts rows into one send: the same explicit send id, the same author, the same words. A row without a usable id is
 *  its own send, keyed by its row id – never by its words or its time. */
function sendKey(row: Message): string {
  const id = typeof row.meta.send === 'string' ? row.meta.send.trim() : '';
  return id ? `send:${row.authorId}\u0000${id}\u0000${row.body.trim()}` : `row:${row.id}`;
}

/** The newest MAX_LINES sends since `since`, oldest first, the cap counted after the rows are grouped. */
function toldSends(services: Services, agentId: string, since: number, reader: Reader): Array<{ row: Message; chats: string[] }> {
  const sends: Send[] = [];
  const byKey = new Map<string, Send>();
  for (const row of recentLines(services, agentId, since, reader)) { // newest first
    const key = sendKey(row);
    const known = byKey.get(key);
    if (known) known.chats.add(row.conversationId);
    else if (sends.length < MAX_LINES) {
      const send = { row, chats: new Set([row.conversationId]) };
      byKey.set(key, send);
      sends.push(send);
    }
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
