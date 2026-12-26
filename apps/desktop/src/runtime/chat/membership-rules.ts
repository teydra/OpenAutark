// Who a chat lets in: what a person's line may do to the members, and what settings must keep.
// Owns: the join-by-posting rule and the rule that a meeting's access stays as it was made.
import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Conversation, ConversationMember, Message } from '../../shared/model/chat.ts';
import { heardThroughPort } from '../../shared/model/call.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { invited, type OwnDeps } from './own-pair.ts';

/** Refuses a person who may not post here; true when the line makes its author a member. */
export function joinsByPosting(s: OwnDeps, conversation: Conversation, members: readonly ConversationMember[], message: Message): boolean {
  if (message.authorKind !== 'human') return false;
  const member = members.some((m) => m.memberId === message.authorId);
  const restricted = isRestricted(conversation.settings);
  const details = { conversationId: conversation.id };
  // F-52: a person of the organisation never joins a chat by posting (people/rpc-chats.ts messages.send checks membership).
  if (!member && isPersonId(message.authorId)) throw new WorkforceError('forbidden', 'Only members can post in this chat.', { details });
  if (restricted && !invited(s, conversation.settings, members, isPersonId(message.authorId) ? message.authorId : HUMAN_ID)) {
    throw new WorkforceError('forbidden', 'Only invited people can post in this meeting.', { details });
  }
  // B-078 D7: a 1:1 stays two – the owner's line in two agents' 1:1 is posted without joining it.
  // The Audio Port is another program's microphone: what it heard is no visit, so a room of agents stays theirs.
  return !member && !conversation.settings.direct && !restricted && !heardThroughPort(message.meta);
}

/** Who a meeting is for is set when it is made; a restricted one never opens up. */
export function assertKeepsAccess(conversation: Conversation, next: Conversation['settings'] | undefined): void {
  if (!next) return;
  const details = { conversationId: conversation.id };
  if ('meeting' in next && next.meeting !== conversation.settings.meeting) throw new WorkforceError('conflict', 'Who can join a meeting cannot be changed. Create a new meeting.', { details });
  if (isRestricted(conversation.settings) && (next.guests === 'direct' || next.everyone || next.room)) {
    throw new WorkforceError('conflict', 'Only invited people come into this meeting: a guest waits until someone lets them in.', { details: { ...details, reason: 'restricted' } });
  }
}
