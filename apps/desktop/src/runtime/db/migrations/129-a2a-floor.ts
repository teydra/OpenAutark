// Migration 129 (A2A activation gate, Felix #441, 05.12.2026): a schema step with no change of its own. Its use is the
// number: an Autark from before A2A (0.3.29 and older, schema 128) refuses to open data at 129 ("newer than this app",
// db/migrate.ts), so a PC installed back to such a build runs nothing on data that may hold a foreign agent's request –
// its own, or one the sync brought – and a backup or repair copy of it is refused there too (portability/backup.ts,
// repair/service.ts). The link side of the gate is the version floor (devices/floor.ts A2A_FLOOR, a2a/floor.ts).
// Owns: that number. Never: a table, a row or an index.
export const sql = '';
