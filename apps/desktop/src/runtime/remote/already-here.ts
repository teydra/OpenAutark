// A company once per PC (CEO 21.12.2026: on the notebook ORENDA was joined twice, in two company folders – two devices of
// it, one never synced – and the menu showed it twice). A join (join.ts, grant.ts) – and already the look before "+" ›
// Connect makes a new folder (service.ts find, find.ts refuseHeld) – is refused when another company folder
// here already holds that company's key: its stored key row (kv 'company'/'key', company/keys.ts – the public half only)
// names it. Each other folder is read read-only under its shared lease, as accounts/company-homes.ts reads accounts; this
// very folder (a join again after a reset) and a removed one (REMOVED_FILE, root/companies.ts listCompanies) do not count,
// nor one that cannot be read right now – a busy file never blocks a join.
// Owns: that look and its text. Never: changes another company's data (only SQLite's -wal/-shm files and the shared
// lease's lock file may appear there, as for accounts/company-homes.ts), or reads its private half.

import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { companyNames } from '../../shared/model/companies.ts';
import { DB_FILE } from '../portability/backup.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** What the person sees: the company named as the menu names it. */
export const alreadyHereText = (name: string): string => `This company is already on this PC (${name}). Open it there; to join it again, remove that copy first.`;

/** The public company key stored in the company folder `dir`; undefined when it holds none or cannot be read now. */
export function storedCompanyKey(dir: string): string | undefined {
  try {
    using lease = companyOwnership(dir, 'shared');
    void lease;
    using db = new DatabaseSync(path.join(dir, DB_FILE), { readOnly: true, timeout: 1000 });
    const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
    const pub = row ? (JSON.parse(String(row.value)) as { pub?: unknown } | null)?.pub : undefined;
    return typeof pub === 'string' && pub ? pub : undefined;
  } catch {
    return undefined;
  }
}

/** Why this company folder may not join the company with key `company`: another folder here holds it already; else undefined. */
export function alreadyHere(app: CompanyApp, company: string, read: (dir: string) => string | undefined = storedCompanyKey): string | undefined {
  const entries = listCompanies(app);
  const names = companyNames(entries);
  const at = entries.findIndex((entry) => {
    const dir = entry.current ? undefined : companyFolder(app, entry.id);
    return dir !== undefined && read(dir) === company;
  });
  return at < 0 ? undefined : alreadyHereText(names[at]);
}
