// Which chats' drafts were dictated (composer/voice.ts marks them): sent along as messages.send `speech`
// (spokenMeta(false) – the message shows the microphone mark); a line the PC refuses comes back into the field marked
// again (chat/pending-sends.ts).
// Owns: the per-chat "dictated" mark. Never: dictation itself (composer/voice.ts) or the draft text (draft.ts).

import { signal } from '@preact/signals';
import type { SpeechMeta } from '../../../shared/model/chat.ts';
import { spokenMeta } from '../../../shared/voice/conversation.ts';

/** The chats whose draft holds dictated text (until it is sent or emptied). */
export const dictatedDrafts = signal<ReadonlySet<string>>(new Set());

function setDictated(conversationId: string, on: boolean): void {
  if (dictatedDrafts.value.has(conversationId) === on) return;
  const next = new Set(dictatedDrafts.value);
  if (on) next.add(conversationId); else next.delete(conversationId);
  dictatedDrafts.value = next;
}

/** A take's text went into this chat's draft. */
export function markDictated(conversationId: string): void {
  setDictated(conversationId, true);
}

export function clearDraftSpeech(conversationId: string): void {
  setDictated(conversationId, false);
}

/** Sending the draft: its `speech` (undefined when nothing was dictated) leaves the draft now. */
export function takeDraftSpeech(conversationId: string): SpeechMeta | undefined {
  const dictated = dictatedDrafts.value.has(conversationId);
  clearDraftSpeech(conversationId);
  return dictated ? spokenMeta(false) : undefined;
}
