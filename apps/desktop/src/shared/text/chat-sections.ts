// Which part of the chat list a chat belongs to – the one rule shared by the runtime (chats.list
// without includeHidden, unread counts) and the window (ChatList, CommandPalette):
//  - 'system': an app-owned chat (settings.system: the To-do anchor chat, the Customize chat) or a
//    meeting (a company room, or a restricted meeting the person is invited to). It is in no chat
//    list; For you, task links, Settings › Customize and the Meetings page lead to it.
//  - 'team': an agent-only room – no active human member (never joined, or the human left), or
//    hidden from the list by the agent that made it. Shown muted under "Team activity"; it never
//    counts unread. A human writing in it joins it and so moves it to 'main'.
//  - 'main': every other chat.
// Owns: the section rule. Never: filters archived chats, orders lists or reads any store.

import { HUMAN_ID } from '../ids.ts';
import type { ConversationSummary } from '../model/chat.ts';
import { isRestricted } from '../model/meeting.ts';

export type ChatSection = 'main' | 'team' | 'system';

/** What the rule looks at: the chat's settings and its members (left members may be included). */
export type SectionInput = Pick<ConversationSummary, 'settings' | 'members' | 'readOnly'>;

/** The sidebar is narrower than read access: my own chats, and rooms of agents only. A colleague's
 *  own room stays theirs even when they leave. A chat of mine that is hidden from the list stays mine: it is
 *  found under "Archived" and by search (ui/chat/archive.ts). The window sees itself as 'human' (people/perspective.ts);
 *  the runtime has the stored ids and passes the viewer. This does not change delivery or access. */
export function sidebarChat(chat: SectionInput, viewer: string = HUMAN_ID): boolean {
  if (chat.readOnly || chatSection(chat) === 'system') return false;
  const members = chat.members.filter((member) => member.leftAt === undefined);
  return members.some((member) => member.memberId === viewer && member.kind === 'human')
    || (!chat.settings.peopleChat && members.length > 0 && members.every((member) => member.kind === 'agent'));
}

/** A chat with a person in it that is hidden from the list: it stands under "Archived", and unarchiving shows it again
 *  (ui/chat/archive.ts, runtime chat/lifecycle.ts). */
export function hiddenWithPerson(chat: SectionInput): boolean {
  return chat.settings.hiddenFromList === true && chatSection(chat) !== 'system' && hasActiveHuman(chat);
}

export function chatSection(chat: SectionInput): ChatSection {
  if (chat.settings.system || chat.settings.room) return 'system';
  // A restricted meeting the person is not in is not on their Meetings page: it stays a chat, so it is not lost.
  if (isRestricted(chat.settings) && chat.members.some((member) => member.memberId === HUMAN_ID && !member.leftAt)) return 'system';
  if (chat.settings.hiddenFromList) return 'team';
  return hasActiveHuman(chat) ? 'main' : 'team';
}

/** A human member who has not left. */
export function hasActiveHuman(chat: Pick<ConversationSummary, 'members'>): boolean {
  return chat.members.some((member) => member.kind === 'human' && !member.leftAt);
}
