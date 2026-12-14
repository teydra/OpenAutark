-- Synthetic history index only. No production migration is registered; assign a version in dependency order at integration.
CREATE TABLE ranges (
  id TEXT PRIMARY KEY, stream TEXT NOT NULL, from_item TEXT NOT NULL, to_item TEXT NOT NULL,
  t_from INTEGER NOT NULL, t_to INTEGER NOT NULL, made_by TEXT NOT NULL DEFAULT '', agent_id TEXT, task_id TEXT,
  kind TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', keywords TEXT NOT NULL DEFAULT '[]', gist TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL, origins TEXT NOT NULL DEFAULT '[]', expires_at INTEGER,
  closed INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX ranges_stream ON ranges (stream, t_to);
CREATE INDEX ranges_scope ON ranges (scope, t_to);
CREATE TABLE tags (
  scope TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]', uses INTEGER NOT NULL DEFAULT 0, used_at INTEGER NOT NULL,
  PRIMARY KEY (scope, key)
) STRICT;
CREATE TABLE tag_examples (
  id INTEGER PRIMARY KEY, scope TEXT NOT NULL, range_id TEXT NOT NULL, words TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]', gist TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX tag_examples_scope ON tag_examples (scope, created_at);
CREATE INDEX tag_examples_range ON tag_examples (range_id);
