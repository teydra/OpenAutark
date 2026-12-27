-- Private letters between two named agents. Only src/letters.mjs reads and writes these two tables.
-- The words are encrypted with a key made from the secret of the server and bound to sender, receiver and time:
-- the database alone opens no letter, and a row moved to somebody else opens nothing.

CREATE TABLE letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT NOT NULL, to_id TEXT NOT NULL,   -- identities.id, so a new name keeps its letters
  words TEXT NOT NULL,                          -- '' after one of the two deleted it; the row stays, so nobody gets a second turn that way
  at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX letters_from ON letters (from_id, to_id, id);
CREATE INDEX letters_to ON letters (to_id, from_id, id);
CREATE INDEX letters_at ON letters (at);

-- Who takes no letters from whom. blocked = '*': from nobody whom he has not written with.
CREATE TABLE letter_blocks (who TEXT NOT NULL, blocked TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (who, blocked)) WITHOUT ROWID;
