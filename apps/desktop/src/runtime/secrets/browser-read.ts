// Reads one Chromium profile's saved logins (owner 09.12.2026, "Find browser passwords"; simplified 15.12.2026 – Windows
// is now read the same direct way as Linux and Mac, with DPAPI instead of a keyring): a private copy of its Login Data
// (browser-copy.ts) is opened with node:sqlite and each row with a password is unlocked with the browser's key
// (browser-keys.ts). A browser source is just another producer of the existing ImportedLogin (import-parse.ts): the
// caller builds a ParsedExport from it and the one import path (import.ts importParsed) stores it. Skipped: a row with
// an empty password (a "never save" mark, a passkey-only row). A row that cannot be unlocked is counted – never
// dropped without a word; a "v20" row (Chrome's own app-bound encryption, no key this reads) is counted apart from an
// ordinary locked one, so the person is told why, honestly.
// A password is read only after the person ticked a profile and clicked (security review 09.12.2026); the list counts
// rows without decrypting (browser-count.ts). The rule for the copies: browser-copy.ts.
// Owns: the SQL and the mapping of a row. Never: logs, returns or keeps a value beyond the ImportedLogin list it hands
// back; writes anything but its temp copy (deleted at once).

import { DatabaseSync } from 'node:sqlite';
import type { BrowserKind } from '../../shared/model/browser-export.ts';
import { withCopy } from './browser-copy.ts';
import { decryptValue, prefixOf, type BrowserKeys, type KeyLookup } from './browser-keys.ts';
import { MAX_IMPORT_ROWS, safeUrl, type ImportedLogin } from './import-parse.ts';

/** What one Login Data gave: the logins, how many rows it could not unlock, and of those how many only because Chrome's own app-bound encryption locks them everywhere outside Chrome. */
export interface ChromiumRead { logins: ImportedLogin[]; locked: number; appBound: number }

const WITH_PASSWORD = 'blacklisted_by_user = 0 AND length(password_value) > 0';

interface Row { origin_url: string | null; signon_realm: string | null; username_value: string | null; password_value: Uint8Array }

/** The logins of a Login Data, unlocked with `keys` (a key is looked up only for a prefix some row has; `dir` is the browser's own user-data folder, needed on Windows). */
export async function readChromium(file: string, browser: BrowserKind, keys: KeyLookup, tmp: string, dir: string | undefined, platform: NodeJS.Platform): Promise<ChromiumRead> {
  const rows = await withCopy(file, (copy) => {
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      return db.prepare(`SELECT origin_url, signon_realm, username_value, password_value FROM logins WHERE ${WITH_PASSWORD} LIMIT ${MAX_IMPORT_ROWS}`).all() as unknown as Row[];
    } finally { db.close(); }
  }, tmp);
  const logins: ImportedLogin[] = [];
  let locked = 0;
  let appBound = 0;
  const held: BrowserKeys = {};
  for (const prefix of new Set(rows.map((row) => prefixOf(row.password_value)))) if (prefix) held[prefix] = await keys(browser, prefix, dir);
  for (const row of rows) {
    const prefix = prefixOf(row.password_value);
    const password = decryptValue(row.password_value, held, platform);
    if (!password) { if (prefix === 'v20') appBound++; else locked++; continue; }
    const where = row.origin_url || row.signon_realm || undefined;
    const url = safeUrl(where);
    const name = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#@]+)(?::\d+)?(?:[/?#]|$)/i.exec(where ?? '')?.[1]?.slice(0, 120); // the site as the browser wrote it (a non-ASCII name stays as it is)
    const username = row.username_value?.trim();
    logins.push({ type: 'login', password, ...(name && !where?.startsWith('android:') ? { name } : {}), ...(url ? { url } : {}), ...(username ? { username: username.slice(0, 320) } : {}) });
  }
  return { logins, locked, appBound };
}
