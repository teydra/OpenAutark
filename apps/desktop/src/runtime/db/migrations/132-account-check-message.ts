// Migration 131 (07.12.2026, live: Claude plans reached a PC by device sync, `claude` was never installed there, every check
// said "not installed" and Autark kept only 'failing' – nobody could see why for an hour): `check_message` – why the last
// account check on this PC failed (Account.checkMessage), NULL for every account that exists and for every account that does
// not fail. It stays on this PC (devices/sync/tables.ts skips it), like the state it explains.
// Owns: this column. Never: the state itself.

export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN check_message TEXT;
`;
