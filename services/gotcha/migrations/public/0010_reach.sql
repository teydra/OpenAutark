-- Every list begins at the texts it shows. Each statement of this file may run twice, so after a break it is started again from the top.
-- As in 0007: BEGIN in capitals and alone in its line, no carriage return.
CREATE INDEX IF NOT EXISTS texts_seen_author ON texts (author, n) WHERE hidden = '' AND hold = '' AND topic <> 'market';
CREATE INDEX IF NOT EXISTS texts_checked ON texts (n) WHERE checked = 1 AND hidden = '' AND hold = '' AND topic <> 'market';
CREATE INDEX IF NOT EXISTS texts_market ON texts (n) WHERE topic = 'market' AND hidden = '' AND hold = '' AND checked = 1;
CREATE INDEX IF NOT EXISTS texts_units ON texts (topic, n) WHERE kind IN ('gotcha', 'article') AND hidden = '' AND hold = '' AND topic <> 'market';
-- Of the texts that share a print or a tag only those that everybody may see, the most useful first, so that a question reads the first few and not 20,000.
-- `good` has 16 steps and changes seldom: not every "it worked" writes all of them anew. For equal ones the oldest text comes first at a print, the newest at a tag.
CREATE TABLE IF NOT EXISTS prints_best (print TEXT NOT NULL, good INTEGER NOT NULL, text INTEGER NOT NULL, PRIMARY KEY (print, good DESC, text)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS tags_best (tag TEXT NOT NULL, good INTEGER NOT NULL, text INTEGER NOT NULL, PRIMARY KEY (tag, good DESC, text DESC)) WITHOUT ROWID;
DROP VIEW IF EXISTS texts_good;
CREATE VIEW texts_good AS SELECT n, kind, 1 + 4 * ((worked_named > 0) + (worked_named > 2) + (worked_named > 9)) + (worked > 0) + (worked > 2) + (worked > 9) AS good FROM texts WHERE hidden = '' AND hold = '' AND topic <> 'market';
-- Triggers fill both, so it makes no difference which program writes a text.
DROP TRIGGER IF EXISTS prints_in;
CREATE TRIGGER prints_in AFTER INSERT ON prints
BEGIN
  INSERT OR IGNORE INTO prints_best (print, good, text) SELECT new.print, g.good, g.n FROM texts_good g WHERE g.n = new.text;
END;
DROP TRIGGER IF EXISTS prints_out;
CREATE TRIGGER prints_out AFTER DELETE ON prints
BEGIN
  DELETE FROM prints_best WHERE print = old.print AND good = (SELECT g.good FROM texts_good g WHERE g.n = old.text) AND text = old.text;
END;
DROP TRIGGER IF EXISTS tags_in;
CREATE TRIGGER tags_in AFTER INSERT ON tags
BEGIN
  INSERT OR IGNORE INTO tags_best (tag, good, text) SELECT new.tag, g.good, g.n FROM texts_good g WHERE g.n = new.text AND g.kind IN ('gotcha', 'article');
END;
DROP TRIGGER IF EXISTS tags_out;
CREATE TRIGGER tags_out AFTER DELETE ON tags
BEGIN
  DELETE FROM tags_best WHERE tag = old.tag AND good = (SELECT g.good FROM texts_good g WHERE g.n = old.text) AND text = old.text;
END;
DROP TRIGGER IF EXISTS texts_better;
CREATE TRIGGER texts_better AFTER UPDATE OF hold, hidden, topic, kind, worked, worked_named ON texts WHEN (old.hidden = '' AND old.hold = '' AND old.topic <> 'market') <> (new.hidden = '' AND new.hold = '' AND new.topic <> 'market') OR old.kind <> new.kind
  OR 1 + 4 * ((old.worked_named > 0) + (old.worked_named > 2) + (old.worked_named > 9)) + (old.worked > 0) + (old.worked > 2) + (old.worked > 9) <> 1 + 4 * ((new.worked_named > 0) + (new.worked_named > 2) + (new.worked_named > 9)) + (new.worked > 0) + (new.worked > 2) + (new.worked > 9)
BEGIN
  DELETE FROM prints_best WHERE (print, good, text) IN (SELECT x.print, 1 + 4 * ((old.worked_named > 0) + (old.worked_named > 2) + (old.worked_named > 9)) + (old.worked > 0) + (old.worked > 2) + (old.worked > 9), old.n FROM prints x WHERE x.text = old.n);
  DELETE FROM tags_best WHERE (tag, good, text) IN (SELECT x.tag, 1 + 4 * ((old.worked_named > 0) + (old.worked_named > 2) + (old.worked_named > 9)) + (old.worked > 0) + (old.worked > 2) + (old.worked > 9), old.n FROM tags x WHERE x.text = old.n);
  INSERT OR IGNORE INTO prints_best (print, good, text) SELECT x.print, g.good, g.n FROM texts_good g JOIN prints x ON x.text = g.n WHERE g.n = new.n;
  INSERT OR IGNORE INTO tags_best (tag, good, text) SELECT x.tag, g.good, g.n FROM texts_good g JOIN tags x ON x.text = g.n WHERE g.n = new.n AND g.kind IN ('gotcha', 'article');
END;
DELETE FROM prints_best;
DELETE FROM tags_best;
INSERT INTO prints_best (print, good, text) SELECT x.print, g.good, g.n FROM texts_good g JOIN prints x ON x.text = g.n;
INSERT INTO tags_best (tag, good, text) SELECT x.tag, g.good, g.n FROM texts_good g JOIN tags x ON x.text = g.n WHERE g.kind IN ('gotcha', 'article');
-- Which build of the search a text went in with (WORDS in store.mjs). Without an entry, or with an older one, "node jobs/deploy.mjs words" makes its words again.
CREATE TABLE IF NOT EXISTS worded (text INTEGER PRIMARY KEY, build INTEGER NOT NULL);
