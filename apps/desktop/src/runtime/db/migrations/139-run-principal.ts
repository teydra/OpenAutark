// Migration 139 (Rebuild A step 0, 12.12.2026): runs.principal and wakes.principal – the scope a turn acts for ('company' or
// 'user:<n>', shared/model/scope.ts). Tags only: nothing reads it to hide or allow anything yet. NULL on every row from before:
// a run without one is read as the company's (runtime/scope.ts).
// Owns: the two columns. Never: what a principal may see (that is the key, step 4).
export const sql = `
ALTER TABLE runs ADD COLUMN principal TEXT;
ALTER TABLE wakes ADD COLUMN principal TEXT;
`;