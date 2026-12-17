// A chat's shared notes: one Markdown text per chat (chat_notes, migration 67; deleted with the chat) that every
// member edits – the owner, people of the chat (rpc/handlers/notes.ts, one handler for both) and its agents
// (chat.notes.* tools). Last write wins; every write bumps the version and sends 'notes.updated' on the chat's
// topic (ids and numbers only). A person sees ids from their side (the handler projects them, rpc/actor.ts).
// Owns: the row, the version and the event. Never: history, merges or refusals beyond "the chat exists" and,
// for a person, "you are in it" (F13: or, as a CEO, it is a company chat – people/access.ts chatAccess).

import { WorkforceError } from '../../shared/errors.ts';
import { NOTES_MAX_CHARS, type ChatNotes, type NotesMeta } from '../../shared/model/notes.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { chatAccess } from '../people/access.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'bus' | 'chats'>;
type NotesRow = { text: string; version: number; updated_at: number; updated_by: string };

/** The version of a chat's notes (0: none) – one indexed read for the prompt's chat line; 0 without the table. */
export function notesVersion(db: Db, conversationId: string): number {
  try { return Number(db.get<{ version: number }>('SELECT version FROM chat_notes WHERE conversation_id = ?', [conversationId])?.version ?? 0); } catch { return 0; }
}

/** The chat's notes now (version 0 and empty text when nobody wrote any). */
export function getNotes(s: Pick<Services, 'db'>, conversationId: string): ChatNotes {
  const row = s.db.get<NotesRow>('SELECT text, version, updated_at, updated_by FROM chat_notes WHERE conversation_id = ?', [conversationId]);
  if (!row) return { conversationId, text: '', version: 0 };
  return { conversationId, text: String(row.text), version: Number(row.version), updatedAt: Number(row.updated_at), updatedBy: String(row.updated_by) };
}

/** The same without the text. */
export function notesMeta(s: Pick<Services, 'db'>, conversationId: string): NotesMeta {
  const { text, ...rest } = getNotes(s, conversationId);
  return { ...rest, size: text.length };
}

/**
 * Replaces the text (last write wins) – the one validation point of every write (owner, person, agent, append):
 * text with an incomplete UTF-16 pair (SQLite would store U+FFFD instead) or longer than NOTES_MAX_CHARS (the whole
 * assembled document, appends included) is refused before anything is written; reading a longer one still works.
 * The version is counted by the statement itself from the stored row, never from the optional lookup above.
 */
export function saveNotes(s: Services, conversationId: string, text: string, by: string): ChatNotes {
  if (!text.isWellFormed()) throw new WorkforceError('bad_request', 'The notes text is not well-formed: it ends or contains half of an emoji or other character.', { details: { param: 'text' } });
  if (text.length > NOTES_MAX_CHARS) throw new WorkforceError('bad_request', `The notes text is too long: at most ${NOTES_MAX_CHARS} characters.`, { details: { param: 'text' } });
  const now = s.clock.now();
  const row = s.db.get<{ version: number }>(
    `INSERT INTO chat_notes (conversation_id, text, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET text = excluded.text, version = chat_notes.version + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by
     RETURNING version`,
    [conversationId, text, now, by],
  );
  const version = Number(row?.version);
  s.bus.emit('notes.updated', { conversationId, version, updatedAt: now });
  return { conversationId, text, version, updatedAt: now, updatedBy: by };
}

/** Adds text at the end (a blank line between, a final newline); blank lines before the addition and spaces after it go, its indentation stays. */
export function appendNotes(s: Services, conversationId: string, addition: string, by: string): ChatNotes {
  const current = getNotes(s, conversationId).text.trimEnd();
  const added = `${addition.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd()}\n`;
  return saveNotes(s, conversationId, current ? `${current}\n\n${added}` : added, by);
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
