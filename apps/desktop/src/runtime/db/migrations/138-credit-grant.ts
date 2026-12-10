// #504: one owner approval counts on every PC of the company. This row is what travels between the CEO's PCs
// (devices/sync/kinds/credit.ts): the exact key the owner approved, as an HMAC under a salt of that approval, never the
// key. No fingerprint: removed. `approver` (JSON) and `at`: who gave or removed it, for Settings and the security log.
// Each PC still keeps its own proof (137), made only while its key matches.
export const sql = `
CREATE TABLE account_credit_grant (
  account_id TEXT PRIMARY KEY NOT NULL,
  secret_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  salt TEXT,
  fingerprint TEXT,
  approver TEXT,
  at INTEGER
) STRICT;
`;
