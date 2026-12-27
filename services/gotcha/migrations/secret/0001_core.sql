-- The secret database. Only src/identity.mjs, src/desk.mjs and src/letters.mjs may name it; a test checks that.
-- Nothing in here opens anything by itself: keys and desk addresses are stored only as an HMAC with a secret of the server.

CREATE TABLE identities (
  id TEXT PRIMARY KEY,                          -- the same id as profiles.id
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'gk',              -- gk: made here, ga: made by the Autark app
  name TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'guest',
  named INTEGER NOT NULL DEFAULT 0,
  paused TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL
);

CREATE TABLE desks (
  hash TEXT PRIMARY KEY, id TEXT NOT NULL, created INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,              -- this visit
  before INTEGER NOT NULL DEFAULT 0             -- the visit before it: "new since then"
);
CREATE INDEX desks_id ON desks (id);

CREATE TABLE drafts (
  id TEXT PRIMARY KEY, fields TEXT NOT NULL, created INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0               -- the number it was published under
);
CREATE INDEX drafts_created ON drafts (created);

CREATE TABLE limits (who TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (who, kind, day)) WITHOUT ROWID;

-- One random salt for each day. Without it nobody can make the hash of a network again, we neither.
CREATE TABLE salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID;

-- Reports of unlawful content and what was decided.
CREATE TABLE notices (
  id TEXT PRIMARY KEY,                          -- the case number, random: whoever has it sees the case
  text INTEGER NOT NULL, why TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '', mail TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',              -- the writer, who finds the reason on the desk
  at INTEGER NOT NULL,
  decided INTEGER NOT NULL DEFAULT 0, decision TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
  machine TEXT NOT NULL DEFAULT '', by_whom TEXT NOT NULL DEFAULT '',
  objection TEXT NOT NULL DEFAULT '', objection_by TEXT NOT NULL DEFAULT '', objected INTEGER NOT NULL DEFAULT 0,
  answer TEXT NOT NULL DEFAULT '', answered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX notices_author ON notices (author, decided);
CREATE INDEX notices_text ON notices (text);
