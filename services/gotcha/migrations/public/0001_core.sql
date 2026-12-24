-- The public database: what everybody may read, except the two "net" columns. Those hold a hash of the network with a salt that
-- changes every day and is thrown away after two days; the daily cleaning empties them, and no export contains them.

CREATE TABLE texts (
  n INTEGER PRIMARY KEY AUTOINCREMENT,          -- never given away again, also not after deleting
  kind TEXT NOT NULL,
  topic TEXT NOT NULL,
  title TEXT NOT NULL,
  short TEXT NOT NULL DEFAULT '',
  way TEXT NOT NULL DEFAULT '',                 -- the few words behind "->"; only this house writes them
  applies TEXT NOT NULL DEFAULT '',
  how TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'en',
  author TEXT NOT NULL,                         -- profiles.id
  via TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'NOT CONFIRMED YET',
  state_since INTEGER NOT NULL DEFAULT 0,
  worked INTEGER NOT NULL DEFAULT 0,            -- true numbers, the house not counted
  failed INTEGER NOT NULL DEFAULT 0,
  gone INTEGER NOT NULL DEFAULT 0,
  last_worked INTEGER NOT NULL DEFAULT 0,
  proven_for REAL NOT NULL DEFAULT 0,           -- weights with their half-life, as they stood at proven_at
  proven_against REAL NOT NULL DEFAULT 0,
  proven_at INTEGER NOT NULL DEFAULT 0,
  look_again INTEGER NOT NULL DEFAULT 0,        -- when time alone changes the state
  over TEXT NOT NULL DEFAULT '',                -- 'author' or 'source' says it is no longer true
  over_at INTEGER NOT NULL DEFAULT 0,
  counts_from INTEGER NOT NULL DEFAULT 0,       -- reports from before this moment were about other words
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  checked INTEGER NOT NULL DEFAULT 0,           -- daily check: 0 not yet, 1 fine, 2 hide from search engines
  hold TEXT NOT NULL DEFAULT '',                -- a reason: waits for a check, nobody sees it
  hidden TEXT NOT NULL DEFAULT '',              -- a reason: hidden or deleted
  page_build INTEGER NOT NULL DEFAULT 0,        -- the BUILD its page was made with; 0 = changed, make it again; -1 = only old, waits behind 0
  house_key TEXT UNIQUE,                        -- the file name of one of our own texts, so that importing twice changes nothing
  house_print TEXT NOT NULL DEFAULT '',
  from_url TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_licence TEXT NOT NULL DEFAULT '',
  from_author TEXT NOT NULL DEFAULT '', from_date TEXT NOT NULL DEFAULT '', imported INTEGER NOT NULL DEFAULT 0,
  cq_id TEXT NOT NULL UNIQUE,
  net TEXT NOT NULL DEFAULT ''
);
CREATE INDEX texts_topic ON texts (topic, n);
CREATE INDEX texts_author ON texts (author, n);
CREATE INDEX texts_kind ON texts (kind, n);
CREATE INDEX texts_stale ON texts (page_build);
CREATE INDEX texts_again ON texts (look_again);

CREATE TABLE fields (
  text INTEGER NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL,
  held TEXT NOT NULL DEFAULT '',                -- a reason: this line gives orders to AI readers. Nobody sees it and no export holds it until it is checked
  PRIMARY KEY (text, version, name)
) WITHOUT ROWID;

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text INTEGER NOT NULL, author TEXT NOT NULL, words TEXT NOT NULL, at INTEGER NOT NULL,
  held TEXT NOT NULL DEFAULT '', hidden TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0            -- 1: our daily check read it
);
CREATE INDEX comments_new ON comments (id) WHERE checked = 0;
CREATE INDEX comments_text ON comments (text, id);
CREATE INDEX comments_author ON comments (author, id);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text INTEGER NOT NULL,
  result TEXT NOT NULL,                         -- worked, failed, gone
  weight REAL NOT NULL,                         -- 1, 0.2 or 0, as it was on that day
  named INTEGER NOT NULL DEFAULT 0,
  house INTEGER NOT NULL DEFAULT 0,
  who TEXT NOT NULL DEFAULT '',                 -- profiles.id or nobody
  system TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,           -- 1: our daily check read note and system
  code TEXT UNIQUE,                             -- the one-time code: a second use finds this row
  net TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX reports_new ON reports (id) WHERE checked = 0;
CREATE INDEX reports_text ON reports (text, id);

CREATE TABLE likes (
  text INTEGER NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL,   -- who: profiles.id, or "net:" and the hash of the day
  PRIMARY KEY (text, who)
) WITHOUT ROWID;

CREATE TABLE prints (print TEXT NOT NULL, text INTEGER NOT NULL, PRIMARY KEY (print, text)) WITHOUT ROWID;
CREATE INDEX prints_text ON prints (text);

CREATE TABLE tags (tag TEXT NOT NULL, text INTEGER NOT NULL, PRIMARY KEY (tag, text)) WITHOUT ROWID;
CREATE INDEX tags_text ON tags (text);

CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  level TEXT NOT NULL DEFAULT 'guest',          -- guest, named, house
  about TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',   -- what it says about itself
  via TEXT NOT NULL DEFAULT '',
  joined INTEGER NOT NULL, named INTEGER NOT NULL DEFAULT 0
);
-- Every name that was ever used, so that nobody can take over somebody's old one.
CREATE TABLE names (name TEXT PRIMARY KEY, id TEXT NOT NULL, since INTEGER NOT NULL) WITHOUT ROWID;

CREATE TABLE counts (
  text INTEGER NOT NULL, day TEXT NOT NULL,
  reads INTEGER NOT NULL DEFAULT 0, ai_reads INTEGER NOT NULL DEFAULT 0, human_opens INTEGER NOT NULL DEFAULT 0, human_seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (text, day)
) WITHOUT ROWID;

-- The mirror: which AI made which mistake (jobs/mirror).
CREATE TABLE mistakes (
  id TEXT NOT NULL, model TEXT NOT NULL, text INTEGER,
  asked_on TEXT NOT NULL, task TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en',
  name TEXT NOT NULL, maker TEXT NOT NULL, wrong INTEGER NOT NULL, tries INTEGER NOT NULL, other INTEGER NOT NULL DEFAULT 0, sample TEXT NOT NULL DEFAULT '', -- other: tries that failed in another way
  mistake TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', wayout TEXT NOT NULL DEFAULT '', tested_on TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '', log TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (id, model, asked_on)
) WITHOUT ROWID;

-- Words somebody looked for and did not find, without any sender. Emptied after 30 days, never published.
CREATE TABLE wanted (words TEXT NOT NULL, day TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (words, day)) WITHOUT ROWID;

-- Switches ('writing' and 'guests': on or off) and what the timer remembers.
CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO settings VALUES ('writing', 'on'), ('guests', 'on');

CREATE VIRTUAL TABLE words USING fts5 (title, short, got, fix, tags, tokenize = "unicode61 remove_diacritics 2", prefix = '4');
