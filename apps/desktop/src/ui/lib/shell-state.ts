// Transient shell state shared across areas: which side panel is open per chat (its details or its agent's context; rebuild tasks P6: no thread
// panel – a stored 'thread' drops out when it is read) and whether its area (its tabs beside
// or over its messages, chat/ChatArea.tsx) is open, overlays (palette), the live voice sessions and composer fills.
// Owns: UI-only signals and their small actions. Never: persisted data (that lives in the
// runtime: settings.preferences, drafts) – except the per-chat panel and area choices in localStorage.

import { batch, computed, signal } from '@preact/signals';
import type { ConversationSummary, Member } from '../../shared/model/chat.ts';
import type { VoiceSessionEntry, VoiceSessionView } from '../../shared/voice/conversation.ts';
import { navigate } from './router.ts';
import { conversationMap, isMobile, shownConversationId } from './store.ts';

/** The chat's side panel: its details, or the context its agent's model got (chat/ChatContext.tsx). */
export type ChatPanel = 'details' | 'context';

/** Which chats show Group info in their details panel. */
export const showsGroupInfo = (chat: Pick<ConversationSummary, 'task' | 'settings'>): boolean => !chat.task && !chat.settings.direct;

/** A per-chat choice kept on this device (`valid` drops what an older version stored). */
function perChat<T>(key: string, valid: (value: unknown) => value is T) {
  let read: Record<string, T> = {};
  try { read = Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>).filter((entry): entry is [string, T] => valid(entry[1]))); } catch { /* storage may be blocked */ }
  const kept = signal(read);
  const set = (conversationId: string, value: T | null) => {
    if ((kept.peek()[conversationId] ?? null) === value) return;
    const next = { ...kept.peek() };
    if (value === null) delete next[conversationId]; else next[conversationId] = value;
    kept.value = next;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage may be blocked */ }
  };
  return { kept, set };
}

const panels = perChat('wf.chatPanels', (value): value is ChatPanel => value === 'details' || value === 'context');
const areas = perChat('wf.chatAreas', (value): value is true => value === true);

/** Side panel of the open chat (remembered per chat on this device). */
export const chatPanel = computed<ChatPanel | null>(() => {
  const id = shownConversationId.value;
  const panel = id && panels.kept.value[id];
  const chat = id ? conversationMap.value.get(id) : undefined;
  return panel && chat ? panel : null;
});

export function setChatPanel(conversationId: string, panel: ChatPanel | null): void {
  panels.set(conversationId, panel);
}

/** A member's page is pushed, so Back returns to where it was opened; the details panel stays with its chat. */
export function openMemberProfile(member: Member): void {
  const profile = member.kind === 'agent' ? { agentId: member.memberId } : { personId: member.memberId };
  navigate({ view: 'team', ...profile });
}

export function toggleChatPanel(conversationId: string, panel: ChatPanel): void {
  setChatPanel(conversationId, panels.kept.peek()[conversationId] === panel ? null : panel);
}

/** The open chat's column is too narrow for its area beside the messages (chat/ChatView.tsx measures it). */
const narrowChat = signal(false);

/** An open area takes the messages' place: always on the phone, on a computer while the chat is narrow. */
export const areaCovers = computed(() => isMobile.value || narrowChat.value);

/** The chat whose area covers its messages: never remembered, a chat opens on its messages. */
const coveringArea = signal<string | null>(null);

/** The open chat's area is open (on a computer remembered per chat on this device). */
export const chatAreaOpen = computed(() => {
  const id = shownConversationId.value;
  return id ? isChatAreaOpen(id) : false;
});

export function isChatAreaOpen(conversationId: string): boolean {
  return areaCovers.value ? coveringArea.value === conversationId : areas.kept.value[conversationId] === true;
}

export function setChatArea(conversationId: string, open: boolean): void {
  if (!isMobile.peek()) areas.set(conversationId, open ? true : null);
  if (!open) leaveArea(conversationId);
  else if (areaCovers.peek()) coveringArea.value = conversationId;
}

/** The person left the chat or closed its area. */
export function leaveArea(conversationId: string): void {
  if (coveringArea.peek() === conversationId) coveringArea.value = null;
}

/** The chat's column got narrow or wide again; `resized`: under the person's eyes, so an open area stays in view. */
export function setChatNarrow(conversationId: string, narrow: boolean, resized: boolean): void {
  if (narrowChat.peek() === narrow) return;
  const open = resized && isChatAreaOpen(conversationId);
  batch(() => {
    narrowChat.value = narrow;
    coveringArea.value = narrow && open ? conversationId : null;
  });
}

export function toggleChatArea(conversationId: string): void {
  setChatArea(conversationId, !isChatAreaOpen(conversationId));
}

export const paletteOpen = signal(false);
/** The Keyboard shortcuts list (the palette opens it). */
export const shortcutsOpen = signal(false);
export const usageOpen = signal(false);

/** One live voice conversation (SM11: up to three at once over one microphone, one listening). */
export interface VoiceChat {
  id: string;
  conversationId: string;
  /** The session's original identity, even after its number changes hands. */
  chatRef?: string;
  /** Keep the original audience when a tab regains the microphone. */
  roomPublished?: string;
  /** What it does: starting, listening, transcribing, responding, speaking. */
  phase?: string;
  /** It hears the next utterance (the chat focused last, or the one named). */
  listening?: boolean;
  /** Its replies waiting to be read aloud. */
  queued?: number;
  /** Its last line could not be turned into words and went to the chat as a recording. */
  unheard?: boolean;
}

/** Every live voice conversation, the listening one first; they survive navigation. */
export const voiceSessions = signal<readonly VoiceChat[]>([]);

/** Whether a call's voice (realtime or a conversation) runs on this page; boot/desktop.ts keeps it. */
export const callVoiceHere = signal(false);

/** The page conversation's state (the microphone and every chat) as the shell shows it; [] when none runs. */
export function voiceChats(mic: VoiceSessionView | null, sessions?: readonly VoiceSessionEntry[]): VoiceChat[] {
  if (!mic) return [];
  const list: readonly VoiceSessionEntry[] = sessions?.length ? sessions : [{ ...mic, listening: true }];
  return list.map((entry) => {
    const chat: VoiceChat = { id: entry.id, conversationId: entry.conversationId, phase: entry.status, listening: entry.listening };
    if (entry.chatRef !== undefined) chat.chatRef = entry.chatRef;
    if (entry.roomPublished !== undefined) chat.roomPublished = entry.roomPublished;
    if (entry.queued) chat.queued = entry.queued;
    if (entry.unheard) chat.unheard = true;
    return chat;
  });
}

/** The pill's words for a conversation's state (`several`: more than one runs). */
export function voicePhase(chat: VoiceChat, several: boolean): string | undefined {
  if (chat.queued) return 'reply waiting';
  return several && !chat.listening && chat.phase === 'listening' ? 'on hold' : chat.phase;
}

/** The open chat's live conversation, else the listening one; null when none runs (composer, update gate). */
export const voiceSession = computed<VoiceChat | null>(() => {
  const list = voiceSessions.value;
  const open = shownConversationId.value;
  return list.find((chat) => chat.conversationId === open) ?? list[0] ?? null;
});

/**
 * One-shot composer fills: the composer of `conversationId` consumes and clears it. Used by
 * "/task " from the palette's New task in this chat and the task panel's Task. A fill never
 * overwrites the person's draft: it goes only into an empty composer (composerFillText); otherwise
 * the composer takes the focus and says COMPOSER_BUSY.
 */
export const composerFill = signal<{ conversationId: string; text: string } | null>(null);

/** Said when a fill finds a draft (the draft stays as it is). */
export const COMPOSER_BUSY = 'Finish or clear your message first';

/** The composer's text after a fill, or null when the draft holds something else (left untouched). */
export function composerFillText(current: string, fill: string): string | null {
  return !current.trim() || current === fill ? fill : null;
}

/** Request to focus a message (search hit / task jump). */
export const focusMessage = signal<{ conversationId: string; messageId: string } | null>(null);
