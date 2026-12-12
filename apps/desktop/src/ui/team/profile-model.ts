// Display choices for both profiles. The caller supplies facts from the store and the live run.
// Owns: Pure section selection. Never: calls the runtime or stores facts.
import type { ConversationSummary, Member } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { byActivity } from '../chat/list-order.ts';
import { pendingModel } from './agent-model.ts';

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

/** Find the current person’s existing 1:1 (also used to decide whether Call can start). */
export function existingProfileChat<C extends Chat>(chats: readonly C[], memberId: string): C | undefined {
  return chats.filter((chat) => !chat.archivedAt && profilePartner(chat)?.memberId === memberId).sort((a, b) => Number(!!b.settings.direct) - Number(!!a.settings.direct) || byActivity(a, b))[0];
}

export function aboutPreview(raw: string, locale?: string): { preview: string; expandable: boolean } | undefined {
  // Start with prose, not the Markdown section titles or horizontal rules above it.
  const text = raw.replace(/^\s{0,3}(?:#{1,6}\s+.*|---+|\*\*\*+)\s*$/gm, '').trim();
  if (!text) return raw.trim() ? { preview: raw.trim(), expandable: false } : undefined;
  let end = 0;
  let count = 0;
  for (const { index, segment } of new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(text)) {
    end = index + segment.length;
    if (++count === 3) break;
  }
  return { preview: text.slice(0, end).trim(), expandable: Boolean(text.slice(end).trim()) };
}

interface ModelInput {
  configured?: string;
  live?: { model?: string; modelName?: string };
  pc?: string;
}

export function profileModel({ configured, live, pc }: ModelInput) {
  return {
    active: live ? live.model : configured === 'auto' ? undefined : configured,
    liveName: live?.modelName,
    choosing: live !== undefined && !live.model,
    pending: live?.model ? pendingModel(configured, live.model) : undefined,
    pc,
  };
}

type AgentFacts<M, R> = ModelInput & { status: string; instructions?: string; manager?: M; reports: R[] };
type ProfileFacts<M, R> = { conversationId?: string; existingChatId?: string; showAgentChat?: boolean; canCall?: boolean; locale?: string; agent?: AgentFacts<M, R> };

export function profileSections<M, R>(facts: ProfileFacts<M, R>) {
  const agent = facts.agent;
  return {
    action: facts.conversationId ? { kind: 'search' as const, id: facts.conversationId }
      : agent && facts.showAgentChat ? { kind: 'openAgent' as const }
        : facts.existingChatId ? { kind: 'open' as const, id: facts.existingChatId } : undefined,
    call: !agent && !facts.conversationId && !!facts.canCall,
    state: agent?.status,
    about: aboutPreview(agent?.instructions ?? '', facts.locale),
    model: agent ? profileModel(agent) : undefined,
    manager: agent?.manager,
    reports: agent?.reports ?? [],
  };
}
