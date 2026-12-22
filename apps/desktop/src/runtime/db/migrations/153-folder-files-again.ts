// Migration 153 (22.12.2026, 2.1.121): the synced folders (devices/folders) are back, and with them the table that 148 made
// and 149 dropped – what every member of a synced folder holds at each path. `sha` '' = deleted there, `vv` = the version's
// counts (core.ts). `seen` never travels: the file's stamp when this device last read that content.
// IF NOT EXISTS: a build from between 148 and 149 may still have it.
// A folder set up in such a build goes on: it reads its files anew, and what the other devices hold is asked for once more
// (kv `folders.again` says whom this device has asked already). Their lines in the change list outlived the rows, so what comes
// is no news by its version: those lines go back to version 0. Not this device's own: its next change must count above them.
// Never: the folders' other settings (kv `folders.*`).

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
DELETE FROM kv WHERE ns = 'folders.again';
UPDATE feed SET l = 0, at = 0
 WHERE kind = 'folder_files' AND gone = 0 AND by <> COALESCE((SELECT id FROM devices WHERE self = 1), '')
   AND id NOT IN (SELECT folder || '/' || member || '/' || rel FROM folder_files);
`;
