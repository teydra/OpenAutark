// Which company on this PC runs which plan login, for the name an offer to the person's other PCs carries (plan-offers.ts, own-plans.ts).
// Owns: that look into the companies' lists of accounts. Never: writes there, or says what a login is.

import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { homeKey, homesIn, homesOf } from '../accounts/company-homes.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** `runs`: a home as homeKey or defaultKey spells it. */
export interface PlanCompany { label: string; runs(home: string): boolean }

/** The other companies here with the homes their plans run in. `own`: this one too; `after`: only plans added later than that. */
export function planCompanies(app: CompanyApp, { own = false, after }: { own?: boolean; after?: number } = {}): PlanCompany[] {
  return listCompanies(app).flatMap((entry) => {
    if (entry.current && !own) return [];
    const dir = entry.current ? app.dataDir : companyFolder(app, entry.id);
    if (!dir) return [];
    const at = homeKey(dir);
    let homes = new Set<string>();
    using leases = new DisposableStack();
    try { homes = entry.current ? homesIn(dir, after) : homesOf(dir, leases, after); } catch { /* it names nothing then */ }
    // a home inside the company's folder is from before the one logins folder
    return [{ label: entry.label, runs: (home: string) => homes.has(home) || (after === undefined && home.startsWith(at + path.sep)) }];
  });
}
