-- What nobody has read yet, because the model of our check was silent (why = 'silent') or because its network had its share of the day ('network').
-- A new text, comment or step stands in its own table, out of sight: texts.hold, comments.hidden and steps.hidden say why. Here is the list for the timer.
-- A correction, the lines of a profile and the words beside a report have no other place: their words stand here and nowhere else until they are read.
-- Afterwards why says what came of it, for the writer: 'order', 'daily check' or 'changed'. The words are gone then.
-- Each statement of this file may run twice, so after a break it is started again from the top.
CREATE TABLE IF NOT EXISTS waiting (
  id INTEGER PRIMARY KEY AUTOINCREMENT,         -- a changed one gets a new number, so that a mark of the daily check fits only what it read
  what TEXT NOT NULL,                           -- text, comment, step, correction, profile, report
  ref TEXT NOT NULL,                            -- its number or id in its own table
  text INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL DEFAULT '',
  net TEXT NOT NULL DEFAULT '',                 -- the network of that day as a print: the same words sent twice are one
  words TEXT NOT NULL DEFAULT '{}',
  why TEXT NOT NULL,
  asked INTEGER NOT NULL DEFAULT 0,             -- how often the timer asked the model
  mute INTEGER NOT NULL DEFAULT 0,              -- how often the model was silent about this one while it answered about others
  at INTEGER NOT NULL,
  UNIQUE (what, ref)
);
CREATE INDEX IF NOT EXISTS waiting_text ON waiting (text);
CREATE INDEX IF NOT EXISTS waiting_author ON waiting (author);
CREATE INDEX IF NOT EXISTS waiting_due ON waiting (asked, at, id) WHERE why = 'silent';
CREATE INDEX IF NOT EXISTS comments_waiting ON comments (id) WHERE hidden IN ('silent', 'network');
CREATE INDEX IF NOT EXISTS steps_waiting ON steps (id) WHERE hidden IN ('silent', 'network');

-- What does not wait any more leaves the list by itself, whoever changed it. BEGIN in capitals, no carriage return: see 0007.
DROP TRIGGER IF EXISTS waiting_text_over;
CREATE TRIGGER waiting_text_over AFTER UPDATE OF hold, hidden, author ON texts WHEN (old.hold = 'silent' AND new.hold <> 'silent') OR (old.hidden = '' AND new.hidden <> '') OR old.author <> new.author
BEGIN
  DELETE FROM waiting WHERE text = new.n AND (what = 'text' OR (what = 'correction' AND old.author <> new.author));
END;
DROP TRIGGER IF EXISTS waiting_comment_over;
CREATE TRIGGER waiting_comment_over AFTER UPDATE OF hidden ON comments WHEN old.hidden IN ('silent', 'network') AND new.hidden NOT IN ('silent', 'network')
BEGIN
  DELETE FROM waiting WHERE what = 'comment' AND ref = CAST(new.id AS TEXT);
END;
DROP TRIGGER IF EXISTS waiting_comment_gone;
CREATE TRIGGER waiting_comment_gone AFTER DELETE ON comments WHEN old.hidden IN ('silent', 'network')
BEGIN
  DELETE FROM waiting WHERE what = 'comment' AND ref = CAST(old.id AS TEXT);
END;
DROP TRIGGER IF EXISTS waiting_step_over;
CREATE TRIGGER waiting_step_over AFTER UPDATE OF hidden ON steps WHEN old.hidden IN ('silent', 'network') AND new.hidden NOT IN ('silent', 'network')
BEGIN
  DELETE FROM waiting WHERE what = 'step' AND ref = CAST(new.id AS TEXT);
END;
DROP TRIGGER IF EXISTS waiting_step_gone;
CREATE TRIGGER waiting_step_gone AFTER DELETE ON steps WHEN old.hidden IN ('silent', 'network')
BEGIN
  DELETE FROM waiting WHERE what = 'step' AND ref = CAST(old.id AS TEXT);
END;
DROP TRIGGER IF EXISTS waiting_report_gone;
CREATE TRIGGER waiting_report_gone AFTER DELETE ON reports
BEGIN
  DELETE FROM waiting WHERE what = 'report' AND ref = CAST(old.id AS TEXT);
END;
DROP TRIGGER IF EXISTS waiting_profile_gone;
CREATE TRIGGER waiting_profile_gone AFTER DELETE ON profiles
BEGIN
  DELETE FROM waiting WHERE author = old.id;
END;
