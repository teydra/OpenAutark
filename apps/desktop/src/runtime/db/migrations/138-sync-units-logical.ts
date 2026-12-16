// Migration 138 (23.1.110, 11.12.2026): sync_units.l – a version's logical time (runtime/devices/sync/apply.ts newer: the
// larger one wins; a local change takes one more than the largest this device holds, units.ts nextLogical). NULL for
// every version from before: it counts as its `at`, so those keep the order they had. The index finds the largest at once.
// Owns: the column. Never: the order itself (stamp.ts).
export const sql = `
ALTER TABLE sync_units ADD COLUMN l INTEGER;
CREATE INDEX IF NOT EXISTS sync_units_l ON sync_units (l);
`;
