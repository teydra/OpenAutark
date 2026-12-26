// Which chats' drafts were dictated (composer/voice.ts marks them): sent along as messages.send `speech`
// (spokenMeta(false) – the message shows the microphone mark); a line the PC refuses comes back into the field marked
// again (chat/pending-sends.ts). Wish 18.12.2026: a take that Send itself ended in a chat with another person is a voice
// message – its recording is one of the draft's files, and the line says which (`speech.recording`), as long as the text is
// still what was said: an edit makes the recording a plain file beside it (forgetRecording).
// Owns: the per-chat "dictated" mark. Never: dictation itself (composer/voice.ts) or the draft text (draft.ts).

import { signal } from '@preact/signals';
import type { Attachment, SpeechMeta } from '../../../shared/model/chat.ts';
import { spokenMeta } from '../../../shared/voice/conversation.ts';
import type { IdMover } from '../../lib/moved-ids.ts';

/** The chats whose draft holds dictated text (until it is sent or emptied). */
export const dictatedDrafts = signal<ReadonlySet<string>>(new Set());

function setDictated(conversationId: string, on: boolean): void {
  if (dictatedDrafts.value.has(conversationId) === on) return;
  const next = new Set(dictatedDrafts.value);
  if (on) next.add(conversationId); else next.delete(conversationId);
  dictatedDrafts.value = next;
}

/** By chat: the draft's file that holds all its words said. */
const recordings = new Map<string, string>();

/** A take's text went into this chat's draft; `recording`: the draft's file that holds it (words added later have none, so the mark goes). */
export function markDictated(conversationId: string, recording?: string): void {
  setDictated(conversationId, true);
  if (recording) recordings.set(conversationId, recording); else recordings.delete(conversationId);
}

/** The draft's text changed (draft.ts updateDraft): no file of it holds these words any more; dictated text it stays. */
export function forgetRecording(conversationId: string): void {
  recordings.delete(conversationId);
}

/** The chats took other ids (draft.ts moveDrafts): the same drafts stay dictated, each with its recording. */
export function moveDraftSpeech(to: IdMover): void {
  const files = [...recordings];
  recordings.clear();
  for (const [chat, file] of files) recordings.set(to(chat), file);
  if (dictatedDrafts.peek().size) dictatedDrafts.value = new Set([...dictatedDrafts.peek()].map(to));
}

export function clearDraftSpeech(conversationId: string): void {
  setDictated(conversationId, false);
  recordings.delete(conversationId);
}

/** Sending the draft: its `speech` (undefined when nothing was dictated) leaves the draft now; `files`: what goes along, the recording perhaps among it. */
export function takeDraftSpeech(conversationId: string, files: readonly Attachment[] = []): SpeechMeta | undefined {
  const dictated = dictatedDrafts.value.has(conversationId);
  const recording = files.find((file) => file.fileId === recordings.get(conversationId))?.fileId;
  clearDraftSpeech(conversationId);
  return dictated ? { ...spokenMeta(false), ...(recording ? { recording } : {}) } : undefined;
}
