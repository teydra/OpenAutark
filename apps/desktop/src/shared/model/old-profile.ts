// Constants main and runtime share about older data (the takeover of old profiles went 20.12.2026, D2: data this version
// cannot carry is kept aside per table by runtime/db/quarantine.ts and the Manager gets a task about it).
// Owns: the support floor, the old folder name and SQLite's words for an unreadable file. Never: behaviour (db/upgrade.ts).

/** Schema of v0.3.18, the compact baseline: the oldest data this app upgrades step by step (db/migrate.ts re-exports it).
 *  Older data (0.3.3–0.3.17) is carried table by table with its file kept (5B11, 20.12.2026: no all-versions chain). */
export const MIN_UPGRADE_SCHEMA = 113;
/** The data folder of the product's old name. Releases up to 0.3.17 moved it to "Autark" once – only while "Autark" held no database yet. */
export const OLD_FOLDER = 'Proactive Agent Workforce';
/** SQLite's words for a file that is damaged or no database (db/upgrade.ts data_unreadable). */
export const UNREADABLE = /malformed|not a database|file is encrypted|SQLITE_(?:CORRUPT|NOTADB)/i;
