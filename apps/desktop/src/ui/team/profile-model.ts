// Pure rules of the profile: which chats a member is in, which one is a 1:1, the first sentences of a system prompt, the voices
// an agent can get, who may edit.
// Owns: these rules. Never: calls the runtime or stores facts.
import type { SessionInfo } from '../../shared/api/methods.ts';
import type { ConversationSummary, Member } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { VOICE_CATALOG, callVoiceProvider, liveVoice, routeVoice, voiceOn } from '../../shared/model/voice-catalog.ts';
import type { VoiceEngineId } from '../../shared/model/call-live.ts';
import type { Agent } from '../../shared/model/org.ts';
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
  if (!('Segmenter' in Intl)) return (/^(?:[\s\S]*?[.!?](?=\s|$)){1,3}/.exec(text)?.[0] ?? text).trim() || raw.trim(); // a phone's WebView before Chrome 87
  let end = 0;
  let count = 0;
  for (const { index, segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    end = index + segment.length;
    if (++count === 3) break;
  }
  return text.slice(0, end).trim() || raw.trim();
}

/**
 * The voices an agent's profile offers: only those of the provider calls speak with now, so a pick always sounds as named. `value`
 * is the one it speaks there today – for a voice of another provider the one of its tone, '' for none chosen. An agent that has a
 * voice only some routes know (routeVoice: "cove") gets that one as a last choice, under its own name. Each says its
 * pitch, its name in ChatGPT where a ChatGPT plan speaks (two of ours can be one there) and which colleagues sound the same.
 * Undefined while the company has no voice for calls.
 */
export function voiceChoices(agent: Pick<Agent, 'id' | 'voice'>, team: ReadonlyArray<Pick<Agent, 'id' | 'name' | 'voice' | 'archivedAt'>>,
  engine: VoiceEngineId | undefined, accounts: ReadonlyArray<{ provider: string; enabled?: boolean }>) {
  const provider = callVoiceProvider(engine, accounts);
  if (!provider) return undefined;
  const plan = engine ? engine === 'codex-live' : provider === 'openai' && accounts.some((account) => account.provider === 'codex' && account.enabled !== false);
  const others = team.filter((other) => other.id !== agent.id && other.archivedAt === undefined);
  const heard = (name: string | undefined) => voiceOn(provider, name) ?? routeVoice(provider, name)?.id;
  // what a call lets the person hear for a voice's name, and for none
  const sound = (name: string | undefined) => (plan ? liveVoice(name, 'codex') : engine === 'gpt-live' ? liveVoice(name) : heard(name));
  const titled = (id: string) => `${id[0].toUpperCase()}${id.slice(1)}`;
  const sameAs = (id: string) => {
    const same = others.filter((other) => sound(other.voice?.name) === sound(id)).map((other) => other.name);
    return same.length && `Same as ${same.slice(0, 2).join(', ')}${same.length > 2 ? ` +${same.length - 2}` : ''}`;
  };
  const options = VOICE_CATALOG.filter((entry) => entry.provider === provider).map((entry) => ({
    value: entry.id, label: entry.label,
    hint: [entry.tone === 'low' ? 'Deep' : 'Bright', plan && `${titled(sound(entry.id)!)} in ChatGPT`, sameAs(entry.id)].filter(Boolean).join(' · '),
  }));
  const own = routeVoice(provider, agent.voice?.name);
  if (own) options.push({ value: own.id, label: titled(own.id), hint: [own.only === 'live' ? 'ChatGPT plan calls only' : 'Speech files only', sameAs(own.id)].filter(Boolean).join(' · ') });
  return { value: heard(agent.voice?.name) ?? '', options };
}

/** The authenticated connection decides, never a directory row. */
export function mayEditCompany(viewer: SessionInfo | null): boolean {
  return viewer?.kind === 'owner' || (viewer?.kind === 'device' && viewer.secure && viewer.allowedMethods.includes('settings.update'));
}
