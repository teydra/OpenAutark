// Migration 154 (22.12.2026, 2.1.118): a login's place among the logins of its plan kind (`accounts.tone`), which picks its
// colour – given once and synced with the row (accounts/tones.ts). Absent: not numbered yet, or no plan login.
export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN tone INTEGER;
`;
