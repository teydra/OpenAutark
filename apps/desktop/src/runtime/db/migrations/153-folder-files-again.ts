// Migration 153 (22.12.2026, 2.1.121): the synced folders (devices/folders) are back, and with them the table that 148 made
// and 149 dropped – what every member of a synced folder holds at each path. `sha` '' = deleted there, `vv` = the version's
// counts (core.ts). `seen` never travels: the file's stamp when this device last read that content.
// IF NOT EXISTS: a build from between 148 and 149 may still have it.
// Never: the folders' settings (kv `folders.*`); a folder set up in such a build goes on and reads its files anew.

export const sql = /* sql */ `
CREATE TABLE IF NOT EXISTS folder_files (
  folder TEXT NOT NULL,
  member TEXT NOT NULL,
  rel TEXT NOT NULL,
  sha TEXT NOT NULL,
  size INTEGER NOT NULL,
  at INTEGER NOT NULL,
  vv TEXT NOT NULL,
  seen TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (folder, rel, member)
) WITHOUT ROWID;
`;
