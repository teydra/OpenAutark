// Migration 155 (22.12.2026, 2.1.118): a login's place among the logins of its plan kind (`accounts.tone`), which picked its
// colour. Unused since 26.12.2026 (one colour per provider, ui/lib/plan-ink.ts). The column stays: applied migrations are
// never rewritten, and a linked device with an older version still sends it.
export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN tone INTEGER;
`;
