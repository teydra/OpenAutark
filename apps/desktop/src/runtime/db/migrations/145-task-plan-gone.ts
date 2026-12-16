// Migration 145 (16.12.2026, the person's word): AI checklists are gone – the stored points (ledger.plan) go too.

export const sql = /* sql */ `
UPDATE tasks SET ledger = json_remove(ledger, '$.plan') WHERE json_extract(ledger, '$.plan') IS NOT NULL;
`;
