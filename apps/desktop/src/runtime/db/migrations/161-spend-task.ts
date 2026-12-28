// Migration 161 (28.12.2026): a booked purchase names the task it was made for, so Settings can show what money was spent on
// (spend/ledger.ts, spend.list). Older rows stay without one.

export const sql = /* sql */ `
ALTER TABLE spend ADD COLUMN task_id TEXT;
`;
