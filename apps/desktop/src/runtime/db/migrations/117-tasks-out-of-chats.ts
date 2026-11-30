// Migration 117 (rebuild tasks P2, 30.11.2026 – "tasks never enter chats"): a task is no longer handed over in a chat.
// - its space is its own: a row that took its space from its chat gets that chat's space (tasks/space.ts reads the row);
// - the chat it was handed over in becomes its origin, a fact (`chat:<id>`, labelled with the chat's stored title as
//   shared/model/origin.ts chatOrigin does, else "Chat") – a row that
//   already has an origin keeps it;
// - the chat link goes, with the card it pointed to (cards already in chats stay as history and draw from the live task:
//   a message no task points back to is a reference, ui/tasks/center-model.ts isReference). A to-do made from an ask block
//   keeps the chat of the message it points to – its message is no card (P6 finds those by message_id alone);
// - `ledger.givenIn` is read and written no more: it goes.
// Nothing else changes: no id is rewritten, no line moves, the work rooms stay ordinary chats. Safe on every database at
// schema 116: plain UPDATEs on existing columns, each a no-op where nothing matches.
// Owns: those row updates. Never: deletes a row, a chat or a message.
export const sql = `UPDATE tasks SET space_id = (SELECT c.space_id FROM conversations c WHERE c.id = tasks.conversation_id)
  WHERE conversation_id IS NOT NULL AND space_id IS NULL;
UPDATE tasks SET source = 'chat:' || conversation_id,
    source_label = COALESCE('Chat "' || NULLIF(TRIM((SELECT c.title FROM conversations c WHERE c.id = tasks.conversation_id)), '') || '"', 'Chat')
  WHERE conversation_id IS NOT NULL AND source IS NULL
    AND (message_id IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.id = tasks.message_id AND m.kind = 'task'));
UPDATE tasks SET conversation_id = NULL, message_id = NULL
  WHERE conversation_id IS NOT NULL
    AND (message_id IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.id = tasks.message_id AND m.kind = 'task'));
UPDATE tasks SET ledger = json_remove(ledger, '$.givenIn')
  WHERE CASE WHEN json_valid(ledger) THEN json_extract(ledger, '$.givenIn') IS NOT NULL ELSE 0 END;`;
