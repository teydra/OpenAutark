// What another CEO of the company reads here, asked before this PC does something for their PC in a chat (the Stop of a run
// and the live runs, live.ts and notices.ts; what an agent has had, had-ask.ts). The rule is the one of their phone
// (people/access.ts): a member reads their chat, a CEO the company's chats. Their own chat with one agent counts too: its row
// says only `human`, so whose it is comes from chat/own-pair.ts. On a PC of another CEO the company's first CEO has the
// record id `human`, which there also names that PC's own person: for them the company's chats count, their own ones, and
// one that names both by their own ids. A restricted meeting is read by the CEOs invited to it and nobody else.
// Owns: these two reads. Never: writes, or what the sync carries (access.ts).

import type { Conversation } from '../../../shared/model/chat.ts';
import { inMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import { ownChats, type OwnDeps } from '../../chat/own-pair.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { json } from '../../db/database.ts';
import { OWNER_REF, selfNumbers, userByNumber } from '../../numbers/store.ts';
import { chatAccess, companyChat, membership } from '../../people/access.ts';

type Db = RuntimeServices['db'];

/** Whether the CEO `person` (home.ts pcPerson) reads the chat `chatId` of this PC. */
export function ceoReads(s: OwnDeps, person: string, chatId: string | undefined): boolean {
  if (!chatId) return false;
  return byRow(s.db, person, chatId) || ownChats(s)?.inChat(chatId) === person;
}

/** Whether the chat's rows alone say it: they are a member by their own id, it is a chat of the company, or a restricted meeting they are invited to. */
function byRow(db: Db, person: string, chatId: string): boolean {
  const row = db.get<{ settings: string | null }>('SELECT settings FROM conversations WHERE id = ?', [chatId]);
  const settings = json<Conversation['settings']>(row?.settings ?? '{}', {});
  if (isRestricted(settings)) return inMeeting(person, settings,
    db.all<{ memberId: string }>('SELECT member_id AS memberId FROM members WHERE conversation_id = ? AND left_at IS NULL', [chatId]));
  if (person === OWNER_REF) return companyChat(db, chatId) || namesBoth(db, chatId);
  return row !== undefined && chatAccess(db, person, { id: chatId, settings }) !== undefined;
}
/** Whether the chat has the first CEO and, by their own id, this PC's person: `human` is the first CEO there, no second name of this one. */
function namesBoth(db: Db, chatId: string): boolean {
  const self = selfNumbers(db)?.user;
  const me = self === undefined ? undefined : userByNumber(db, self)?.ref;
  return me !== undefined && me !== OWNER_REF && [OWNER_REF, me].every((one) => membership(db, one, chatId) !== undefined);
}

/** The task a stored run of this PC worked on (null: none, a turn in the chat); undefined for a run this PC does not know. */
export function taskOfRun(db: Db, runId: string): string | null | undefined {
  const row = db.get<{ task: string | null }>('SELECT task_id AS task FROM runs WHERE id = ?', [runId]);
  return row ? row.task ?? null : undefined;
}

/** The chat a run of this PC belongs to; undefined for work outside a chat and a run not stored yet. */
export function chatOfRun(db: Db, runId: string): string | undefined {
  return db.get<{ chat: string | null }>('SELECT conversation_id AS chat FROM runs WHERE id = ?', [runId])?.chat ?? undefined;
}
