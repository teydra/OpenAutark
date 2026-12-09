// Migration 136 (09.12.2026, task 3.4.47 – Konrad): `prepaid_only` – the person confirmed that the organisation behind a key
// with plan credits (Account.credits) has no payment method and no auto-reload (Account.prepaidOnly): with paid use off it
// serves once every plan is out of included quota (runtime/accounts/paid-lock.ts). 0 for every account that exists. It
// travels to the company's other PCs like `credits` (devices/sync/tables.ts; an older PC leaves the column out).
// 135 is taken by agent-look (batch 0.3.44).
// Owns: this column. Never: the routing rule.

export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN prepaid_only INTEGER NOT NULL DEFAULT 0;
`;
