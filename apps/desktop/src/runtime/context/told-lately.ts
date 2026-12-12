// "## Told the person lately" of the live part (06.12.2026, owner: "dass praktisch mir zwei Leute selber in verschiedenen
// Chats schreiben und das ist halt Überfüllung für mich"): one voice per topic across chats. What my colleagues told a person
// in the last WINDOW_MS – one line per message, newest last, at most MAX_LINES: when, who, where (every chat it went to,
// 12.12.2026: one post to four threads stood four times), the first words –, from every chat a person is in, also the ones I am not in, so a second agent sees what the person already heard before writing about the
// same thing. Only agents' normal lines: never a person's words, no quiet or status line, none of mine.
// Owns: that section's query and lines. Never: more than the first words of a line, or a person's own lines.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { clockText, profileZone } from './time.ts';

/** How far back the section looks. */
export const WINDOW_MS = 30 * 60_000;
/** Lines shown at most (the newest). */
export const MAX_LINES = 8;
/** First words shown of each line. */
export const FIRST_WORDS = 90;
/** Rows read for them: one message stands once in every chat it went to. */
const MAX_ROWS = MAX_LINES * 8;

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'people' | 'tasks'>>;

interface Row { conversation_id: string; author_id: string; body: string; created_at: number }

/** Agents' normal lines since `since` in chats with a person among their members, newest first, none by `agentId`. */
function recentLines(services: Services, agentId: string, since: number): Row[] {
  return services.db.all<Row>(
    `SELECT m.conversation_id, m.author_id, m.body, m.created_at FROM conversations c JOIN messages m ON m.conversation_id = c.id
     WHERE c.last_message_at >= ? AND c.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = c.id AND mb.kind = 'human' AND mb.left_at IS NULL)
       AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id != ? AND m.kind = 'text' AND m.silent = 0
       AND m.state = 'final' AND trim(m.body) != ''
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
    [since, since, agentId, MAX_ROWS],
  );
}

/** Where a line was said, as the reader needs it: "a 1:1 with Gerd", or `ch_… "Title"`. */
function where(services: Services, chatId: string, authorId: string): string {
  const active = services.chats.members(chatId).filter((member) => !member.leftAt);
  const person = active.find((member) => member.kind === 'human');
  if (active.length === 2 && person) return `a 1:1 with ${memberName(services, person.memberId) ?? (person.memberId === HUMAN_ID ? 'the person' : 'a person')}`;
  const title = excerpt(chatTitleFor(services, chatId, authorId), 60);
  return title ? `${chatId} "${title}"` : chatId;
}

/** The newest MAX_LINES messages since `since`, oldest first: the same words of the same colleague are one, with every chat they stand in. */
function toldMessages(services: Services, agentId: string, since: number): Array<{ row: Row; chats: string[] }> {
  const said = new Map<string, { row: Row; chats: Set<string> }>();
  for (const row of recentLines(services, agentId, since)) { // newest first
    const key = `${row.author_id}\n${row.body.trim()}`;
    const known = said.get(key);
    if (known) known.chats.add(row.conversation_id);
    else if (said.size < MAX_LINES) said.set(key, { row, chats: new Set([row.conversation_id]) });
  }
  return [...said.values()].reverse().map(({ row, chats }) => ({ row, chats: [...chats].reverse() }));
}

/** The section, '' when no colleague told a person anything within WINDOW_MS. */
export function toldLatelySection(services: Services, agentId: string): string {
  const said = toldMessages(services, agentId, services.clock.now() - WINDOW_MS);
  if (!said.length) return '';
  const zone = profileZone(services);
  const lines = said.map(({ row, chats }) => {
    const author = memberName(services, row.author_id) ?? 'a colleague';
    const places = chats.map((chatId) => where(services, chatId, row.author_id)).join(', ');
    return `- ${clockText(row.created_at, zone)} ${author} in ${places}: "${excerpt(row.body, FIRST_WORDS)}"`;
  });
  return ['## Told the person lately', 'What colleagues told a person in the last 30 minutes – before I write about the same thing, I add only what is new, where they said it.', ...lines].join('\n');
}
