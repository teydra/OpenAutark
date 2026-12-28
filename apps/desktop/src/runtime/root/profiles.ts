// Owns: the saved local profiles (name, photo) of this PC's persons and the companies made for them.
// A local profile belongs to the OS user, not to an exported/synced company. Whose a company is stands in its
// binding (person.ts). It is not a pairing credential; My ID still proves company membership. The binding of a company
// made under "+" › Connect says so (madeToJoin) and, until it asked, carries the code the person typed there
// (handedCode) – the other side still accepts by hand.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import { companyOwnership, sqliteCode } from '../../host/company-ownership.ts';
import { readHome, writeHome } from '../../host/user-home.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { nextCompanyId, REMOVED_FILE, type CompanyEntry, type LocalProfile, type ProfileCompanyInput } from '../../shared/model/companies.ts';
import { otherCompanies } from '../accounts/company-homes.ts';
import { companyFolder, loginsFolder } from './companies.ts';
import { hasOwners, joinUsers, seenIn, type Seen } from './home-owners.ts';
import { checkProfile as check, createLocalUser, linkReservation, oneLocalUser, openLocalUser, profileCard as profile, registerLink, severalUsers, usersApart, withLocalUser } from './local-users.ts';
import { bind, bindingFile, bound, LEGACY, nameOf, owners, profileFile, readJson, startPerson, used, type App, type Bound } from './person.ts';
import { renameRetrying, writeAtomic } from './text-doc.ts';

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
  if (!existsSync(file)) return profile(own.id, linkReservation(app.companies.dir, own.id) ? '' : nameOf(app.dataDir) ?? '');
  const saved = readJson(file);
  if (saved.id !== own.id || typeof saved.name !== 'string') throw new WorkforceError('conflict', 'Unreadable local profile.');
  return profile(own.id, saved.name, saved.photo, saved.photoOf); // the username always follows the name
}

export function profileEntries(app: App, entries: CompanyEntry[]): CompanyEntry[] {
  const apart = severalUsers(app);
  return entries.map((entry) => {
    const dataDir = companyFolder(app, entry.id);
    if (!dataDir) return entry;
    try {
      const account = localProfile({ ...app, dataDir });
      return account ? { ...entry, profile: account, ...(apart && !oneLocalUser(app, LEGACY, account.id) ? { userAdded: true as const } : {}) } : entry;
    } catch { return entry; } // an unreadable sibling must not hide this company
  });
}

function saved({ companies }: App, id: string): { namedAt?: unknown; noPhoto?: unknown } {
  const file = companies && profileFile(companies.dir, id);
  return file && existsSync(file) ? readJson(file) : {};
}

/** The person took their picture away here: another device's does not fill that place. */
export const photoRemoved = (app: App, id: string): boolean => saved(app, id).noPhoto === true;

/** When the person last gave this name; undefined: it is from before this was kept, or from their first company. */
export function namedAt(app: App, id: string): number | undefined {
  const at = saved(app, id).namedAt;
  return Number.isSafeInteger(at) && (at as number) > 0 ? at as number : undefined;
}

/** `before`: the name shown until now. Only another one gets a new date: every window saves a thumbnail by itself, and that
 * must not make an old name the latest on the person's other devices (person/companies/profile.ts). */
function save(app: App, id: string, before: string, name: string, photo?: string | null, photoOf?: string): LocalProfile {
  check(name, photo);
  const result = profile(id, name.trim(), photo, photoOf);
  const last = namedAt(app, id);
  const at = result.name === before.trim() ? last : Math.max(Date.now(), (last ?? 0) + 1);
  write(app, result, at, photo === null || photoRemoved(app, id));
  return result;
}

function write(app: App, card: LocalProfile, at: number | undefined, removed: boolean): void {
  const more = { ...(at ? { namedAt: at } : {}), ...(removed && !card.photo ? { noPhoto: true } : {}) };
  writeAtomic(profileFile(app.companies!.dir, card.id), JSON.stringify({ ...card, ...more }));
}

/** The person's name from another device of theirs, with the date it has there; without `photo` the thumbnail here stays.
 * Which one is later: person/companies/profile.ts. The companies here follow (followProfile). */
export function takeProfile(app: App, name: string, at: number | undefined, photo?: string): void {
  check(name, photo);
  const own = localProfile(app);
  if (!own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  write(app, profile(own.id, name, photo ?? own.photo, photo ? undefined : own.photoOf), at, photoRemoved(app, own.id));
}

const NO_RECORD = 'The record of this PC\'s profiles cannot be read. Nothing was changed.';
const NO_CHOICE = 'Choose a profile on this PC.';
/** SQLite's number for a record that another window holds. */
const BUSY = 5;

type Owner = Pick<Bound, 'id' | 'storeId'>;
type Start = Pick<Bound, 'company' | 'start' | 'code'> & { reserve?(stage: string): void };
/** `from`: the company the picker showed that person under. */
interface Picked { from: App; person: Bound; shown: LocalProfile }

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
  return photo === undefined ? save(app, own.id, before.name, name, before.photo, before.photoOf) : save(app, own.id, before.name, name, photo, photoOf);
}

/**
 * The person's name changed in this company on another PC of theirs (devices/sync/kinds/settings.ts): one account, so the
 * one here takes it too – and its other companies here follow (followProfile). Only where this company ran under that
 * account's own name: a company that shows somebody else never renames the account it is bound to.
 */
export function renamedElsewhere(app: App, before: string | undefined, after: string): void {
  const own = localProfile(app);
  if (!app.companies || !own || !after.trim() || own.name !== before?.trim() || !existsSync(profileFile(app.companies.dir, own.id))) return;
  save(app, own.id, own.name, after, own.photo, own.photoOf);
}

/** Exactly the person the picker showed under this id (ui/shell/LocalProfile.tsx: this company first, then the first with it). */
function chosen(app: App, entries: CompanyEntry[], id: string): Picked {
  const mine = (entry: CompanyEntry) => entry.profile?.id === id;
  const entry = entries.find((one) => one.current && mine(one)) ?? entries.find(mine);
  if (!entry?.profile) throw new WorkforceError('not_found', NO_CHOICE);
  if (!entry.profile.name.trim()) throw new WorkforceError('bad_request', 'Add your name to this profile first.');
  const from = { ...app, dataDir: companyFolder(app, entry.id)! };
  const person = bound(from)!;
  if (person.failed || person.id !== id) throw new WorkforceError('unavailable', NO_RECORD);
  return { from, person, shown: entry.profile };
}

/** That company looked at again: given to somebody else or removed meanwhile, the choice no longer holds. */
function stillChosen({ from, shown }: Picked, seen: Seen): Owner {
  const now = existsSync(path.join(from.dataDir, REMOVED_FILE)) ? undefined : bound(from, seen);
  if (!now || now.failed || now.id !== shown.id) throw new WorkforceError('not_found', NO_CHOICE);
  return { id: now.id, storeId: now.storeId };
}

/** The person's card, so that its name follows (followProfile). */
function keepCard(app: App, { id, name, photo, photoOf }: LocalProfile): void {
  if (name.trim() && !existsSync(profileFile(app.companies!.dir, id))) save(app, id, name, name, photo, photoOf);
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
 * Only between profiles of one user: somebody added on this PC is another person, whose company, plans and notes stay apart.
 */
export function joinProfile(app: App, entries: CompanyEntry[], profileId: string): LocalProfile {
  const own = bound(app);
  if (!app.companies || !own) throw new WorkforceError('unavailable', 'No profile on this PC.');
  const { dir } = app.companies;
  const { person, shown } = chosen(app, entries, profileId);
  if (person.id === own.id) throw new WorkforceError('bad_request', 'Choose another profile than this company\'s.');
  if (severalUsers(app) && !oneLocalUser(app, own.id, person.id)) throw new WorkforceError('not_found', NO_CHOICE);
  if (own.failed) throw new WorkforceError('unavailable', NO_RECORD);
  try {
    owners(app, (db) => {
      // Another window may have published a company or reassigned this one while we waited.
      const seen = seenIn(db);
      const current = bound(app, seen);
      if (!current || current.failed || current.id !== own.id || current.storeId !== own.storeId) throw new WorkforceError('unavailable', NO_RECORD);
      if (!hasOtherCompany(app, current.id, seen)) joinUsers(db, current.id, person.id);
      keepCard(app, shown);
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

/** A follow never publishes the binding without its reservation, even when the owner record is unavailable. */
export function reserveFollow(app: App, own: CompanyEntry, reserve: (stage: string) => void): string {
  const shown = own.profile!;
  // A home can have a binding before its person has a name or a card.
  if (!shown.name.trim()) {
    const person = bound(app);
    if (!own.current || !person || person.failed || person.id !== shown.id || !existsSync(bindingFile(app.dataDir)) || readHome(app.dataDir)?.user !== person.id) throw new WorkforceError('unavailable', NO_RECORD);
    return createForPicked(app, { from: app, person, shown }, { start: 'join', reserve });
  }
  return createForPicked(app, chosen(app, [own], shown.id), { start: 'join', reserve });
}

/** Reserve a new folder and choose the plan home before the new runtime starts. A name alone is a new user, registered as
 * such where this PC tells its users apart; with `own` it is the name of the user who is here – if nobody knows it yet, the
 * new company has no card, like one that main opens, and asks for it when it is set up. */
export function createForProfile(app: App, entries: CompanyEntry[], input: ProfileCompanyInput, anyUser = false): string {
  const { dir, company } = destination(app, input);
  const start = { company, start: input.start, code: input.code };
  const own = input.own ? ownUser(app) : undefined;
  if (own) return ready(publish(dir, own, start));
  // a user without a company yet: no entry to take them from, their registration is. Only for who sees every user (anyUser): for an agent, one missing from its entries may be another user
  if (anyUser && input.profileId && !input.own && usersApart.on && !entries.some(({ profile }) => profile?.id === input.profileId)) return reserveLocalCompany(app, input.profileId, start);
  if (input.profileId && !(input.own && severalUsers(app) && !oneLocalUser(app, LEGACY, input.profileId))) {
    return createForPicked(app, chosen(app, entries, input.profileId), start);
  }
  if (usersApart.on && !input.own) return createForNew(app, input, start);
  const id = randomUUID();
  const name = input.name ?? (input.own ? nameOf(app.dataDir) : undefined);
  if (name || input.name !== undefined || !usersApart.on) save(app, id, input.name === undefined ? name ?? '' : '', name ?? '', input.photo);
  try { owners(app, () => {}); } catch { /* a new home stays unknown */ } // before the binding: one without a record tells of a lost one
  return place(dir, { id, storeId: id }, start);
}

/** Registered first, as under the picker's "Add": a record that cannot be read leaves nobody behind. */
function createForNew(app: App, { name, photo }: ProfileCompanyInput, start: Start): string {
  check(name ?? '', photo);
  try { owners(app, () => {}); } catch { throw new WorkforceError('unavailable', NO_RECORD); }
  return reserveLocalCompany(app, createLocalUser(app, name ?? '', photo).id, start);
}

/** Whose a company made in this one is where this PC has several users: this company's user, with its plan store. Undefined: this
 * one is from before there were users to choose (or there are none), and so is a new folder that names nobody (local-users.ts). */
export function ownUser(app: App): Owner | undefined {
  if (!severalUsers(app)) return undefined;
  let own: Bound | undefined;
  try { own = bound(app); } catch { throw new WorkforceError('unavailable', NO_RECORD); }
  return own && !oneLocalUser(app, LEGACY, own.id) ? { id: own.id, storeId: own.storeId } : undefined;
}

/** The folder of a new company opened from this one, this company's user in it before its first start; `id` as asked for: main
 * makes the folder where nobody needs to be named. One that holds a company already stays whose it is. */
export function newForOwnUser(app: App, id: string | null, start?: 'join'): string | null {
  const own = ownUser(app);
  if (!own) return id;
  const folder = id === null ? undefined : companyFolder(app, id)!;
  if (!folder || !existsSync(folder)) return ready(publish(app.companies!.dir, own, { start }, id ?? undefined));
  if (!used(folder)) bind(folder, { ...own, start });
  return id;
}

/** For a person who is here already. The second look at the choice and the new binding are one step on the owner record: a
 * window that gives the company they were picked from to somebody else (joinProfile) does so before it or after it, never between. */
function createForPicked(app: App, picked: Picked, start: Start): string {
  const { dir } = app.companies!;
  let read = false;
  let made: Published | undefined;
  try {
    if (!hasOwners(dir)) owners(app, () => {}); // committed first: a binding without a record tells of a lost one
    owners(app, (db) => {
      const seen = seenIn(db);
      read = true;
      const person = stillChosen(picked, seen);
      keepCard(app, picked.shown);
      made = publish(dir, person, start);
    });
  } catch (error) {
    if (!made && read) throw error;
    if (!made && sqliteCode(error) === BUSY) throw new WorkforceError('unavailable', NO_RECORD); // that window may be giving the company away
  }
  if (made) return ready(made); // the folder is there, even if closing the record failed
  // A broken record must not keep anybody from making a company; without it no window can give one away either.
  const { person: { id, storeId }, shown } = picked;
  keepCard(app, shown);
  return start.reserve ? ready(publish(dir, { id, storeId }, start)) : place(dir, { id, storeId }, start);
}

/** Bound here, so chosen: no start judges it by its name. */
function place(dir: string, person: Owner, { company, start, code }: Start): string {
  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  mkdirSync(folder);
  bind(folder, { ...person, company, start, code });
  return id;
}

/** `handed`: the code typed for it, if any, stands in it too. */
interface Published { id: string; handed: boolean }

/** Prepare the complete binding outside the list. Only its final rename makes the new company visible. */
function publish(dir: string, person: Owner, { company, start, code, reserve }: Start, id = nextCompanyId(readdirSync(dir))): Published {
  const folder = path.join(dir, id);
  using lease = companyOwnership(folder, 'exclusive');
  const stage = mkdtempSync(path.join(dir, '.new-'));
  try {
    bind(stage, { ...person, company, start });
    if (reserve) {
      reserve(stage);
      renameRetrying(stage, folder);
      return { id, handed: true };
    }
    mkdirSync(folder, { mode: 0o700 });
    try {
      renameRetrying(bindingFile(stage), bindingFile(folder));
    } catch (error) {
      try { rmdirSync(folder); } catch { /* only an empty reservation is ours to release */ }
      throw error;
    }
    if (!code) return { id, handed: true };
    // Never leave a handoff in an abandoned stage. Once published, even a failed handoff must
    // preserve the binding and its store: reload the home and open that Connect window manually.
    try { bind(folder, { ...person, company, start, code }); } catch { return { id, handed: false }; }
    return { id, handed: true };
  } finally {
    try { rmSync(stage, { force: true, recursive: true }); } catch { /* not a listed company */ }
  }
}

function ready({ id, handed }: Published): string {
  if (!handed) throw new WorkforceError('unavailable', 'Open the new company to continue.');
  return id;
}

/** A company this user asked for from a phone (remote/asked-company.ts). `found` is asked where one runtime at a time makes a
 * company, so the same ask never makes two; `note` writes into the folder before anybody can see it. */
export function createAsked(app: App, { person, company: name, found, note }: { person: string; company: string; found(): string | undefined; note(stage: string): void }): string {
  const { dir, company } = destination(app, { company: name });
  return withLocalUser(app, person, (owner) => found() ?? publish(dir, owner, { company, reserve: note }).id);
}

/** A new folder of a listed user: a company, a join, or their home (`start`). Never by a name or for an implicit owner. */
export function reserveLocalCompany(app: App, profileId: string, start: Start): string {
  let handed = true;
  const id = withLocalUser(app, profileId, (person) => {
    const made = publish(app.companies!.dir, person, start);
    ({ handed } = made);
    return made.id;
  });
  return ready({ id, handed });
}

/** The folder a listed user's window opens in: their home, else a company of theirs, else a home made now. */
export function homeFor(app: App, profileId: string): string | null {
  const { companies } = openLocalUser(app, profileId);
  const ready = companies.filter((entry) => !entry.loading);
  const entry = ready.find(({ home }) => home) ?? ready[0];
  return entry ? entry.id : reserveLocalCompany(app, profileId, { reserve: (stage) => writeHome(stage, { user: profileId }) });
}

/** Publish a new, empty home with a fresh draft reservation. Neither the active profile nor a name is a fallback. */
export function linkHome(app: App, begin: 'new' | 'connect', setup = false): string {
  if (!app.companies || !usersApart.on) throw new WorkforceError('unavailable', NO_RECORD);
  const { dir } = app.companies;
  if (!hasOwners(dir)) owners(app, () => {});
  return owners(app, () => {
    const user = registerLink(app);
    return publish(dir, { id: user, storeId: user }, {
      reserve: stage => writeHome(stage, { user, begin, ...(setup && begin === 'connect' ? { setup: true } : {}) }),
    }).id;
  });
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
