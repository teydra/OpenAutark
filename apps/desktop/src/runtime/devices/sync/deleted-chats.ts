// A chat deleted on one PC of the company stays deleted on all: its removal stands whatever the versions say, so neither a
// PC that was away for weeks nor an older app that keeps or makes a row under that id brings it back. What still arrives
// for such a chat is left out, and its line in the change list is never pruned (prune.ts). A task's room is no such chat:
// it is made again under its task's id when it is needed (tasks/thread.ts). A member's PC takes the company's word on both,
// but for the first meeting of the person's own company (own-room.ts).
// Two PCs set up apart each made the meeting a company starts with under one id (chat/company-room.ts): where they meet,
// the one nobody touched yet gives way, so joining a company never takes back what its meeting became.
// Owns: these rules, and settling at the start what an older app kept. Never: decides access or applies a line (apply.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { errorText } from '../basics.ts';
import type { Feed } from './feed.ts';
import { isSeat, selfId } from './home.ts';
import { staysOwn, untouched } from './own-room.ts';

type Row = Record<string, unknown>;

export const taskRoom = (db: Db, id: string): boolean =>
  Boolean(db.get("SELECT 1 FROM tasks WHERE id = ? UNION ALL SELECT 1 FROM feed WHERE kind = 'tasks' AND id = ?", [id, id]));

/** Chat `id` was deleted and stays so: nothing is taken for it any more. */
export const chatDeleted = (db: Db, id: string): boolean =>
  Boolean(db.get("SELECT 1 FROM feed WHERE kind = 'conversations' AND id = ? AND gone = 1", [id])) && !taskRoom(db, id) && !isSeat(db);

/** What stands of chat `id`, whatever the versions say (kind.ts `stands`); `gone`: it was removed here. */
export function chatStands(db: Db, id: string, came: Row | null, gone: boolean): 'here' | 'came' | undefined {
  if (gone) return came && !taskRoom(db, id) ? 'here' : undefined;
  if (!came) return taskRoom(db, id) ? undefined : 'came';
  const here = db.get<Row>('SELECT created_by, settings, created_at, updated_at FROM conversations WHERE id = ?', [id]);
  if (!here) return undefined;
  const [ours, theirs] = [untouched(here), untouched(came)];
  if (ours && !theirs) return 'came';
  if (!theirs || isSeat(db)) return undefined; // a member's PC never holds its own against the company
  if (!ours) return 'here';
  if (here.created_at === came.created_at) return undefined;
  return Number(here.created_at) < Number(came.created_at) ? 'here' : 'came'; // two untouched ones: the first
}

/**
 * An app up to 0.3.76-beta.2 noted the removal of the default meeting and kept the row: it goes with the first start after.
 * Where that app noted the employer's removal at the meeting of the person's own company, theirs stays and its line says so.
 */
export function dropDeletedChats(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock' | 'log'>, feed: Feed): void {
  for (const { id, by } of s.db.all<{ id: string; by: string }>("SELECT c.id, f.by FROM conversations c JOIN feed f ON f.kind = 'conversations' AND f.id = c.id AND f.gone = 1")) {
    if (taskRoom(s.db, id)) continue;
    if (staysOwn(s.db, id, by)) { feed.put('conversations', id, { l: feed.clock(), at: s.clock.now(), by: selfId(s.db) }); continue; }
    try { s.chats.remove(id); } catch (error) { s.log.warn('deleted chat not removed', { id, error: errorText(error) }); }
  }
}
