// Sub-chats (B-078, owner 06.11.: "Chats, die unter der Überordnung von anderen Chats sind"). A sub-chat is a chat placed
// under another one (settings.parentId) – one level: its parent is a chat that exists, is not app-owned and is no
// sub-chat itself, and a chat with sub-chats of its own stays on top. A settings key only – nothing inherited after
// creation. A deleted chat puts its sub-chats back on top (chat/service.ts remove).
// Rebuild tasks P6 (30.11.2026): message threads are gone – a side topic that needs work is a task ("New task from this
// message"), a side talk a reply or a sub-chat; the threads that existed became plain sub-chats (migration 119), so
// parentId has one meaning.
// Owns: checking and writing parentId, listing a chat's children.
// Never: changes the members of an existing chat or nests deeper than one level.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Conversation } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';

type ChildDeps = Pick<RuntimeServices, 'db' | 'chats'>;

/** The ids of the chats directly under `parentId`. */
export function childrenOf(s: Pick<RuntimeServices, 'db'>, parentId: string): string[] {
  return s.db.all<{ id: string }>(`SELECT id FROM conversations WHERE json_extract(settings, '$.parentId') = ? ORDER BY created_at`, [parentId]).map((row) => row.id);
}

const isActive = (s: ChildDeps, chatId: string, memberId: string) =>
  s.chats.members(chatId).some((member) => member.memberId === memberId && member.leftAt === undefined);

function chatOf(s: ChildDeps, chatId: string): Conversation {
  const chat = s.chats.get(chatId);
  if (!chat) throw new WorkforceError('not_found', `Chat ${chatId} not found.`, { details: { conversationId: chatId } });
  return chat;
}

/** An agent acts only in chats it is a member of; the owner (and the system) in every chat. */
function checkMember(s: ChildDeps, chatId: string, by: string): void {
  if (by === HUMAN_ID || by === SYSTEM_ID || isActive(s, chatId, by)) return;
  throw new WorkforceError('forbidden', `I am not a member of chat ${chatId}.`, { details: { conversationId: chatId } });
}

/** Why `parentId` cannot hold `child` (see the header); undefined when it can. Wording in the voice of the one who tried. */
export function parentRefusal(s: ChildDeps, child: Conversation, parentId: string): string | undefined {
  if (parentId === child.id) return 'A chat sits under another chat, not under itself.';
  const parent = s.chats.get(parentId);
  if (!parent) return `Chat ${parentId} not found.`;
  if (parent.settings.system || child.settings.system) return 'This chat belongs to the app and stays where it is.';
  if (parent.settings.parentId) return 'That chat is itself a sub-chat; I put this one under its top chat instead (one level).';
  if (childrenOf(s, child.id).length) return 'This chat has sub-chats of its own, so it stays on top (one level).';
  return undefined;
}

/** Places `chatId` under `parentId` (null: back on top). The owner or a member of both chats does it. Returns the updated chat. */
export function setParent(s: ChildDeps, chatId: string, parentId: string | null, by: string): Conversation {
  const child = chatOf(s, chatId);
  checkMember(s, chatId, by);
  if (parentId === null) return child.settings.parentId ? s.chats.update(chatId, { settings: { parentId: undefined } }, by) : child;
  const why = parentRefusal(s, child, parentId);
  if (why) throw new WorkforceError(why.endsWith('not found.') ? 'not_found' : 'conflict', why, { details: { conversationId: chatId, parentId } });
  checkMember(s, parentId, by);
  if (child.settings.parentId === parentId) return child;
  return s.chats.update(chatId, { settings: { parentId } }, by);
}
