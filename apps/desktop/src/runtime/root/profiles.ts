// Owns: local profile identity and company bindings.
// A local profile belongs to the OS user, not to an exported/synced company. The binding
// is local too. It is not a pairing credential; My ID still proves company membership.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { LOCAL_PROFILE_FILE, nextCompanyId, type CompanyEntry, type LocalProfile, type ProfileCompanyInput } from '../../shared/model/companies.ts';
import { companyFolder, listCompanies, loginsFolder, profileOf } from './companies.ts';
import { ROOT_SETTINGS } from './layout.ts';
import { writeAtomic } from './text-doc.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
const binding = (data: string) => path.join(data, LOCAL_PROFILE_FILE);
const profileFile = (dir: string, id: string) => path.join(dir, '.profiles', id + '.json');
const valid = (id: string) => /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id);
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

const nameOf = (data: string) => {
  const name = profileOf(data)?.name;
  return typeof name === 'string' ? name.trim() : '';
};

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
const companyDirs = (app: App) => listCompanies(app).map((entry) => companyFolder(app, entry.id)!);

/** Whose the old plan store ('legacy') is: the name saved for that profile, else the first company's that has one. */
function legacyOwner(app: App): string {
  try {
    return nameKey(read(profileFile(app.companies!.dir, 'legacy')).name);
  } catch { return nameKey(companyDirs(app).map(nameOf).find(Boolean) ?? ''); } // none saved, or unreadable: nobody follows it
}

/** A company from before local profiles: the old plan store's person keeps it ('legacy'), and so does a company
 * without a name; another person gets a profile of their own – derived from their name, so all their companies land on
 * the same one. Its old sign-ins stay where its accounts point. */
function migratedId(app: App): string {
  const name = nameKey(nameOf(app.dataDir));
  if (!app.companies || !name || name === legacyOwner(app)) return 'legacy';
  const h = createHash('sha256').update('autark-profile:' + name).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

/** 0.3.61–0.3.66 bound every old company to 'legacy', whoever its person was. Not one made for a profile (`company`). */
function boundToAll(dir: string): boolean {
  try {
    const { id, company } = read(binding(dir));
    return id === 'legacy' && company === undefined;
  } catch { return false; } // an unreadable sibling must not stop this company
}

/** Every old company is bound in one go, from one look at the names: a rename before another company's first start
 * cannot split that one off. For the same reason those already bound are told apart by name only once per PC: from then
 * on a company on 'legacy' with another name is one that has yet to follow a rename. */
function bindOld(app: App): void {
  if (!app.companies) return;
  const done = path.join(app.companies.dir, '.profiles', 'told-apart.json');
  const again = !existsSync(done);
  if (!again && existsSync(binding(app.dataDir))) return;
  const ids = companyDirs(app).flatMap((dir) => {
    const bound = existsSync(binding(dir));
    if (bound && !(again && boundToAll(dir))) return [];
    const own = { ...app, dataDir: dir };
    const id = bound ? migratedId(own) : localId(own);
    return id && !(bound && id === 'legacy') ? [[dir, id] as const] : [];
  });
  for (const [dir, id] of ids) writeAtomic(binding(dir), JSON.stringify({ id }));
  if (again) writeAtomic(done, '{}');
}

function localId(app: App): string | undefined {
  const file = binding(app.dataDir);
  if (!existsSync(file)) return existsSync(path.join(app.dataDir, ROOT_SETTINGS)) ? migratedId(app) : undefined;
  const id = read(file).id;
  if (typeof id !== 'string' || !valid(id)) throw new WorkforceError('conflict', 'Unreadable local profile.');
  return id;
}

/** All old companies already had one OS-user plan store. Keep that store in place.
 * Bind an empty folder before its first settings write, so it never inherits the old logins. */
export function profileLogins(app: App): string | undefined {
  const root = loginsFolder(app);
  if (!root) return undefined;
  bindOld(app);
  const id = localId(app) ?? randomUUID();
  if (!existsSync(binding(app.dataDir))) writeAtomic(binding(app.dataDir), JSON.stringify({ id }));
  return id === 'legacy' ? root : path.join(root, '.profiles', id);
}

function profile(id: string, name: string, photo?: string | null): LocalProfile {
  const stem = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'me';
  return { id, name, username: id === 'legacy' ? stem : stem + '.' + id.slice(0, 6), ...(photo ? { photo } : {}) };
}

export function localProfile(app: App): LocalProfile | undefined {
  const id = localId(app);
  if (!app.companies || !id) return;
  const file = profileFile(app.companies.dir, id);
  if (!existsSync(file)) return profile(id, nameOf(app.dataDir));
  const saved = read(file);
  if (saved.id !== id || typeof saved.name !== 'string') throw new WorkforceError('conflict', 'Unreadable local profile.');
  return profile(id, saved.name, saved.photo); // the username always follows the name
}

export function profileEntries(app: App, entries: CompanyEntry[]): CompanyEntry[] {
  return entries.map((entry) => {
    const dataDir = companyFolder(app, entry.id);
    if (!dataDir) return entry;
    try {
      const account = localProfile({ ...app, dataDir });
      return account ? { ...entry, profile: account } : entry;
    } catch { return entry; } // an unreadable sibling must not hide this company
  });
}

function save(dir: string, id: string, name: string, photo?: string | null): LocalProfile {
  if (!name.trim() || name.length > 120 || /[\u0000-\u001f]/.test(name)) throw new WorkforceError('bad_request', 'Enter your name.');
  if (photo && (photo.length > 48000 || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo))) throw new WorkforceError('bad_request', 'Choose a smaller photo.');
  const result = profile(id, name.trim(), photo);
  writeAtomic(profileFile(dir, id), JSON.stringify(result));
  return result;
}

export function saveProfile(app: App, name: string, photo?: string | null): LocalProfile {
  const own = localProfile(app);
  if (!app.companies || !own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  return save(app.companies.dir, own.id, name, photo === undefined ? own.photo : photo);
}

/**
 * The person's name changed in this company on another PC of theirs (devices/sync/kinds/settings.ts): one account, so the
 * one here takes it too – and its other companies here follow (followProfile). Only where this company ran under that
 * account's own name: a company that shows somebody else never renames the account it is bound to.
 */
export function renamedElsewhere(app: App, before: string | undefined, after: string): void {
  const own = localProfile(app);
  if (!app.companies || !own || !after.trim() || own.name !== before?.trim() || !existsSync(profileFile(app.companies.dir, own.id))) return;
  save(app.companies.dir, own.id, after, own.photo);
}

/** Reserve a new folder and choose the plan home before the new runtime starts. */
export function createForProfile(app: App, entries: CompanyEntry[], input: ProfileCompanyInput): string {
  const dir = app.companies?.dir;
  const company = input.company?.trim();
  if (!dir || (input.start === 'join' ? input.company !== undefined : !company || company.length > 200 || /[\u0000-\u001f]/.test(company))) {
    throw new WorkforceError('bad_request', 'Only a new company needs a name.');
  }
  // The profile as this company shows it, not as the first company with that id does.
  const mine = (entry: CompanyEntry) => entry.profile?.id === input.profileId;
  const selected = input.profileId ? (entries.find((entry) => entry.current && mine(entry)) ?? entries.find(mine))?.profile : undefined;
  if (input.profileId && !selected) throw new WorkforceError('not_found', 'Choose a profile on this PC.');
  const account = selected ?? save(dir, randomUUID(), input.name ?? '', input.photo);
  if (!account.name.trim()) throw new WorkforceError('bad_request', 'Add your name to this profile first.');
  if (selected && !existsSync(profileFile(dir, selected.id))) save(dir, selected.id, selected.name, selected.photo);
  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  mkdirSync(folder);
  writeAtomic(binding(folder), JSON.stringify({ id: account.id, company }));
  return id;
}

/** Keep the existing name field as a compatibility view for company members and prompts.
 * Only explicit profile saves fan out; editing company settings cannot rename a profile. */
export function followProfile(app: App, apply: (name: string, company?: string) => void, failed: () => void): () => void {
  if (!app.companies) return () => {};
  const id = localId(app);
  if (!id) return () => {};
  const file = profileFile(app.companies.dir, id);
  const refresh = () => {
    try {
      if (!existsSync(file) || !existsSync(binding(app.dataDir))) return;
      const account = localProfile(app);
      if (account?.id === id) apply(account.name, read(binding(app.dataDir)).company);
    } catch { failed(); }
  };
  refresh();
  watchFile(file, { persistent: false, interval: 1500 }, refresh);
  return () => unwatchFile(file, refresh);
}
