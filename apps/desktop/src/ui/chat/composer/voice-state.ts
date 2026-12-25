// The page conversation's state as the shell shows it (voice.ts runs the conversation): every chat that talks, and a toast
// naming the chat whose conversation ended; Mute ends with the last one. Owns: that view. Never: starting or ending a conversation.

import type { VoiceSessionEntry, VoiceSessionView } from '../../../shared/voice/conversation.ts';
import { voiceChats, voiceSessions, type VoiceChat } from '../../lib/shell-state.ts';
import { conversationMap } from '../../lib/store.ts';
import { chatTitle } from '../../lib/chat-naming.ts';
import { toastError } from '../../lib/toasts.ts';
import { unmuteUnheld } from '../call/realtime-call.ts';

/** The loop's state (the microphone and every chat; error: why one ended) as the shell shows it. */
export function showVoiceState(mic: VoiceSessionView | null, error: string | undefined, sessions: readonly VoiceSessionEntry[]): void {
  const before = voiceSessions.peek();
  voiceSessions.value = voiceChats(mic, sessions);
  if (before.length) unmuteUnheld();
  if (error) toastError(new Error(error), endedTitle(before, voiceSessions.peek()), true); // not the person's own end: it stays
}

/** "Conversation in Research ended" when one of several ended, else "Conversation ended". */
function endedTitle(before: readonly VoiceChat[], after: readonly VoiceChat[]): string {
  const gone = before.filter((chat) => !after.some((left) => left.conversationId === chat.conversationId));
  const chat = gone.length === 1 && after.length ? conversationMap.peek().get(gone[0].conversationId) : undefined;
  return chat ? `Conversation in ${chatTitle(chat)} ended` : 'Conversation ended'; // B-050 K2: a default 1:1 by its partner
}
