// Migration 156 (22.12.2026, 3.1.42): how often an account's key was swapped or got a word of the person about it, "Plan credits" or
// their yes (`accounts.key_no`). It travels with the row: two PCs that were apart tell by it whose mark and yes know the key the
// account runs on now (accounts/new-key.ts keyWord); the newer row alone brought back what was given for the key before. 0 for all
// from before, so nothing changes until the next swap or word.
export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN key_no INTEGER NOT NULL DEFAULT 0;
`;