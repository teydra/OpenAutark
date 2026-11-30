// Migration 115 (29.11.2026, the agent folds its own context): `splits.pick`, the JSON of what a 'fork' part's copy of its
// parent's record starts without ({hide?, hideBefore?, keep?}: item ids as context.list shows them; splits/fork.ts hands it to
// context/ledger/fold.ts foldCopy). NULL: nothing is left out. A split row written before it has none.
// Owns: that one column. Never: touches a row.
export const sql = `ALTER TABLE splits ADD COLUMN pick TEXT;`;
