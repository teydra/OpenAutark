// A chat's shared notes: one memory file per chat, memory/chats/<chat>/notes.md (Schlank 27.11.2026: the one place –
// the chat's memory folder, where the chat's knowledge lives; the chat_notes table is no longer read). Every member
// edits it – the owner, people of the chat (person variants, rpc/handlers/notes.ts) and its agents (chat.notes.* and
// the memory tools) –, a person or an editor on disk too. Last write wins; the knowledge store keeps the old versions;
// a write here sends 'notes.updated' on the chat's topic (ids and numbers only; other writes: follow.ts). The version
// is the time of the last change. A person sees ids from their side (people/perspective.ts).
// Owns: the file's place and title, and the event of a write here. Never: history, merges or refusals beyond "the chat
// exists" and, for a person, "you are in it" (F13: or, as a CEO, it is a company chat – people/access.ts chatAccess).

import { WorkforceError } from '../../shared/errors.ts';
import type { ChatNotes, NotesMeta } from '../../shared/model/notes.ts';
import type { RuntimeServices } from '../contracts.ts';
import { chatAccess } from '../people/access.ts';
import { viewId } from '../people/perspective.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'bus' | 'chats' | 'knowledge'>;

const TITLE = 'Notes';
const DESCRIPTION = 'The shared notes of this chat: the people of the chat and its agents read and edit them.';

/** The chat's notes file, relative to <data>/memory. */
export const notesPath = (conversationId: string): string => `chats/${conversationId}/notes.md`;

/** The chat of a notes file's path below <data>/memory (chats/<chat>/notes.md); undefined for any other file. */
export function chatOfNotes(parts: readonly string[]): string | undefined {
  return parts.length === 3 && parts[0] === 'chats' && parts[2].toLowerCase() === 'notes.md' ? parts[1] : undefined;
}

/** The chat's notes now (version 0 and empty text when there are none). */
export function getNotes(s: Pick<Services, 'knowledge'>, conversationId: string): ChatNotes {
  const item = s.knowledge.get(notesPath(conversationId));
  if (!item || item.expiredAt !== undefined) return { conversationId, text: '', version: 0 }; // only an old version is left
  return { conversationId, text: item.body, version: item.recordedAt, updatedAt: item.recordedAt, updatedBy: item.createdBy };
}

/** The same without the text. */
export function notesMeta(s: Pick<Services, 'knowledge'>, conversationId: string): NotesMeta {
  const { text, ...rest } = getNotes(s, conversationId);
  return { ...rest, size: text.length };
}

/** Replaces the text (last write wins); an empty text removes the file. */
export function saveNotes(s: Services, conversationId: string, text: string, by: string): ChatNotes {
  if (text.trim()) {
    s.knowledge.memoryWrite({ path: notesPath(conversationId), title: TITLE, description: DESCRIPTION, kind: 'note', text, by });
  } else {
    s.knowledge.memoryForget(notesPath(conversationId));
  }
  const notes = getNotes(s, conversationId);
  const at = notes.version || s.clock.now();
  s.bus.emit('notes.updated', { conversationId, version: at, updatedAt: at });
  return notes;
}

/** Adds text at the end (a blank line between). */
export function appendNotes(s: Services, conversationId: string, addition: string, by: string): ChatNotes {
  const current = getNotes(s, conversationId).text.trimEnd();
  return saveNotes(s, conversationId, current ? `${current}\n\n${addition.trim()}\n` : `${addition.trim()}\n`, by);
}

/** The chat exists (else not_found). */
export function openChat(s: Pick<Services, 'chats'>, conversationId: string): void {
  if (!s.chats.get(conversationId)) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
}

/** A person opens only chats they are an active member of (F13: a CEO also every company chat). */
export function personOpens(s: Pick<Services, 'db' | 'chats'>, personId: string, conversationId: string): void {
  const chat = s.chats.get(conversationId);
  if (!chat || !chatAccess(s.db, personId, chat)) {
    throw new WorkforceError('forbidden', 'Only people in this chat open its notes.', { details: { conversationId } });
  }
}

/** The notes (or their meta) as person `self` sees them. */
export function viewNotes<T extends Pick<ChatNotes, 'updatedBy'>>(self: string, notes: T): T {
  return notes.updatedBy === undefined ? notes : { ...notes, updatedBy: viewId(self, notes.updatedBy) };
}
