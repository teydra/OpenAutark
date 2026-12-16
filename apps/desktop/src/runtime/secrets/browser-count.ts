// How many logins a browser profile holds, for the list (11.12.2026, "N logins" per browser): the rows of a Chromium
// Login Data, counted by SQL in a private copy – nothing is decrypted, no key is touched (the one rule for the copy:
// browser-copy.ts). Where the count cannot be had the answer is undefined and the row says so.
// Owns: the count. Never: reads, decrypts, logs or returns a value; keeps a copy (withCopy deletes it).

import { DatabaseSync } from 'node:sqlite';
import { withCopy } from './browser-copy.ts';
import type { FoundSource } from './browser-scan.ts';

const COUNT_SQL = 'SELECT count(*) AS n FROM logins WHERE blacklisted_by_user = 0 AND length(password_value) > 0';

export async function chromiumRows(file: string, tmp: string): Promise<number> {
  return withCopy(file, (copy) => {
    const db = new DatabaseSync(copy, { readOnly: true });
    try { return Number((db.prepare(COUNT_SQL).get() as { n: number | bigint }).n); } finally { db.close(); }
  }, tmp);
}

/** The logins this source holds, or undefined when they cannot be counted (never throws). */
export async function countLogins(source: FoundSource, tmp: string): Promise<number | undefined> {
  try {
    return source.loginData ? await chromiumRows(source.loginData, tmp) : undefined;
  } catch { return undefined; }
}
