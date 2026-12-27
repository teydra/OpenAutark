// Migration 160 (24.12.2026, 16.1.16): which stored files are only the full text of a long tool answer, and which journal rows
// name them. Until now nothing told such a file from one somebody saved, so none could ever go.
// A table of its own, because an id in kv or in a column of `files` would read as a use of the file or travel to other devices.
// Older files stay: even when a tool wrote one, somebody may have stored the same bytes later without leaving a trace.

export const sql = /* sql */ `
-- Older passes did not read every size, encoding or Markdown link. Revisit all notes before the first removal.
DELETE FROM meta WHERE key = 'memory.blobs-scanned';
CREATE TABLE IF NOT EXISTS tool_outputs (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL DEFAULT '',   -- the run_items row that names it; '' = marked as it was stored
  at INTEGER NOT NULL,                -- written at; 0 = somebody stored these bytes on purpose, so they are no output any more
  again INTEGER NOT NULL DEFAULT 0,   -- not looked at again before this time
  PRIMARY KEY (file_id, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS tool_outputs_at ON tool_outputs (at, file_id, again); -- the oldest first, without reading the rest
-- The reader (files/tool-outputs.ts) only needs rows written from now on. Its place is checked by id on every reading.
INSERT OR IGNORE INTO kv (ns, key, value, updated_at)
  SELECT 'tool_outputs', 'walk', json_object('row', rowid, 'id', id, 'whole', json('false')), 0 FROM run_items ORDER BY rowid DESC LIMIT 1;
`;
