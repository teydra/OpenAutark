// The rows of the chat list, split from chat/service.ts (to make room there): a conversation with its members, the person's
// unread count, the finished mark, the note of a later silent line, its open tasks, last line and draft.
// Owns: nothing. It reads what conversation-repo.ts and message-repo.ts hold, for all rows at once.
// Never: writes, emits events or decides who may see a chat (people/access.ts).

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, ConversationSummary } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import type { ConversationRepo } from './conversation-repo.ts';
import type { MessageRepo } from './message-repo.ts';

export function buildSummaries(conversations: Conversation[], repos: { conversations: ConversationRepo; messages: MessageRepo }): ConversationSummary[] {
  const ids = conversations.map(c => c.id);
  const members = repos.conversations.membersOf(ids);
  const openTasks = repos.conversations.openTasks(ids);
  const drafts = repos.conversations.drafts(ids);
  const rooms = repos.conversations.taskRooms(ids);
  return conversations.map(conversation => {
    const list = members.get(conversation.id) ?? [];
    const human = list.find(m => m.memberId === HUMAN_ID);
    const counts = human !== undefined && (isMeeting(conversation.settings) || chatSection({ settings: conversation.settings, members: list }) === 'main');
    const last = repos.messages.last(conversation.id);
    const unread = counts ? repos.messages.unreadCounts(conversation.id, HUMAN_ID, human.readSeq) : undefined;
    const summary: ConversationSummary = {
      ...conversation,
      members: list,
      unread: unread?.unread ?? 0,
      openTasks: openTasks.get(conversation.id) ?? 0,
    };
    if (unread?.important) summary.importantUnread = unread.important;
    if (unread?.finished) summary.finished = true;
    if (last) summary.last = last; // whole: the client reads its preview from the chat's list, where it puts this row
    const note = repos.messages.note(conversation.id, last?.seq ?? 0);
    if (note) summary.note = note;
    Object.assign(summary, rooms.get(conversation.id)); // task, and for a room agents share: shared, displayTitle
    const draft = drafts.get(conversation.id);
    if (draft) summary.draft = draft;
    return summary;
  });
}

/** Folded out of the default chats.list: team rooms and system chats (only 'main' stays). */
export function isHidden(summary: ConversationSummary): boolean {
  return chatSection(summary) !== 'main';
}
