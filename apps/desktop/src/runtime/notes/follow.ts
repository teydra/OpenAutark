// What follows a chat's notes file (store.ts, memory/chats/<chat>/notes.md) beyond a write through store.ts: a change
// made any other way – memory.write, an editor on disk, a linked PC's copy arriving through the file sync – is told as
// 'notes.updated' (the data folder watcher's tap hears every path of the memory tree); a removed chat's notes go with
// it; and, once at the start, notes still in the old chat_notes table move into their file (Schlank 27.11.2026 – the
// table is no longer read: a row is moved, then deleted, so a second start finds nothing).
// Owns: those three. Never: writes notes another way than store.ts, or watches the tree itself (the knowledge store owns it).

import type { RuntimeServices } from '../contracts.ts';
import { chatOfNotes, getNotes, notesPath, saveNotes } from './store.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'bus' | 'chats' | 'knowledge' | 'log' | 'rootWatcher'>;

/** Starts following; returns the stop. */
export function followNotes(s: Services): () => void {
  moveOldNotes(s);
  const offTap = s.rootWatcher?.tap((name, parts) => {
    const conversationId = name === 'memory' && parts ? chatOfNotes(parts) : undefined;
    if (!conversationId) return;
    const at = getNotes(s, conversationId).version || s.clock.now(); // removed: a new time, so open views load again
    s.bus.emit('notes.updated', { conversationId, version: at, updatedAt: at });
  });
  const offRemoved = s.bus.on('conversation.removed', ({ id }) => {
    try { s.knowledge.memoryForget(notesPath(id)); } catch (error) { s.log?.warn('notes: a removed chat\'s notes stayed', { conversationId: id, error: String(error) }); }
  });
  return () => { offTap?.(); offRemoved(); };
}

/** Notes written before 27.11.2026 (the chat_notes table) into their file, once. A row newer than the file wins (a
 * linked PC moved first and its file came, while this PC still wrote rows); the file's text stays as an old version.
 * Can go when every installed PC started a version with it. */
export function moveOldNotes(s: Services): void {
  let rows: Array<{ conversation_id: string; text: string; updated_at: number; updated_by: string }>;
  try { rows = s.db.all('SELECT conversation_id, text, updated_at, updated_by FROM chat_notes'); } catch { return; } // no table: nothing to move
  for (const row of rows) {
    try {
      const id = String(row.conversation_id);
      const file = getNotes(s, id).version;
      if (String(row.text).trim() && (file === 0 || Number(row.updated_at) > file)) saveNotes(s, id, String(row.text), String(row.updated_by));
      s.db.run('DELETE FROM chat_notes WHERE conversation_id = ?', [id]);
    } catch (error) {
      s.log?.warn('notes: old notes not moved', { conversationId: row.conversation_id, error: String(error) });
    }
  }
}
