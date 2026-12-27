-- The pages /on/<product>. `made` = 0: something on it changed, the timer makes it again. `turn` counts these changes, so that one
-- that comes while the page is drawn is not lost. `full`: it holds more than versions.
CREATE TABLE on_pages (
  name TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  made INTEGER NOT NULL DEFAULT 0,
  turn INTEGER NOT NULL DEFAULT 0,
  full INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX on_pages_made ON on_pages (made);
-- Which tags stand for a product: "node" and "nodejs" are the same, "openai" is two packages.
CREATE TABLE on_names (tag TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (tag, name)) WITHOUT ROWID;
CREATE INDEX on_names_name ON on_names (name);
