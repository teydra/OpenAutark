// Quiet by default: only parts the origin marks notify it before the whole group ends.
export const sql = 'ALTER TABLE splits ADD COLUMN notify INTEGER NOT NULL DEFAULT 0;';
