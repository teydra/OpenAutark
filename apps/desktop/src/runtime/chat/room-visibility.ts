// A restricted meeting may become a company meeting once, before anyone has used it. The history
// belongs to the whole chat, not to an audience version. Neither the usual join-time filter nor a
// clean local copy of a replicated chat can guarantee that earlier material will stay private.
// Owns: this one transition and its notice. Never: changes the chat identity, removes data or starts a call.

import { createHash, randomUUID } from 'node:crypto';
import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID, newId } from '../../shared/ids.ts';
import type { Conversation, Message } from '../../shared/model/chat.ts';
import { isRestricted, whenOf } from '../../shared/model/meeting.ts';
import { roomDefaults } from '../../shared/model/room-defaults.ts';
import { AUDIENCE_CHANGED } from '../../shared/model/room-visibility.ts';
import type { RuntimeServices } from '../contracts.ts';
import { childrenOf } from './children.ts';
import { ConversationRepo } from './conversation-repo.ts';
import { MessageRepo } from './message-repo.ts';
import { ownChats } from './own-pair.ts';

/** Only the fields of a plain meeting. In particular no links, images, apps, parent or hidden data. */
const PLAIN = new Set(['meeting', 'when', 'roomEntry', 'automaticEntry', 'roomMatching', 'guests', 'notifications', 'sound', 'keep', 'keepSince', 'peopleChat', 'ownOf']);

/** Call rows, recordings, transcripts and attachments are messages. lastSeq also counts silent and removed rows.
 * Check material that can exist before a first message, including files and scheduled work, separately. */
function used(s: RuntimeServices, chat: Conversation): boolean {
  const { db } = s, { id, settings } = chat;
  if (chat.archivedAt !== undefined || chat.lastSeq !== 0 || chat.lastMessageAt !== undefined
    || !chat.titleNamed || !chat.title.trim() || !isRestricted(settings) || Object.keys(settings).some(k => !PLAIN.has(k))
    || settings.guests === 'direct' || settings.roomMatching || (settings.when && !whenOf(settings.when))
    || (settings.automaticEntry !== undefined && settings.automaticEntry !== 'ask' && settings.automaticEntry !== 'open')
    || (settings.roomEntry !== undefined && settings.roomEntry !== 'ask' && settings.roomEntry !== 'open')) return true;
  if (db.get('SELECT 1 FROM tasks WHERE id = ? OR source = ? LIMIT 1', [id, 'chat:' + id]) || childrenOf(s, id).length
    || db.get('SELECT 1 FROM held_drafts WHERE chat_ref = ? LIMIT 1', [chat.chatRef ?? ''])
    || db.get("SELECT 1 FROM members WHERE conversation_id = ? AND (left_at IS NOT NULL OR kind = 'external' OR read_seq <> 0)", [id])) return true;
  return ['messages', 'drafts', 'held_drafts', 'media', 'person_uploads', 'chat_notes', 'secrets',
    'tasks', 'runs', 'wakes', 'schedules', 'split_groups', 'engine_sessions', 'context_items']
    .some(table => db.get(`SELECT 1 FROM ${table} WHERE conversation_id = ? LIMIT 1`, [id]));
}

/** Review and confirmation each run inside the caller's immediate transaction, with fresh access and call checks. */
export function roomVisibility(s: RuntimeServices, chat: Conversation, actor: string, request: ParamsOf<'chats.roomVisibility'>): ResultOf<'chats.roomVisibility'> {
  const { db } = s, { id, settings } = chat;
  const repo = new ConversationRepo(db);
  const members = repo.members(id);
  if (chat.createdBy !== actor || !members.some(m => m.kind === 'human' && m.memberId === actor && m.role === 'owner')
    || (actor === HUMAN_ID && (settings.ownOf ?? HUMAN_ID) !== (ownChats(s)?.me ?? HUMAN_ID))) {
    throw new WorkforceError('forbidden', 'Only the person who started this meeting can change its audience.');
  }
  if (used(s, chat)) throw new WorkforceError('conflict', 'Only an unused invite-only meeting without private content or links can be shared.');
  // A phone or browser writes here, but another PC can still sync private history into this same chat later.
  if (db.get("SELECT 1 FROM devices WHERE kind = 'pc' AND self = 0 LIMIT 1")) {
    throw new WorkforceError('conflict', 'Another PC may hold private meeting history. This meeting stays invite-only.');
  }

  // An older PC can change Entry without clearing the mark. Preserve mismatches and unmarked saved choices.
  const entry = settings.roomEntry === undefined || settings.roomEntry === settings.automaticEntry
    ? roomDefaults(s.settings.get().calls?.roomDefaults).company : settings.roomEntry;
  const revision = createHash('sha256').update(JSON.stringify([chat, members, entry])).digest('hex');
  if (request.action === 'review') return { state: 'review', title: chat.title, entry, revision };
  if (request.action !== 'company' || request.revision !== revision) {
    throw new WorkforceError('conflict', 'Review the current meeting before sharing it with the company.');
  }

  const now = s.clock.now();
  const roomPublished = randomUUID();
  const next = { ...settings, room: true as const, everyone: true, roomEntry: entry, roomPublished };
  delete next.automaticEntry;
  delete next.roomMatching; // like every company meeting from here on (shared/model/room-topics.ts)
  delete next.meeting;
  delete next.ownOf;
  delete next.peopleChat;
  repo.update({ ...chat, settings: next, updatedAt: now });
  // Persist both changes or neither. Publish after commit: keepEveryoneIn follows the updated summary,
  // and a normal, unread system message tells the invitees without sending anyone's words or waking an agent.
  const notice: Message = {
    id: newId('msg', now), conversationId: id, seq: repo.nextSeq(id, now), authorId: SYSTEM_ID, authorKind: 'system',
    kind: 'text', body: 'This meeting is now visible to the whole company. ' + (entry === 'ask' ? 'Joining requires approval.' : 'People can join directly.'),
    attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: chat.chatRef }, createdAt: now,
  };
  if (!new MessageRepo(db).insert(notice)) throw new WorkforceError('conflict', 'Could not notify this meeting.');
  db.afterCommit(() => s.bus.emit('conversation.upserted', s.chats.summary(id)));
  db.afterCommit(() => s.bus.emit('message.created', notice));
  return { state: 'company' };
}

/** A delayed message or call must still address the audience selected on the sending device. */
export function checkRoomSend(chat: Conversation | undefined, input: { roomPublished?: string }): void {
  if (input.roomPublished !== chat?.settings.roomPublished) {
    throw new WorkforceError('conflict', AUDIENCE_CHANGED);
  }
}
