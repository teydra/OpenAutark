// A company once per PC: joined twice, in two company folders, it would be two devices of the company, one of them never
// synced, and stand in the menu twice. A join (join.ts, grant.ts) – and already the look before "+" ›
// Connect makes a new folder (service.ts find, find.ts refuseHeld) – is refused when another company folder
// here already holds that company's key: its stored key row (kv 'company'/'key', company/keys.ts – the public half only)
// names it. Each other folder is read read-only under its shared lease (company-keys.ts heldKey, the same read the
// account's PCs use to follow), as accounts/company-homes.ts reads accounts; this
// very folder (a join again after a reset), a removed one (REMOVED_FILE, root/companies.ts listCompanies) and one whose
// device was removed from the company (devices/removed-here.ts) do not count,
// nor one that cannot be read right now – a busy file never blocks a join.
// Where the folder belongs to another user of this PC (root/local-users.ts companiesOfUser), the text names neither the
// company nor the user: this person has no entry in the menu to open. An own one is named as among this user's own.
// Owns: that look, its text and which folder it is (heldBy). Never: changes another company's data (only SQLite's
// -wal/-shm files and the shared lease's lock file may appear there, as for accounts/company-homes.ts), or reads its
// private half.

import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { companyNames, type CompanyEntry } from '../../shared/model/companies.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { companiesOfUser } from '../root/local-users.ts';
import { heldKey } from './company-keys.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** What the person sees: the company named as the menu names it. */
export const alreadyHereText = (name: string): string => `This company is already on this PC (${name}). Open it there; to join it again, remove that copy first.`;

/** The same where another user of this PC has it: what helps, and nothing of theirs. */
export const WITH_ANOTHER_USER = 'This company is already on this PC, with another user. One PC holds each company once for now. You can use it on another device.';

/** The public company key stored in the company folder `dir` (company-keys.ts heldKey); undefined when it holds none or cannot be read now. */
export function storedCompanyKey(dir: string): string | undefined {
  return heldKey(dir) ?? undefined;
}

/** Why this company folder may not join the company with key `company`: another folder here holds it already; else undefined. */
export function alreadyHere(app: CompanyApp, company: string, read: (dir: string) => string | undefined = storedCompanyKey): string | undefined {
  const entries = listCompanies(app).filter((entry) => !entry.home);
  const at = holder(app, entries, company, read);
  if (at < 0) return undefined;
  const own = companiesOfUser(app).filter((entry) => !entry.home);
  const which = own.findIndex((entry) => entry.id === entries[at].id);
  return which < 0 ? WITH_ANOTHER_USER : alreadyHereText(companyNames(own)[which]);
}

/** The id of the other folder here that holds this company (null: the first one); without a key the id of this very folder. */
export function heldBy(app: CompanyApp, company?: string): string | null | undefined {
  const entries = listCompanies(app).filter((entry) => !entry.home);
  return entries[company === undefined ? entries.findIndex((entry) => entry.current) : holder(app, entries, company, storedCompanyKey)]?.id;
}

function holder(app: CompanyApp, entries: CompanyEntry[], company: string, read: (dir: string) => string | undefined): number {
  return entries.findIndex((entry) => {
    const dir = entry.current ? undefined : companyFolder(app, entry.id);
    return dir !== undefined && read(dir) === company;
  });
}
