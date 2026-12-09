// Reads one Chromium profile's saved logins (owner 09.12.2026, "Find browser passwords"; Linux and Mac): a private copy of
// its Login Data (browser-copy.ts) is opened with node:sqlite and each row with a password is unlocked with the browser's
// key (browser-keys.ts). A browser source is just another producer of the existing ImportedLogin (import-parse.ts): the caller
// builds a ParsedExport from it and the one import path (import.ts importParsed) stores it. Skipped: a row with an empty
// password (a "never save" mark, a passkey-only row). A row that cannot be unlocked is counted – never dropped without a word.
// Counting rows needs no key and no unlocking.
// Owns: the SQL and the mapping of a row. Never: logs, returns or keeps a value beyond the ImportedLogin list it hands back;
// writes anything but its temp copy (deleted at once).

import { DatabaseSync } from 'node:sqlite';
import type { BrowserKind } from '../../shared/model/browser-export.ts';
import { withCopy } from './browser-copy.ts';
import { decryptValue, prefixOf, type BrowserKeys, type KeyLookup } from './browser-keys.ts';
import { MAX_IMPORT_ROWS, safeUrl, type ImportedLogin } from './import-parse.ts';

/** What one Login Data gave: the logins, and how many rows it could not unlock. */
export interface ChromiumRead { logins: ImportedLogin[]; locked: number }

const WITH_PASSWORD = 'blacklisted_by_user = 0 AND length(password_value) > 0';

/** How many logins a Login Data holds (rows with a password; nothing is unlocked). */
export function countLogins(file: string, tmp?: string): Promise<number> {
  return withCopy(file, (copy) => {
    const db = new DatabaseSync(copy);
    try {
      return Number((db.prepare(`SELECT COUNT(*) AS n FROM logins WHERE ${WITH_PASSWORD}`).get() as { n: number | bigint }).n);
    } finally { db.close(); }
  }, tmp);
}

interface Row { origin_url: string | null; signon_realm: string | null; username_value: string | null; password_value: Uint8Array }

/** The logins of a Login Data, unlocked with `keys` (a key is looked up only for a prefix some row has). */
export async function readChromium(file: string, browser: BrowserKind, keys: KeyLookup, tmp?: string): Promise<ChromiumRead> {
  const rows = await withCopy(file, (copy) => {
    const db = new DatabaseSync(copy);
    try {
      return db.prepare(`SELECT origin_url, signon_realm, username_value, password_value FROM logins WHERE ${WITH_PASSWORD} LIMIT ${MAX_IMPORT_ROWS}`).all() as unknown as Row[];
    } finally { db.close(); }
  }, tmp);
  const logins: ImportedLogin[] = [];
  let locked = 0;
  const held: BrowserKeys = {};
  for (const prefix of new Set(rows.map((row) => prefixOf(row.password_value)))) if (prefix) held[prefix] = await keys(browser, prefix);
  for (const row of rows) {
    const password = decryptValue(row.password_value, held);
    if (!password) { locked++; continue; }
    const where = row.origin_url || row.signon_realm || undefined;
    const url = safeUrl(where);
    const name = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#@]+)(?::\d+)?(?:[/?#]|$)/i.exec(where ?? '')?.[1]?.slice(0, 120); // the site as the browser wrote it (a non-ASCII name stays as it is)
    const username = row.username_value?.trim();
    logins.push({ type: 'login', password, ...(name && !where?.startsWith('android:') ? { name } : {}), ...(url ? { url } : {}), ...(username ? { username: username.slice(0, 320) } : {}) });
  }
  return { logins, locked };
}
