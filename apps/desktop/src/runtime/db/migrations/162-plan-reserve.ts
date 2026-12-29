// Migration 162 (29.12.2026): the share of a plan's week that stays for the person (Account.reservePercent,
// shared/model/plan-reserve.ts). Empty: agents may use all of it, as before.

export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN reserve_percent INTEGER;
`;
