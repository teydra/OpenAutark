// Which CLI homes the companies on this PC run, read from each company's own account rows: persons told apart
// (root/profiles.ts) once shared one plan store, so a folder's place alone does not say whose sign-in it holds.
// Owns: reading other companies' account homes, under their lease. Never: writes into a company, or takes an
// unreadable one for an empty one.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership, REPLACING } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { isCompanyId, REMOVED_FILE } from '../../shared/model/companies.ts';
import { DB_FILE } from '../portability/backup.ts';
import { relation } from '../root/profiles.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** One path spelled one way (Windows paths ignore case). */
export const homeKey = (dir: string): string => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

/** Every other company's folder here; throws when they cannot be listed or one is just being replaced. */
function otherCompanies(app: CompanyApp): string[] {
  const info = app.companies;
  if (!info) return [];
  // The UI list omits absent folders and swallows enumeration errors. A
  // secondary company can be between renames with only its marker visible.
  const folders = [info.first];
  for (const entry of readdirSync(info.dir, { withFileTypes: true })) {
    if (entry.name.endsWith(REPLACING)) throw new Error('A company is being replaced');
    if (isCompanyId(entry.name) && (entry.isDirectory() || entry.isSymbolicLink())) folders.push(path.join(info.dir, entry.name));
  }
  return folders.filter((folder) => path.resolve(folder) !== path.resolve(app.dataDir));
}

/** The homes (homeKey) a company's CLI accounts run in; none for a removed one. Throws when they cannot be read. */
function homesOf(folder: string, leases: DisposableStack): Set<string> {
  leases.use(companyOwnership(folder, 'shared'));
  if (existsSync(path.join(folder, REMOVED_FILE))) return new Set();
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
  return new Set(db.prepare("SELECT home FROM accounts WHERE auth = 'cli' AND home IS NOT NULL").all().map((row) => homeKey(String(row.home))));
}

/** Whether another company here has a plan account on `home` – also true when its accounts cannot be read. */
export function usedByAnotherCompany(app: CompanyApp, home: string, leases: DisposableStack): boolean {
  try {
    return otherCompanies(app).some((folder) => homesOf(folder, leases).has(homeKey(home)));
  } catch { return true; } // missing DB, lock conflict or unreadable accounts
}

/** The same, of the companies that are not surely this one's own person's. */
export function usedByAnotherPerson(app: CompanyApp, home: string): boolean {
  using leases = new DisposableStack();
  try {
    return otherCompanies(app).some((folder) => !relation(app, folder)?.person && homesOf(folder, leases).has(homeKey(home)));
  } catch { return true; }
}

/** The homes run by the companies of this one's plan store (itself too) and by the others; `theirs` undefined: not all could be read. */
export function homesByStore(app: CompanyApp): { mine: Set<string>; theirs?: Set<string> } {
  const mine = new Set<string>();
  let theirs: Set<string> | undefined = new Set();
  let others: string[] = [];
  try { others = otherCompanies(app); } catch { theirs = undefined; }
  for (const folder of [app.dataDir, ...others]) {
    const same = folder === app.dataDir || relation(app, folder)?.plans;
    try {
      if (!existsSync(path.join(folder, DB_FILE))) continue; // not started yet: no accounts
      using leases = new DisposableStack();
      for (const home of homesOf(folder, leases)) (same ? mine : theirs)?.add(home);
    } catch { if (!same) theirs = undefined; }
  }
  return { mine, ...(theirs ? { theirs } : {}) };
}
