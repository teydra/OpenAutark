-- Whoever deletes a name is found in every table by the id. Without these two a single such call would read every report and every like there is.
CREATE INDEX IF NOT EXISTS reports_who ON reports (who) WHERE who <> '';
CREATE INDEX IF NOT EXISTS likes_who ON likes (who);
