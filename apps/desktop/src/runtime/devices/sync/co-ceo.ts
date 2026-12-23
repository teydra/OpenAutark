// What another CEO of the company reads here, asked before this PC does something for their PC in a chat (the Stop of a run
// and the live runs, live.ts and notices.ts). The rule is the one of their phone (people/access.ts): a member reads their
// chat, a CEO the company's chats. On a PC of another CEO the company's first CEO has the record id `human`, which there
// also names that PC's own person: for them the company's chats count, and one that names both by their own ids.
// Owns: these two reads. Never: writes, or what the sync carries (access.ts).

import type { Conversation } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { json } from '../../db/database.ts';
import { OWNER_REF, selfNumbers, userByNumber } from '../../numbers/store.ts';
import { chatAccess, companyChat, membership } from '../../people/access.ts';

type Db = RuntimeServices['db'];

/** Whether the CEO `person` (home.ts pcPerson) reads the chat `chatId` of this PC. */
export function ceoReads(db: Db, person: string, chatId: string | undefined): boolean {
  if (!chatId) return false;
  if (person === OWNER_REF) return companyChat(db, chatId) || namesBoth(db, chatId);
  const row = db.get<{ settings: string | null }>('SELECT settings FROM conversations WHERE id = ?', [chatId]);
  return row !== undefined && chatAccess(db, person, { id: chatId, settings: json<Conversation['settings']>(row.settings ?? '{}', {}) }) !== undefined;
}

/** Whether the chat has the first CEO and, by their own id, this PC's person: `human` is the first CEO there, no second name of this one. */
function namesBoth(db: Db, chatId: string): boolean {
  const self = selfNumbers(db)?.user;
  const me = self === undefined ? undefined : userByNumber(db, self)?.ref;
  return me !== undefined && me !== OWNER_REF && [OWNER_REF, me].every((one) => membership(db, one, chatId) !== undefined);
}

/** The chat a run of this PC belongs to; undefined for work outside a chat and a run not stored yet. */
export function chatOfRun(db: Db, runId: string): string | undefined {
  return db.get<{ chat: string | null }>('SELECT conversation_id AS chat FROM runs WHERE id = ?', [runId])?.chat ?? undefined;
}
