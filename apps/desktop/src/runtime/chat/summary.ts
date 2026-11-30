// List-row projection of conversations (ConversationSummary): members, unread (and how many of them are
// important – B-041 Home and briefing), the newest non-silent line (`last`, whole: the row messages.list returns; the
// client puts it into the chat's list and reads every preview from there, so no excerpt is made here), a thread's reply
// count (B-078), whether it is a task's room (`task`: a task has its id – rebuild tasks P1), open tasks and draft – built
// with a few batched queries, no message load. Who works for a chat is no
// part of it: the running runs say so (chat/live.ts, each run's `chats`, via agent.activity).
// Owns: the projection rules (unread = human-visible, non-silent messages after the human's
// cursor that the human did not write; only chats in the main list count unread – team rooms
// and app-owned system chats never do) and which chats the default list folds out.
// Never: writes anything; never defines the section rule itself (shared/text/chat-sections.ts).

import { HUMAN_ID } from '../../shared/ids.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import type { Conversation, ConversationSummary } from '../../shared/model/chat.ts';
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
    const counts = human !== undefined && chatSection({ settings: conversation.settings, members: list }) === 'main';
    const last = repos.messages.last(conversation.id);
    const unread = counts ? repos.messages.unreadCounts(conversation.id, HUMAN_ID, human.readSeq) : undefined;
    const summary: ConversationSummary = {
      ...conversation,
      members: list,
      unread: unread?.unread ?? 0,
      openTasks: openTasks.get(conversation.id) ?? 0,
    };
    if (unread?.important) summary.importantUnread = unread.important;
    if (last) summary.last = last; // whole: the client reads its preview from the chat's list, where it puts this row
    if (conversation.settings.anchorId) summary.replies = repos.messages.replies(conversation.id); // B-078: the line under its message
    if (rooms.has(conversation.id)) summary.task = true;
    const draft = drafts.get(conversation.id);
    if (draft) summary.draft = draft;
    return summary;
  });
}

/** Folded out of the default chats.list: team rooms and system chats (only 'main' stays). */
export function isHidden(summary: ConversationSummary): boolean {
  return chatSection(summary) !== 'main';
}
