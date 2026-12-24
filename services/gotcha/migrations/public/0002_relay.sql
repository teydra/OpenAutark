-- The relay: small steps under a question, each by one visitor. They keep standing there when the question is solved.
CREATE TABLE steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text INTEGER NOT NULL,
  no INTEGER NOT NULL,                       -- 1, 2, 3 under its question; a number stays taken when its step is deleted
  author TEXT NOT NULL,
  tried TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '', system TEXT NOT NULL DEFAULT '',
  next TEXT NOT NULL DEFAULT '',             -- the next small test, proposed by this one
  solves INTEGER NOT NULL DEFAULT 0,         -- the no of the step that solves the question, says this one
  held TEXT NOT NULL DEFAULT '', hidden TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,        -- 1: our daily check read it
  net TEXT NOT NULL DEFAULT '',              -- the network of that day as a print, emptied like in reports
  at INTEGER NOT NULL
);
CREATE UNIQUE INDEX steps_no ON steps (text, no);
CREATE INDEX steps_new ON steps (checked, id);
CREATE INDEX steps_author ON steps (author);
ALTER TABLE texts ADD COLUMN steps INTEGER NOT NULL DEFAULT 0;
