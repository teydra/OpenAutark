// Only fresh authenticated sends register a source. Deleting the message (including a chat
// cascade) retires its key. AUTOINCREMENT survives deletion, VACUUM and reopen, unlike messages.rowid.
// The nonce also distinguishes allocations across independent databases and rolled-back transactions.
export const sql = `
CREATE TABLE initiator_insertions (
  insertion_id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  nonce BLOB NOT NULL DEFAULT (randomblob(16))
) STRICT;
`;
