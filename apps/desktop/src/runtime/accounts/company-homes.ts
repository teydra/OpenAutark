// Which CLI homes the companies on this PC run now, read from each company's own account rows. Rows say who uses a home
// today, not who ever did: that is this PC's record (root/home-owners.ts, home-access.ts).
// Owns: reading companies' account homes, others under their lease. Never: writes into a company, or takes an
// unreadable one for an empty one.

import { existsSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership, REPLACING } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { isCompanyId, REMOVED_FILE } from '../../shared/model/companies.ts';
import type { ProviderId } from '../../shared/model/providers.ts';
import { DB_FILE } from '../portability/backup.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** One folder spelled one way, through links, also when it is not there yet (Windows paths ignore case). */
export function homeKey(dir: string): string {
  let at = path.resolve(dir);
  const rest: string[] = [];
  for (;;) {
    try { at = realpathSync.native(at); break; } catch { /* not there: its parent */ }
    const up = path.dirname(at);
    if (up === at) break;
    rest.unshift(path.basename(at));
    at = up;
  }
  const key = path.join(at, ...rest);
  return process.platform === 'win32' ? key.toLowerCase() : key;
}

/** What a CLI's default home is called in the record: one per CLI on this PC, wherever its settings put it. */
export const defaultKey = (provider: ProviderId): string => provider + ':default';

/** Every other company's folder here; throws when they cannot be listed or one is just being replaced. */
export function otherCompanies(app: CompanyApp): string[] {
  const info = app.companies;
  if (!info) return [];
  // The UI list omits absent folders and swallows enumeration errors. A
  // secondary company can be between renames with only its marker visible.
  // Where the file system ignores case, 'Company-4' starts as company-4 (main/companies.ts startingCompany): it counts too.
  const folders = [info.first];
  for (const entry of readdirSync(info.dir, { withFileTypes: true })) {
    if (entry.name.endsWith(REPLACING)) throw new Error('A company is being replaced');
    if (isCompanyId(entry.name.toLowerCase()) && (entry.isDirectory() || entry.isSymbolicLink())) folders.push(path.join(info.dir, entry.name));
  }
  const own = homeKey(app.dataDir); // however it is spelled
  return folders.filter((folder) => homeKey(folder) !== own);
}

/** The homes (homeKey; defaultKey: a sign-in found on this PC, also one copied from there) a company's CLI accounts run in.
 * Throws when they cannot be read. `after`: only of accounts added later than that. */
export function homesIn(folder: string, after?: number): Set<string> {
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
  const since = after === undefined ? { sql: '', values: [] } : { sql: ' AND created_at > ?', values: [after] };
  return new Set(db.prepare(`SELECT provider, home, detected FROM accounts WHERE auth = 'cli'${since.sql}`).all(...since.values).flatMap((row) => [
    ...(row.home === null ? [] : [homeKey(String(row.home))]),
    ...(row.home === null || (row.provider === 'codex' && row.detected) ? [defaultKey(row.provider as ProviderId)] : []),
  ]));
}

/** The same of another company, under its lease; none for a removed one. */
export function homesOf(folder: string, leases: DisposableStack, after?: number): Set<string> {
  leases.use(companyOwnership(folder, 'shared'));
  return existsSync(path.join(folder, REMOVED_FILE)) ? new Set() : homesIn(folder, after);
}

/** Whether another company here has a plan account on `home`; undefined: it cannot be told now (missing DB, lock conflict or
 * unreadable accounts). `skip`: companies not to ask; `after`: only accounts added later than that count. */
export function otherUse(app: CompanyApp, home: string, leases: DisposableStack, skip: (folder: string) => boolean = () => false, after?: number): boolean | undefined {
  try {
    return otherCompanies(app).some((folder) => !skip(folder) && homesOf(folder, leases, after).has(homeKey(home)));
  } catch { return undefined; }
}

/** The same for whoever leaves a home alone in doubt: true also when it cannot be told. */
export const usedByAnotherCompany = (...of: Parameters<typeof otherUse>): boolean => otherUse(...of) !== false;
