// How many logins a browser holds, for the scan list (11.12.2026, "N logins" per browser): the rows of a Chromium Login Data
// (counted in a private copy, browser-copy.ts, by SQL – nothing is decrypted, no key is touched; the rule for the copy: runtime/rpc/handlers/browser-import.ts) and the entries of a
// Firefox logins.json (a JSON list of encrypted entries, only its length is used). Where a count cannot be had – Windows Chrome
// keeps its Login Data locked while it runs – the answer is undefined and the list says "export needed".
// Owns: the count. Never: reads, decrypts, logs or returns a value; keeps a copy (withCopy deletes it).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withCopy } from './browser-copy.ts';
import { profilesOf, type FoundSource } from './browser-scan.ts';

const COUNT_SQL = 'SELECT count(*) AS n FROM logins WHERE blacklisted_by_user = 0 AND length(password_value) > 0';

async function chromiumRows(file: string, tmp: string): Promise<number> {
  return withCopy(file, (copy) => {
    const db = new DatabaseSync(copy, { readOnly: true });
    try { return Number((db.prepare(COUNT_SQL).get() as { n: number | bigint }).n); } finally { db.close(); }
  }, tmp);
}

function firefoxEntries(root: string): number {
  let total = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name, 'logins.json');
    if (!entry.isDirectory() || !existsSync(file)) continue;
    const list = (JSON.parse(readFileSync(file, 'utf8')) as { logins?: unknown }).logins;
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

/** The logins this source holds, or undefined when they cannot be counted without an export (never throws). */
export async function countLogins(source: FoundSource, tmp: string): Promise<number | undefined> {
  try {
    if (source.browser === 'firefox') return (source.dirs ?? []).reduce((sum, dir) => sum + (existsSync(dir) ? firefoxEntries(dir) : 0), 0);
    if (source.loginData) return await chromiumRows(source.loginData, tmp);
    let total = 0;
    for (const dir of source.dirs ?? []) {
      for (const profile of profilesOf(dir)) {
        const file = path.join(dir, profile.folder, 'Login Data');
        if (existsSync(file)) total += await chromiumRows(file, tmp);
      }
    }
    return total;
  } catch { return undefined; }
}
