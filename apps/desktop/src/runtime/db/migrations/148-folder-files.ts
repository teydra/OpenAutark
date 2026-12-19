// Migration 148: the folder sync (devices/folders): what every member of a synced folder holds at each path. `sha` '' = deleted
// there, `vv` = the version's counts (core.ts). `seen` never travels: the file's stamp when this device last read that content.

export const sql = /* sql */ `
CREATE TABLE folder_files (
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
