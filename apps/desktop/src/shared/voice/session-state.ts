// What a talking chat of this device (conversation.ts) is doing right now, read from the loop's own state.
// Owns: nothing. Never: changes a chat.

import { noLineOut, voiceAddress } from './conversation-parts.ts';
import type { Reading, TalkingChat, VoiceSessionEntry, VoiceSessionView } from './conversation-parts.ts';

/** Every talking chat as the page shows it; `chats`: the listening one first. */
export function sessionEntries(chats: readonly TalkingChat[], reading: Reading | null, queue: readonly Reading[], transcribing: boolean): VoiceSessionEntry[] {
  return chats.map((chat, index) => {
    const status: VoiceSessionView['status'] = chat.starting ? 'starting'
      : reading?.chat === chat ? 'speaking'
        : index === 0 && transcribing ? 'transcribing'
          : chat.awaiting || chat.sending ? 'responding' : 'listening';
    const queued = queue.filter((one) => one.chat === chat).length;
    return { id: chat.id, ...voiceAddress(chat), status, listening: index === 0, ...(queued ? { queued } : {}), ...(chat.unheard ? { unheard: true } : {}) };
  });
}

/** Whether the chat's call can go on in a live voice now: this device holds it alone and no line of it is on its way; `busy`: one is heard, waits or is read. */
export function handsOver(chat: TalkingChat, patient: boolean, busy: boolean): boolean {
  if (!chat.callId || !chat.holder || chat.joined || chat.starting || chat.sending) return false;
  return noLineOut(chat) && !(patient && chat.awaiting) && !busy;
}
