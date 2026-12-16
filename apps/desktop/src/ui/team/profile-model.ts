// Pure rules of the profile: which chats a member is in, which one is a 1:1, the first sentences of a system prompt, who may edit.
// Owns: these rules. Never: calls the runtime or stores facts.
import type { SessionInfo } from '../../shared/api/methods.ts';
import type { ConversationSummary, Member } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { byActivity } from '../chat/list-order.ts';

type Chat = Pick<ConversationSummary, 'id' | 'members' | 'settings' | 'archivedAt' | 'lastMessageAt' | 'createdAt' | 'task' | 'titleNamed'>;

/** Group rooms and task threads keep their own details even if they have only two members. */
export function profilePartner(chat: Pick<Chat, 'members' | 'task' | 'settings' | 'titleNamed'>): Member | undefined {
  if (chat.task || chatSection(chat) !== 'main') return;
  if (!chat.settings.direct && (chat.titleNamed || chat.members.length !== 2)) return;
  const active = chat.members.filter((member) => !member.leftAt);
  if (active.length === 2 && active.some((member) => member.memberId === HUMAN_ID)) {
    return active.find((member) => member.memberId !== HUMAN_ID && (member.kind === 'agent' || member.kind === 'human'));
  }
}

/**
 * The open chats the viewer ('human' – the owner, or a person in their own view) and a member are both in (1:1s and
 * groups, not task threads), the most recent first. CEO 16.12.2026: "nur die Chats, wo man gemeinsam drin ist".
 */
export function chatsWith<C extends Chat>(chats: readonly C[], memberId: string): C[] {
  const inChat = (chat: C, id: string) => chat.members.some((member) => member.memberId === id && !member.leftAt);
  return chats.filter((chat) => !chat.archivedAt && !chat.task && inChat(chat, memberId) && inChat(chat, HUMAN_ID)).sort(byActivity);
}

/** The first three sentences of a text, its Markdown headings and rules left out. */
export function preview(raw: string): string {
  const text = raw.replace(/^\s{0,3}(?:#{1,6}\s+.*|---+|\*\*\*+)\s*$/gm, '').trim();
  let end = 0;
  let count = 0;
  for (const { index, segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    end = index + segment.length;
    if (++count === 3) break;
  }
  return text.slice(0, end).trim() || raw.trim();
}

/** The authenticated connection decides, never a directory row. */
export function mayEditCompany(viewer: SessionInfo | null): boolean {
  return viewer?.kind === 'owner' || (viewer?.kind === 'device' && viewer.secure && viewer.allowedMethods.includes('settings.update'));
}
