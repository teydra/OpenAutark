// Migration 142 (14.12.2026): the sync is one change list per device (devices/sync/feed.ts). The versions of the old
// index move over in the order they were made (so devices that had synced agree and nothing is rewritten); the old index,
// the version vectors and the agents' working context units are gone. Positions start at zero: each device reads the
// other's list once from the start.
// Owns: the table. Never: what writes it (feed.ts).
export const sql = `
CREATE TABLE feed (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  l INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL DEFAULT '',
  gone INTEGER NOT NULL DEFAULT 0,
  h TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX feed_seq ON feed (seq);
CREATE INDEX feed_l ON feed (l);
INSERT INTO feed (kind, id, seq, l, at, by, gone, h)
  SELECT kind, key, ROW_NUMBER() OVER (ORDER BY at, c, kind, key), COALESCE(l, at), at, '', gone, h FROM sync_units WHERE kind <> 'record';
DROP TABLE sync_units;
DROP TABLE sync_seen;
`;
