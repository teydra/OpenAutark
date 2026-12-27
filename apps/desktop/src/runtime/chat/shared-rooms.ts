// Shared rooms (owner 26.12.2026: the agents' work on one feature belongs in one chat he can find): a task's room
// (tasks/thread.ts) of agents only, in which at least two different agents wrote a text line. The window lists these on top of "Team
// activity"; a room only one agent writes in stays with its task alone.
// Owns: that rule, and which rooms chats.list gives with `rooms`. Never: a read policy of its own (people/access.ts,
// rpc/actor.ts) or where the window draws them (ui/chat/team-activity.ts).

import { matchesQuery } from '../../shared/text/normalize.ts';
import { json, type Db } from '../db/database.ts';
import { COMPANY_CHAT, isCeo, readableTasksSql } from '../people/access.ts';

/** How many shared rooms a window gets, the newest first. */
export const SHARED_ROOMS = 40;

/** SQL: no other member and two or more agents wrote text in the conversation whose id is the column `id`. */
export const sharedSql = (id: string): string =>
  `(NOT EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = ${id} AND m.left_at IS NULL AND m.kind <> 'agent')
    AND EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = ${id} AND m.left_at IS NULL)
    AND (SELECT COUNT(*) FROM (SELECT DISTINCT x.author_id FROM messages x WHERE x.conversation_id = ${id} AND x.kind = 'text' AND x.author_kind = 'agent' LIMIT 2)) = 2)`;

/** An agents-only room has no person as a member. A second CEO must read both the company chat and the task.
 * Count only matching rooms: a newer private room (or a search miss) never displaces an older result. */
export function sharedRooms(db: Db, limit = SHARED_ROOMS, options: {
  personId?: string; search?: string; nameOf?: (id: string) => string | undefined;
} = {}): string[] {
  const { personId, nameOf } = options;
  if (limit <= 0 || (personId !== undefined && !isCeo(db, personId))) return [];
  const task = personId !== undefined ? readableTasksSql(personId) : undefined;
  const search = options.search?.trim();
  // Only a search needs names. Match the task title and active agents just as chats.list matches a chat's title and members.
  const names = search ? `, t.title, (SELECT json_group_array(m.member_id) FROM members m WHERE m.conversation_id = c.id AND m.left_at IS NULL) AS agents` : '';
  const rows = db.all<{ id: string; title?: string; agents?: string }>(
    `SELECT c.id${names} FROM conversations c JOIN tasks t ON t.id = c.id
     WHERE c.archived_at IS NULL AND COALESCE(json_extract(c.settings, '$.peopleChat'), 0) = 0
       AND json_extract(c.settings, '$.system') IS NULL AND COALESCE(json_extract(c.settings, '$.room'), 0) = 0
       ${task ? `AND ${COMPANY_CHAT} AND ${task.sql}` : ''} AND ${sharedSql('c.id')}
     ORDER BY (SELECT x.created_at FROM messages x WHERE x.conversation_id = c.id AND x.kind = 'text' AND x.author_kind = 'agent' ORDER BY x.seq DESC LIMIT 1) DESC, c.id LIMIT ?`,
    [...(task?.params ?? []), search ? -1 : limit],
  );
  if (!search) return rows.map((row) => row.id);
  const agents = new Map<string, string>();
  const name = (id: string): string => {
    if (!agents.has(id)) agents.set(id, nameOf?.(id) ?? id);
    return agents.get(id)!;
  };
  const ids: string[] = [];
  for (const row of rows) {
    if (matchesQuery([row.title, ...json<string[]>(row.agents, []).map(name)].join(' '), search)) ids.push(row.id);
    if (ids.length >= limit) break;
  }
  return ids;
}
