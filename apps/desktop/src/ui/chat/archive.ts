// The archive in the chat list and the chat details (C2). Archiving only takes a chat out of the
// person's list – its agents keep working there – and the runtime brings it back by itself when
// something needs the person (chat/lifecycle.ts). Archived chats of either section are listed in
// the collapsed "Archived" section at the end of the list, and so is a chat with the person in it that is hidden from the
// list (it is no Team activity, and would be nowhere otherwise); app-owned system chats in no section.
// Owns: which list section a chat is in and the archive confirmation text. Never: calls the
// runtime, reads the store, or defines the main/team rule (shared/text/chat-sections.ts).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { chatSection, hiddenWithPerson, sidebarChat } from '../../shared/text/chat-sections.ts';

export type ListSection = 'main' | 'team' | 'archived';

/** Archived, or hidden with a person in it: both stand under "Archived", and "Unarchive" brings both back. */
export function underArchived(chat: Pick<ConversationSummary, 'settings' | 'members' | 'archivedAt' | 'readOnly'>): boolean {
  return chat.archivedAt !== undefined || hiddenWithPerson(chat);
}

/** The list section a chat shows in; never another person's chat, even in the archive. */
export function listSection(chat: Pick<ConversationSummary, 'settings' | 'members' | 'archivedAt' | 'readOnly'>): ListSection | undefined {
  const section = chatSection(chat);
  if (section === 'system' || !sidebarChat(chat)) return undefined;
  return underArchived(chat) ? 'archived' : section;
}

/** The archive confirmation: the chat leaves the list, its work goes on (open tasks count the person's to-dos too). */
export function archiveNote(openTasks: number): string {
  const work = openTasks === 1 ? 'Work on its open task goes on' : openTasks > 1 ? `Work on its ${openTasks} open tasks goes on` : 'Its agents keep working there';
  return `It leaves your chat list. ${work}, and it comes back when something needs you.`;
}
