// Owns: the saved local profiles (name, photo) of this PC's persons and the companies made for them.
// A local profile belongs to the OS user, not to an exported/synced company. Whose a company is stands in its
// binding (person.ts). It is not a pairing credential; My ID still proves company membership.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { nextCompanyId, type CompanyEntry, type LocalProfile, type ProfileCompanyInput } from '../../shared/model/companies.ts';
import { companyFolder, loginsFolder } from './companies.ts';
import { bind, bindingFile, bound, LEGACY, nameOf, owners, profileFile, readJson, resolvePerson, startPerson, type App } from './person.ts';
import { writeAtomic } from './text-doc.ts';

/** The plan store of the company in app.dataDir, and the start of its person here (startPerson). */
export function profileLogins(app: App): string | undefined {
  const root = loginsFolder(app);
  if (!root) return undefined;
  const { storeId } = startPerson(app);
  return storeId === LEGACY ? root : path.join(root, '.profiles', storeId);
}

function profile(id: string, name: string, photo?: string | null): LocalProfile {
  const stem = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'me';
  return { id, name, username: id === LEGACY ? stem : stem + '.' + id.slice(0, 6), ...(photo ? { photo } : {}) };
}

export function localProfile(app: App): LocalProfile | undefined {
  const own = bound(app);
  if (!app.companies || !own) return;
  const file = profileFile(app.companies.dir, own.id);
  if (!existsSync(file)) return profile(own.id, nameOf(app.dataDir) ?? '');
  const saved = readJson(file);
  if (saved.id !== own.id || typeof saved.name !== 'string') throw new WorkforceError('conflict', 'Unreadable local profile.');
  return profile(own.id, saved.name, saved.photo); // the username always follows the name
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

function check(name: string, photo?: string | null): void {
  if (!name.trim() || name.length > 120 || /[\u0000-\u001f]/.test(name)) throw new WorkforceError('bad_request', 'Enter your name.');
  if (photo && (photo.length > 48000 || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo))) throw new WorkforceError('bad_request', 'Choose a smaller photo.');
}

function save(dir: string, id: string, name: string, photo?: string | null): LocalProfile {
  check(name, photo);
  const result = profile(id, name.trim(), photo);
  writeAtomic(profileFile(dir, id), JSON.stringify(result));
  return result;
}

export function saveProfile(app: App, name: string, photo?: string | null): LocalProfile {
  check(name, photo);
  let own = bound(app);
  if (!app.companies || !own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  if (own.state === 'open') { // its person names themselves here
    try { own = resolvePerson(app, name); } catch (cause) { throw new WorkforceError('unavailable', 'The record of this PC\'s profiles cannot be read. Nothing was changed.', { cause }); }
  }
  return save(app.companies.dir, own.id, name, photo === undefined ? localProfile(app)!.photo : photo);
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
  // Exactly the person the picker showed under this id (ui/shell/LocalProfile.tsx: this company first, then the first with it).
  const mine = (entry: CompanyEntry) => entry.profile?.id === input.profileId;
  const from = input.profileId ? entries.find((entry) => entry.current && mine(entry)) ?? entries.find(mine) : undefined;
  const selected = from?.profile;
  if (input.profileId && !selected) throw new WorkforceError('not_found', 'Choose a profile on this PC.');
  const account = selected ?? save(dir, randomUUID(), input.name ?? '', input.photo);
  if (!account.name.trim()) throw new WorkforceError('bad_request', 'Add your name to this profile first.');
  const person = from ? bound({ ...app, dataDir: companyFolder(app, from.id)! })! : { id: account.id, storeId: account.id };
  if (person.id !== account.id || ('state' in person && person.state === 'open')) throw new WorkforceError('unavailable', 'Save your name in that company first.');
  try { owners(app, () => {}); } catch { /* a binding that names its store needs no judgement; a new home stays unknown */ }
  if (selected && !existsSync(profileFile(dir, account.id))) save(dir, account.id, selected.name, selected.photo);
  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  mkdirSync(folder);
  bind(folder, { id: person.id, storeId: person.storeId, company }); // chosen: no start judges it by its name
  return id;
}

/** Keep the existing name field as a compatibility view for company members and prompts.
 * Only explicit profile saves fan out; editing company settings cannot rename a profile. */
export function followProfile(app: App, apply: (name: string, company?: string) => void, failed: () => void): () => void {
  if (!app.companies) return () => {};
  const { dir } = app.companies;
  const own = bindingFile(app.dataDir);
  const options = { persistent: false, interval: 1500 };
  let file: string | undefined;
  const refresh = () => {
    try {
      const person = bound(app);
      const saved = person && profileFile(dir, person.id); // another one once an open company's person is known
      if (saved !== file) {
        if (file) unwatchFile(file, refresh);
        file = saved;
        if (file) watchFile(file, options, refresh);
      }
      if (person?.failed) failed();
      else if (person?.state === 'written' && existsSync(file!)) apply(localProfile(app)!.name, person.company);
    } catch { failed(); }
  };
  refresh();
  watchFile(own, options, refresh);
  return () => { for (const watched of [own, file]) if (watched) unwatchFile(watched, refresh); };
}
