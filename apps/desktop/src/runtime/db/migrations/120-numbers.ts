// Migration 120 (identity-sync P4, 30.11.2026): the two number lists of runtime/numbers. `users` – one row per user (the
// CEO, a colleague, an AI agent) with its number for ever and the record it is (`ref`: 'human', a per_/ag_ id or a stamp);
// name, title, manager and status stay in the person's or agent's own row. The devices list is the `devices` table itself:
// its number `n`, its user, who accepted it and when, and "communication only". `stamp_counters` is this device's counter
// per user – local, never synced (the `c` of a stamp u.d.c, shared/stamp.ts).
// Owns: those tables and columns. Never: data conversions (121 numbers the existing rows).
export const sql = `
CREATE TABLE users (
  n INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, added_at INTEGER NOT NULL, added_by INTEGER
) STRICT;
ALTER TABLE devices ADD COLUMN n INTEGER;
ALTER TABLE devices ADD COLUMN user_n INTEGER;
ALTER TABLE devices ADD COLUMN added_by INTEGER;
ALTER TABLE devices ADD COLUMN added_at INTEGER;
ALTER TABLE devices ADD COLUMN comm_only INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX devices_n ON devices(n) WHERE n IS NOT NULL;
CREATE TABLE stamp_counters (user INTEGER PRIMARY KEY, counter INTEGER NOT NULL) STRICT;
`;
