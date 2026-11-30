// Migration 119 (rebuild tasks P6, 30.11.2026 – message threads go, block to-dos are found by their message):
// - every thread on a message becomes a plain sub-chat by dropping `settings.anchorId` – exactly what chat/children.ts
//   keepThreadOf did when a thread's message was deleted: a thread under a chat that is itself a sub-chat goes beside it,
//   under that chat's own parent (one level); a thread whose chat is gone (a row another PC synced) goes on top; every
//   other thread stays under its chat. Members, lines, seqs, title and space stay as they are. Nothing reads `anchorId` any
//   more; a row an older PC still sends with it is read past;
// - the to-do made from an ask block is found by its message alone (tasks/block-todo.ts, reply-answer.ts, repo.ts
//   openByBlockId, chat/lifecycle.ts): a partial index on `tasks.message_id` keeps those lookups one indexed query.
// Safe on every database at schema 118: plain UPDATEs of the settings JSON of existing rows, each a no-op where nothing
// matches (rows whose JSON is not valid are left alone), and one new index.
// Owns: those row updates and the index. Never: deletes a chat, a member, a message or a task.
const THREAD = `CASE WHEN json_valid(settings) THEN json_extract(settings, '$.anchorId') IS NOT NULL ELSE 0 END`;
const PARENT = `(SELECT p.id FROM conversations p WHERE p.id = json_extract(conversations.settings, '$.parentId'))`;
const GRANDPARENT = `(SELECT CASE WHEN json_valid(p.settings) THEN json_extract(p.settings, '$.parentId') END FROM conversations p
    WHERE p.id = json_extract(conversations.settings, '$.parentId'))`;

export const sql = `UPDATE conversations SET settings = json_set(settings, '$.parentId', ${GRANDPARENT})
  WHERE ${THREAD} AND ${GRANDPARENT} IS NOT NULL;
UPDATE conversations SET settings = json_remove(settings, '$.parentId')
  WHERE ${THREAD} AND ${PARENT} IS NULL;
UPDATE conversations SET settings = json_remove(settings, '$.anchorId')
  WHERE ${THREAD};
CREATE INDEX IF NOT EXISTS tasks_message ON tasks(message_id) WHERE message_id IS NOT NULL;`;
