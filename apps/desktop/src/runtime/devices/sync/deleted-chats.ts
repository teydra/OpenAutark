// A chat deleted on one PC of the company stays deleted on all: its removal stands whatever the versions say, so neither a
// PC that was away for weeks nor an older app that keeps or makes a row under that id brings it back. What still arrives
// for such a chat is left out, and its line in the change list is never pruned (prune.ts). A task's room is no such chat:
// it is made again under its task's id when it is needed (tasks/thread.ts). A member's PC takes the company's word on both.
// Two PCs set up apart each made the meeting a company starts with under one id (chat/company-room.ts): where they meet,
// the one nobody touched yet gives way, so joining a company never takes back what its meeting became.
// Owns: these rules, and removing at the start what an older app kept. Never: decides access or writes a line (apply.ts).

import type { RuntimeServices } from '../../contracts.ts';
import { json, type Db } from '../../db/database.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { errorText } from '../basics.ts';
import { isSeat } from './home.ts';

type Row = Record<string, unknown>;

const taskRoom = (db: Db, id: string): boolean =>
  Boolean(db.get("SELECT 1 FROM tasks WHERE id = ? UNION ALL SELECT 1 FROM feed WHERE kind = 'tasks' AND id = ?", [id, id]));

/** Chat `id` was deleted and stays so: nothing is taken for it any more. */
export const chatDeleted = (db: Db, id: string): boolean =>
  Boolean(db.get("SELECT 1 FROM feed WHERE kind = 'conversations' AND id = ? AND gone = 1", [id])) && !taskRoom(db, id) && !isSeat(db);

/** The meeting a company starts with, as its setup made it: not renamed, not changed, nothing said in it. */
const untouched = (row: Row): boolean =>
  row.created_by === SYSTEM_ID && row.updated_at === row.created_at && json<ConversationSettings>(row.settings as string, {}).room === true;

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

/** An app up to 0.3.76-beta.2 noted the removal of the default meeting and kept the row: it goes with the first start after. */
export function dropDeletedChats(s: Pick<RuntimeServices, 'db' | 'chats' | 'log'>): void {
  for (const { id } of s.db.all<{ id: string }>("SELECT c.id FROM conversations c JOIN feed f ON f.kind = 'conversations' AND f.id = c.id AND f.gone = 1")) {
    if (!taskRoom(s.db, id)) try { s.chats.remove(id); } catch (error) { s.log.warn('deleted chat not removed', { id, error: errorText(error) }); }
  }
}
