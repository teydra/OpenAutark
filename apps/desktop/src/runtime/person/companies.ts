// Which companies on this PC may be one person's (My ID, 26.12.2026). One person's older companies can stand under several
// local profiles, and two people can have shared a PC before it knew users. Only a registered user (root/local-users.ts) is
// told apart for certain: their companies are theirs alone. All the others stay together here, and that is no proof that they
// belong to one person: where their profiles differ, My ID asks (start.ts).
// Owns: that list, and whether something on this PC cannot be read right now. Never: joins two profiles, or answers for the person.

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { holdsCompanyAt } from '../../host/company-folder.ts';
import { isCompanyId, REMOVED_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
import { allFolders, companyFolder } from '../root/companies.ts';
import { registeredProfile } from '../root/local-users.ts';
import { verifiedBindings, type App } from '../root/person.ts';
import { statFile } from '../root/text-doc.ts';

const registryOf = (app: App) => path.join(app.companies!.dir, '.profiles', 'local');
/** False: there is none. Throws when something else stands in its place, or nobody can look. */
function directory(folder: string): boolean {
  const stat = statFile(folder);
  if (stat && !stat.isDirectory()) throw new Error('The users of this PC cannot be read.');
  return !!stat;
}
const kept = (registry: string) => directory(path.dirname(registry)) && directory(registry);
interface LocalCompany { entry: CompanyEntry; folder: string; whose: string }
interface Checked { companies: LocalCompany[]; incomplete?: 'current' | 'other' }

/** Read the bindings and decide whose they are together. A failed look must not look like a short but complete list.
 *  `expected` is the profile this service opened, possibly before the company moved in another window. */
export function checkCompanies(app: App, expected?: string): Checked {
  if (!app.companies) return { companies: [], incomplete: 'current' };
  const registry = registryOf(app);
  const binding = verifiedBindings(app);
  const result: Checked = { companies: [] };
  const all: LocalCompany[] = [];
  const entries = allFolders(app); // with the users who have no company yet: their profiles count as well
  for (const entry of entries) {
    const folder = companyFolder(app, entry.id)!;
    try {
      if (entry.id === null && !entry.current && (!directory(folder) || !readdirSync(folder).length)) continue;
      const whose = binding(folder)?.id;
      if (whose) { all.push({ entry, folder, whose }); continue; }
    } catch { /* try again when the menu opens */ }
    result.incomplete = 'other';
  }
  const own = all.find(({ entry }) => entry.current);
  if (!own || (expected && own.whose !== expected)) return { companies: [], incomplete: 'current' };
  try {
    // allFolders also serves the picker, where an unreadable directory looks like no other companies yet.
    const seen = new Set(entries.map(({ id }) => id));
    for (const item of readdirSync(app.companies.dir, { withFileTypes: true })) {
      if (!item.isDirectory() || !isCompanyId(item.name) || seen.has(item.name)) continue;
      const dir = path.join(app.companies.dir, item.name);
      if (!statFile(path.join(dir, REMOVED_FILE)) && holdsCompanyAt(dir)) result.incomplete = 'other';
    }
    const users = kept(registry);
    if (users) readdirSync(registry);
    const user = (id: string) => users ? registeredProfile(registry, id) : null;
    let here: string | null;
    try { here = user(own.whose); }
    catch { return { companies: [], incomplete: 'current' }; }
    result.companies = all.filter(({ whose }) => whose === own.whose || user(whose) === here);
  } catch { return { companies: [own], incomplete: 'other' }; }
  return result;
}

/** Only profiles we could actually place are choices for joining. */
export function companiesOfPerson(app: App): CompanyEntry[] {
  const { companies, incomplete } = checkCompanies(app);
  return incomplete ? [] : companies.map(({ entry }) => entry);
}
