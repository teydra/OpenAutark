// Evidence for offering Claude on a Mac where the login is not a file. The caller still checks whose login it is.
// Owns: matching a label to a checked CLI account of this profile. Never: reads Keychain or starts a CLI.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { ProviderId } from '../../shared/model/providers.ts';
import { sameEmail, SIGNED_OUT } from '../accounts/cli-homes.ts';
import { homeKey } from '../accounts/company-homes.ts';
import { hasDisabledCheck } from '../accounts/switches.ts';
import { Db } from '../db/database.ts';
import { DB_FILE } from '../portability/backup.ts';
import { KvRepo } from '../store/kv.ts';
import { dirOf, siblings, type Here } from './profile-pc.ts';

interface Candidate { provider: ProviderId; home?: string; email?: string; signedIn?: boolean; after?: number }
interface Reading {
  id: string; home: string | null; email: string | null; createdAt: number; checkedAt: number | null;
  active: number; disabled: number; blocked: number;
}

// A default login's explicit sign-out lives in that company's kv. A managed home's mark comes in as signedIn: false.
function readings(db: Db): Reading[] {
  const rows = db.all<Reading>(`SELECT id, home, email, created_at AS createdAt, checked_at AS checkedAt,
      state IN ('ok', 'cooling') AND enabled = 1 AND checked_at IS NOT NULL AS active,
      state = 'disabled' AND enabled = 0 AS disabled,
      state = 'needs_login' OR (home IS NULL AND EXISTS (
        SELECT 1 FROM kv WHERE ns = ? AND key = accounts.id
      )) AS blocked
    FROM accounts WHERE auth = 'cli' AND provider = 'claude'`, [SIGNED_OUT]);
  const kv = new KvRepo(db);
  for (const row of rows) {
    if (row.disabled && hasDisabledCheck(kv, row)) row.active = 1;
  }
  return rows;
}

function profileReadings({ app, db }: Here): Reading[] {
  const rows = readings(db);
  for (const entry of siblings(app)?.others ?? []) {
    const dir = dirOf(app, entry);
    const other = new Db(path.join(dir, DB_FILE), { readonly: true }); // takes the company's shared lease
    try {
      if (!existsSync(path.join(dir, REMOVED_FILE))) rows.push(...readings(other));
    } finally { other.close(); }
  }
  return rows;
}

/** One lazy snapshot per list of offers. A folder, an address or an unfinished account alone proves nothing. */
export function keychainOffers(here: Here, platform: NodeJS.Platform = process.platform): (login: Candidate) => boolean {
  let rows: Reading[] | undefined;
  return ({ provider, home, email, signedIn, after }) => {
    if (platform !== 'darwin' || provider !== 'claude' || signedIn !== undefined || !email?.trim()) return false;
    try { rows ??= profileReadings(here); } catch { rows = []; } // no offer on uncertain evidence
    const key = home === undefined ? null : homeKey(home);
    const same = rows.filter((row) => (row.home === null ? null : homeKey(row.home)) === key);
    if (same.some((row) => row.blocked)) return false; // a stale success in another company cannot undo sign-out
    return same.some((row) => row.active && (after === undefined || row.createdAt > after) && sameEmail(row.email ?? undefined, email));
  };
}
