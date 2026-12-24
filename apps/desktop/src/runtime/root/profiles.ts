// Owns: the saved local profiles (name, photo) of this PC's persons and the companies made for them.
// A local profile belongs to the OS user, not to an exported/synced company. Whose a company is stands in its
// binding (person.ts). It is not a pairing credential; My ID still proves company membership. The binding of a company
// made under "+" › Connect says so (madeToJoin) and, until it asked, carries the code the person typed there
// (handedCode) – the other side still accepts by hand.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import { companyOwnership } from '../../host/company-ownership.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { nextCompanyId, REMOVED_FILE, type CompanyEntry, type LocalProfile, type ProfileCompanyInput } from '../../shared/model/companies.ts';
import { validRemoteId } from '../../shared/model/remote.ts';
import { otherCompanies } from '../accounts/company-homes.ts';
import { companyFolder, loginsFolder } from './companies.ts';
import { joinUsers, seenIn, type Seen } from './home-owners.ts';
import { checkProfile as check, profileCard as profile, withLocalUser } from './local-users.ts';
import { bind, bindingFile, bound, LEGACY, nameOf, owners, profileFile, readJson, startPerson, type App, type Bound } from './person.ts';
import { writeAtomic } from './text-doc.ts';

/** The plan store of the company in app.dataDir, and the start of its person here (startPerson). */
export function profileLogins(app: App): string | undefined {
  const root = loginsFolder(app);
  if (!root) return undefined;
  const { storeId } = startPerson(app);
  return storeId === LEGACY ? root : path.join(root, '.profiles', storeId);
}

export function localProfile(app: App): LocalProfile | undefined {
  const own = bound(app);
  if (!app.companies || !own) return;
  const file = profileFile(app.companies.dir, own.id);
  if (!existsSync(file)) return profile(own.id, nameOf(app.dataDir) ?? '');
  const saved = readJson(file);
  if (saved.id !== own.id || typeof saved.name !== 'string') throw new WorkforceError('conflict', 'Unreadable local profile.');
  return profile(own.id, saved.name, saved.photo, saved.photoOf); // the username always follows the name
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

function save(dir: string, id: string, name: string, photo?: string | null, photoOf?: string): LocalProfile {
  check(name, photo);
  const result = profile(id, name.trim(), photo, photoOf);
  writeAtomic(profileFile(dir, id), JSON.stringify(result));
  return result;
}

const NO_RECORD = 'The record of this PC\'s profiles cannot be read. Nothing was changed.';

/**
 * The name, and with `photo` the thumbnail the PC's lists show (null removes it); `photoOf` names the company file it was
 * made from (ui/shell/LocalProfile.tsx keeps it in step with the picture). Without `photo` the thumbnail stays.
 */
export function saveProfile(app: App, name: string, photo?: string | null, photoOf?: string): LocalProfile {
  check(name, photo);
  const own = bound(app);
  if (!app.companies || !own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  if (own.failed) throw new WorkforceError('unavailable', NO_RECORD);
  const before = localProfile(app)!;
  return photo === undefined ? save(app.companies.dir, own.id, name, before.photo, before.photoOf) : save(app.companies.dir, own.id, name, photo, photoOf);
}

/**
 * The person's name changed in this company on another PC of theirs (devices/sync/kinds/settings.ts): one account, so the
 * one here takes it too – and its other companies here follow (followProfile). Only where this company ran under that
 * account's own name: a company that shows somebody else never renames the account it is bound to.
 */
export function renamedElsewhere(app: App, before: string | undefined, after: string): void {
  const own = localProfile(app);
  if (!app.companies || !own || !after.trim() || own.name !== before?.trim() || !existsSync(profileFile(app.companies.dir, own.id))) return;
  save(app.companies.dir, own.id, after, own.photo, own.photoOf);
}

/** Exactly the person the picker showed under this id (ui/shell/LocalProfile.tsx: this company first, then the first with it). */
function chosen(app: App, entries: CompanyEntry[], id: string): { person: Bound; shown: LocalProfile } {
  const mine = (entry: CompanyEntry) => entry.profile?.id === id;
  const from = entries.find((entry) => entry.current && mine(entry)) ?? entries.find(mine);
  if (!from?.profile) throw new WorkforceError('not_found', 'Choose a profile on this PC.');
  if (!from.profile.name.trim()) throw new WorkforceError('bad_request', 'Add your name to this profile first.');
  const person = bound({ ...app, dataDir: companyFolder(app, from.id)! })!;
  if (person.failed || person.id !== id) throw new WorkforceError('unavailable', NO_RECORD);
  return { person, shown: from.profile };
}

/** Whether another company here is still `id`'s, or that cannot be told. */
function hasOtherCompany(app: App, id: string, seen: Seen): boolean {
  try {
    return otherCompanies(app).filter((dataDir) => !existsSync(path.join(dataDir, REMOVED_FILE))).some((dataDir) => {
      const other = bound({ ...app, dataDir }, seen);
      return other?.failed || other?.id === id;
    });
  } catch { return true; }
}

/**
 * The person at this PC says this company is theirs too: it goes to their profile here, with its plan store and accounts
 * as they are. Never by a name alone. With the old profile's last company, what that profile ran is this person's as well.
 */
export function joinProfile(app: App, entries: CompanyEntry[], profileId: string): LocalProfile {
  const own = bound(app);
  if (!app.companies || !own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  const { dir } = app.companies;
  const { person, shown } = chosen(app, entries, profileId);
  if (person.id === own.id) throw new WorkforceError('bad_request', 'Choose another profile than this company\'s.');
  if (own.failed) throw new WorkforceError('unavailable', NO_RECORD);
  try {
    owners(app, (db) => {
      // Another window may have published a company or reassigned this one while we waited.
      const seen = seenIn(db);
      const current = bound(app, seen);
      if (!current || current.failed || current.id !== own.id || current.storeId !== own.storeId) throw new WorkforceError('unavailable', NO_RECORD);
      if (!hasOtherCompany(app, current.id, seen)) joinUsers(db, current.id, person.id);
      if (!existsSync(profileFile(dir, person.id))) save(dir, person.id, shown.name, shown.photo, shown.photoOf); // so its name follows (followProfile)
      bind(app.dataDir, { ...current, id: person.id });
    });
  } catch { throw new WorkforceError('unavailable', NO_RECORD); }
  startPerson(app); // the homes it runs are this person's now
  return localProfile(app)!;
}

function destination(app: App, input: ProfileCompanyInput) {
  const dir = app.companies?.dir;
  const company = input.company?.trim();
  if (!dir || (input.start === 'join' ? input.company !== undefined : input.code !== undefined || !company || company.length > 200 || /[\u0000-\u001f]/.test(company))) {
    throw new WorkforceError('bad_request', 'Only a new company needs a name.');
  }
  return { dir, company };
}

/** Reserve a new folder and choose the plan home before the new runtime starts. */
export function createForProfile(app: App, entries: CompanyEntry[], input: ProfileCompanyInput): string {
  const { dir, company } = destination(app, input);
  const picked = input.profileId ? chosen(app, entries, input.profileId) : undefined;
  const account = picked?.shown ?? save(dir, randomUUID(), input.name ?? '', input.photo);
  const person: Bound = picked?.person ?? { id: account.id, storeId: account.id };
  try { owners(app, () => {}); } catch { /* a new home stays unknown */ } // before the binding: one without a record tells of a lost one
  if (picked && !existsSync(profileFile(dir, account.id))) save(dir, account.id, account.name, account.photo, account.photoOf);
  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  mkdirSync(folder);
  // Chosen: no start judges it by its name.
  bind(folder, { id: person.id, storeId: person.storeId, company, start: input.start, code: input.code });
  return id;
}

/** A new company in a selected user's local home. No creation by name, implicit owner or Connect here.
 * Prepare the complete binding outside the list. Only its final rename makes the new company visible. */
export function createForLocalUser(app: App, input: { profileId: string; company: string }): string {
  if (!input || typeof input.profileId !== 'string' || !input.profileId || typeof input.company !== 'string'
    || Object.keys(input).some((key) => key !== 'profileId' && key !== 'company')) {
    throw new WorkforceError('bad_request', 'Choose a profile and name the new company.');
  }
  const { profileId, company: name } = input;
  const { company } = destination(app, { company: name });
  return reserveLocalCompany(app, profileId, { company });
}

/** The same temporary handoff as ordinary Connect. The chosen profile owns the local folder,
 * not membership: the new window must still ask and be accepted. */
export function joinForLocalUser(app: App, input: { profileId: string; start: 'join'; code: string }): string {
  if (!input || typeof input.profileId !== 'string' || !input.profileId || input.start !== 'join'
    || typeof input.code !== 'string' || !validRemoteId(input.code)
    || Object.keys(input).some((key) => key !== 'profileId' && key !== 'start' && key !== 'code')) {
    throw new WorkforceError('bad_request', 'Choose a profile and enter a code.');
  }
  return reserveLocalCompany(app, input.profileId, { start: 'join', code: input.code });
}

function reserveLocalCompany(app: App, profileId: string, start: Pick<Bound, 'company' | 'start' | 'code'>): string {
  let handoffFailed = false;
  const created = withLocalUser(app, profileId, (person) => {
    const { dir } = app.companies!;
    const id = nextCompanyId(readdirSync(dir));
    const folder = path.join(dir, id);
    using lease = companyOwnership(folder, 'exclusive');
    const stage = mkdtempSync(path.join(dir, '.new-'));
    try {
      bind(stage, { ...person, company: start.company, start: start.start });
      mkdirSync(folder, { mode: 0o700 });
      try {
        renameSync(bindingFile(stage), bindingFile(folder));
      } catch (error) {
        try { rmdirSync(folder); } catch { /* only an empty reservation is ours to release */ }
        throw error;
      }
      // Never leave a handoff in an abandoned stage. Once published, even a failed handoff must
      // preserve the binding and its store: reload the home and open that Connect window manually.
      if (start.code) {
        try { bind(folder, { ...person, start: start.start, code: start.code }); }
        catch { handoffFailed = true; }
      }
      return id;
    } finally {
      try { rmSync(stage, { force: true, recursive: true }); } catch { /* not a listed company */ }
    }
  });
  if (handoffFailed) throw new WorkforceError('unavailable', 'Open the new company to continue.');
  return created;
}

/** Was this company made under "+" › Connect? A restart comes without `--start=join`. */
export function madeToJoin(app: App): boolean {
  const file = bindingFile(app.dataDir);
  return existsSync(file) && readJson(file).start === 'join';
}

/** The other side's code this company was made for, until its request went out (remote.state `enter`). */
export function handedCode(app: App): string | undefined {
  const file = bindingFile(app.dataDir);
  const code: unknown = existsSync(file) ? readJson(file).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function dropHandedCode(app: App): void {
  if (handedCode(app) === undefined) return;
  writeAtomic(bindingFile(app.dataDir), JSON.stringify({ ...readJson(bindingFile(app.dataDir)), code: undefined }));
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
      const saved = person && profileFile(dir, person.id); // another one once the company joined another profile
      if (saved !== file) {
        if (file) unwatchFile(file, refresh);
        file = saved;
        if (file) watchFile(file, options, refresh);
      }
      if (person?.failed) failed();
      else if (person?.written && existsSync(file!)) apply(localProfile(app)!.name, person.company);
    } catch { failed(); }
  };
  refresh();
  watchFile(own, options, refresh);
  return () => { for (const watched of [own, file]) if (watched) unwatchFile(watched, refresh); };
}
