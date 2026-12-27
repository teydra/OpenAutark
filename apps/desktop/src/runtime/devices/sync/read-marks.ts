// The owner's read marks as they come from another PC (kinds/rows.ts 'reads', tables.ts conversations `merged`). A mark names the
// last line read there and moves the cursor here onto that line's place, never back; one naming a line that is not here
// yet waits for it. Two PCs that were apart hold their lines in another order, so a line nobody has seen can stand before the
// named one here. A mark older than the one here stops before an unread line with a higher change counter or a later
// creation time. Disconnected PCs can count at different rates; when either says the line came later, keep its dot.
// Owns: taking a mark and the marks that wait. Never: which version wins (apply.ts), what travels (kinds/rows.ts), or the
// cursor's own rules (chat/conversation-repo.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { ConversationRepo } from '../../chat/conversation-repo.ts';
import { UNREAD_SQL } from '../../chat/message-repo.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Apply, Wire } from './tables.ts';

/** Marks that named a line not here yet: `<chat>/<member>` → that line's id, or [id, counter] for an older mark. updated_at is the mark's own time. */
export const READ_WAITS = 'sync.read';

/** The place of the first line unread here, before the named one, that a mark made at `older` cannot know. */
function unseen(db: Db, chat: string, member: string, messageId: string, older: number, at: number): number | undefined {
  const row = db.get<{ seq: number }>(
    `SELECT seq FROM messages WHERE conversation_id = ? AND seq > (SELECT read_seq FROM members WHERE conversation_id = ? AND member_id = ?)
       AND seq < (SELECT named.seq FROM messages named WHERE named.id = ?) AND ${UNREAD_SQL}
       AND (created_at > ? OR (SELECT feed.l FROM feed WHERE feed.kind = 'messages' AND feed.id = messages.id) > ?)
       ORDER BY seq LIMIT 1`,
    [chat, chat, member, messageId, member, member, at, older]);
  return row && Number(row.seq);
}

function take(db: Db, chat: string, member: string, messageId: string, at: number, older?: number, on?: readonly unknown[]): ReturnType<ConversationRepo['takeRead']> {
  return new ConversationRepo(db).takeRead(chat, member, messageId, on, older === undefined ? undefined : unseen(db, chat, member, messageId, older, at));
}

/** The marks of a chat's members (`read_id`, `read_on`), each taken or left to wait; true when what is read here is further than one of them. */
export function takeMarks(row: Wire, { s, at = s.clock.now(), older }: Apply): boolean {
  let ahead = false;
  for (const member of Array.isArray(row.members) ? (row.members as Wire[]) : []) {
    if (typeof member.read_id !== 'string' || typeof member.member_id !== 'string') continue;
    const taken = take(s.db, String(row.id), member.member_id, member.read_id, at, older, Array.isArray(member.read_on) ? member.read_on : undefined);
    const waits = [READ_WAITS, `${row.id}/${member.member_id}`] as const; // the later one, when two wait
    if (taken === 'missing' && !s.db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ? AND updated_at > ?', [...waits, at])) new KvRepo(s.db).set(...waits, older === undefined ? member.read_id : [member.read_id, older], at);
    ahead ||= taken === 'ahead';
  }
  return ahead;
}

/** What a waiting mark names, and its time when it is an older one. */
const named = (value: unknown): [id: string, older?: number] => (Array.isArray(value) ? [String(value[0]), Number(value[1])] : [String(value)]);

/** A line just arrived: the marks that waited for it move onto it (it is the last one here, so none is further). */
export function readWaits(s: RuntimeServices, chat: string, messageId: string): void {
  const waiting = s.db.all<{ key: string; value: string; updated_at: number }>('SELECT key, value, updated_at FROM kv WHERE ns = ? AND substr(key, 1, ?) = ?', [READ_WAITS, chat.length + 1, `${chat}/`]);
  for (const { key, value, updated_at } of waiting) {
    const [id, older] = named(JSON.parse(value));
    if (id !== messageId) continue;
    void take(s.db, chat, key.slice(chat.length + 1), id, updated_at, older);
    new KvRepo(s.db).delete(READ_WAITS, key);
  }
}

/** Ids moved (feed.ts renamed): the marks wait on, under the new ones. */
export function waitsRenamed(db: Db, now: (id: string) => string): void {
  const kv = new KvRepo(db), waiting = kv.list(READ_WAITS);
  for (const { key } of waiting) kv.delete(READ_WAITS, key); // all first: an old id can be another chat's new one
  for (const { key, value, updatedAt } of waiting) {
    const [id, older] = named(value);
    kv.set(READ_WAITS, key.split('/').map(now).join('/'), older === undefined ? now(id) : [now(id), older], updatedAt);
  }
}
