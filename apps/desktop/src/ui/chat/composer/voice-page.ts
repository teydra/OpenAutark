// The one voice conversation of this page (pwa-conversation.ts), made on first use, and what the rest of the app does with it:
// focus, a pin as a line, hang up, hand its call over to a live voice. Its start stands in voice.ts, beside the dictation it ends.
// Owns: the page conversation. Never: dictation, drafts.

import { effect } from '@preact/signals';
import { recordingProblem } from '../../lib/dictation.ts';
import { can } from '../../lib/session.ts';
import { voiceSession, voiceSessions } from '../../lib/shell-state.ts';
import { shownConversationId } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { createBrowserConversation } from './browser-conversation.ts';
import type { PageConversation } from './pwa-conversation.ts';
import { liveVoice, showVoiceState } from './voice-state.ts';

/** "Start conversation" is offered: this connection may transcribe and send, and this page can record (reactive). */
export function conversationAvailable(): boolean {
  return can('voice.transcribe') && can('messages.send') && can('files.upload') && can('chats.get') && !recordingProblem();
}

let page: PageConversation | null = null;

/** The page conversation, made on first use; from then on opening a talking chat makes it the listening one. */
export function conversation(): PageConversation {
  if (page) return page;
  const made = createBrowserConversation(showVoiceState);
  page = made;
  effect(() => {
    const open = shownConversationId.value;
    if (open) focusVoice(open);
  });
  return made;
}

/** Makes the conversation running in `conversationId` the listening one (the status line's Talk; opening the chat does it too). */
export function focusVoice(conversationId: string, chatRef?: string): void {
  const chat = liveVoice(conversationId, chatRef);
  if (page && chat?.chatRef && !chat.listening) void page.start(conversationId, undefined, chat.chatRef, chat.roomPublished).catch((error: unknown) => toastError(error));
}

/** B-081: a pin from the browser as a line of the voice conversation in `conversationId`; false when that chat does not talk here. */
export function addToCall(conversationId: string, text: string, chatRef?: string): boolean {
  const chat = liveVoice(conversationId, chatRef);
  return !!chat?.chatRef && !!page?.add(conversationId, text, chat.chatRef);
}

/** Ends the conversation in `conversationId` – by default the open chat's, else the listening one. */
export async function stopVoice(conversationId = voiceSession.peek()?.conversationId): Promise<void> {
  const entry = voiceSessions.peek().find((chat) => chat.conversationId === conversationId);
  page?.stop(conversationId, entry?.chatRef);
}

/** Whether the voice conversation in `conversationId` could give its call to a live voice on this device now (`patient`: not while it waits for a reply). */
export const canHandOverVoice = (conversationId: string, patient: boolean): boolean => page?.canHandOver(conversationId, patient) ?? false;

/** Ends the voice conversation in `conversationId` without leaving its call, and returns that call for the live voice that goes on with it. */
export const handOverVoice = (conversationId: string, patient: boolean): string | undefined => page?.handOver(conversationId, patient);

/** Ends every voice conversation of this page without a hang-up: a dictation takes the microphone, or its person left. */
export const stopTalking = (): void => page?.stopAll();
