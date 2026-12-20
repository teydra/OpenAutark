// Migration 149 (20.12.2026): synced folders never shipped and are removed; their table from migration 148 goes too.
// 148 stays in the list, so a database that already ran it is not "newer than this app".

export const sql = /* sql */ `
DROP TABLE IF EXISTS folder_files;
`;
