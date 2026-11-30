// Migration 125 (identity-sync P6, 30.11.2026): the unit index in change order. A link-up reads what the other device lacks
// page by page in the order the units changed (devices/sync/units.ts lacking: kind, then time, source, counter, key);
// without an index every page sorted all units of its kind – company-2's 387,000 record entries took 0.45 s a page, some
// 970 pages for a device that holds none of them. The (src, c) index of 122 goes: no query reads it.
// Owns: those two indexes. Never: a unit's row.
export const sql = `
DROP INDEX IF EXISTS sync_units_src;
CREATE INDEX sync_units_order ON sync_units(kind, at, src, c, key);
`;
