-- The search leaves out held and hidden texts and finds a topic by itself: marked words in the column tags say both (MARK in store.mjs, U+E000 = 57344).
-- Every statement of this file may run twice, so after a break it is started again from the top. The trigger comes first: a text let out in between is marked by it.
-- BEGIN in capitals and no carriage return in this file: otherwise Cloudflare cuts the trigger at its first semicolon and refuses the migration.
DROP TRIGGER IF EXISTS texts_away;
CREATE TRIGGER texts_away AFTER UPDATE OF hold, hidden, topic ON texts WHEN (old.hold = '' AND old.hidden = '') <> (new.hold = '' AND new.hidden = '') OR old.topic <> new.topic
BEGIN
  UPDATE words SET tags = substr(tags, 1, instr(tags || ' ' || char(57344), ' ' || char(57344)) - 1) || ' ' || char(57344) || new.topic || iif(new.hold = '' AND new.hidden = '', '', ' ' || char(57344) || 'away') WHERE rowid = new.n;
END;
-- What stands there behind the first mark is written anew, never added to.
UPDATE words SET tags = substr(tags, 1, instr(tags || ' ' || char(57344), ' ' || char(57344)) - 1) || (SELECT ' ' || char(57344) || t.topic || iif(t.hold = '' AND t.hidden = '', '', ' ' || char(57344) || 'away') FROM texts t WHERE t.n = words.rowid)
  WHERE rowid IN (SELECT n FROM texts);
-- The two lists of /open, each with only the texts that belong in it. The conditions are those of the questions in store.mjs, word for word.
CREATE INDEX IF NOT EXISTS texts_asked ON texts (n) WHERE kind = 'question' AND hidden = '' AND hold = '' AND topic <> 'market';
CREATE INDEX IF NOT EXISTS texts_unsure ON texts (n) WHERE kind = 'gotcha' AND state IN ('NOT CONFIRMED YET', 'DISPUTED', 'QUIET SINCE') AND hidden = '' AND hold = '' AND topic <> 'market';
-- The same for /all and /topics/<topic>.
CREATE INDEX IF NOT EXISTS texts_seen ON texts (n) WHERE hidden = '' AND hold = '' AND topic <> 'market';
CREATE INDEX IF NOT EXISTS texts_seen_topic ON texts (topic, n) WHERE hidden = '' AND hold = '' AND topic <> 'market';
