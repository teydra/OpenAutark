// Migration 146 (17.12.2026, the person's word): the Telegram bridge is gone – its bot tokens and its table go too.

export const sql = /* sql */ `
DELETE FROM secrets WHERE id IN (SELECT secret_id FROM bridges);
DROP TABLE bridges;
`;
