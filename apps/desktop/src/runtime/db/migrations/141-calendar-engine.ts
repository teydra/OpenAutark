// Migration 141 (12.12.2026, rebuild C step 2): a connected ACCOUNT (calendar_sources) holds several CALENDARS. A mirrored
// entry is therefore keyed (source, calendar, external id), and a repeating one also keeps its series' id and the
// occurrence's original start as the provider names it. What a read knows lives beside the rows, per calendar:
// the calendar list (calendar_collections), one read state per calendar with its cursor (calendar_streams) and, for CalDAV,
// the raw objects as the server holds them (calendar_objects). All four are a local cache: never synced to another device,
// rebuilt from the provider at any time. So the mirrored rows of connected calendars are dropped here (the next sync reads
// them again) and the account-wide sync_token goes.
// Owns: these columns and tables. Never: a row of the app's own calendar (source_id 'local').
export const sql = `
DELETE FROM calendar_events WHERE source_id <> 'local';
ALTER TABLE calendar_events ADD COLUMN calendar_id TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN series_id TEXT;
ALTER TABLE calendar_events ADD COLUMN series_key TEXT;
DROP INDEX calendar_events_external;
CREATE UNIQUE INDEX calendar_events_external ON calendar_events(source_id, calendar_id, external_id);

ALTER TABLE calendar_sources DROP COLUMN sync_token;

CREATE TABLE calendar_collections (
  source_id TEXT NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  access TEXT NOT NULL,
  writable INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  gone_at INTEGER,
  PRIMARY KEY (source_id, calendar_id)
) STRICT;

CREATE TABLE calendar_streams (
  source_id TEXT NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  query TEXT NOT NULL,
  window_from INTEGER NOT NULL,
  window_to INTEGER NOT NULL,
  cursor TEXT,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, calendar_id)
) STRICT;

CREATE TABLE calendar_objects (
  source_id TEXT NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  href TEXT NOT NULL,
  etag TEXT NOT NULL,
  ics TEXT NOT NULL,
  PRIMARY KEY (source_id, calendar_id, href)
) STRICT;
`;
