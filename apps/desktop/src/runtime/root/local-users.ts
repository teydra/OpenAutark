// Owns: this PC's local user cards, including the handover from a standalone registration to a company profile, and which of
// this PC's companies are the same user's (companiesOfUser: what a company's agents list, name and call).
// Never: selects a process-wide user, starts a company, grants membership or moves sign-ins or pairings.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { PC_MEMORY_FOLDER, REMOVED_FILE, USER_NOTES_FOLDER, type CompanyEntry, type LocalProfile } from '../../shared/model/companies.ts';
import { LOCAL_USERS_ON } from '../../shared/model/local-user-picker.ts';
import { companyFolder, listCompanies, loginsFolder } from './companies.ts';
import { hasOwners } from './home-owners.ts';
import { bindingFile, nameOf, owners, profileFile, used, verifiedBindings, type App, type Bound } from './person.ts';
import { readText, statFile } from './text-doc.ts';

const FILE_ID = /^[0-9a-f]{64}$/;
const CREATED = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Shared with the company profile editor. A username is for display, never for looking someone up. */
export function profileCard(id: string, name: string, photo?: string | null, photoOf?: unknown): LocalProfile {
  const stem = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'me';
  const of = photo && typeof photoOf === 'string' && FILE_ID.test(photoOf) ? photoOf : undefined;
  return { id, name, username: stem, ...(photo ? { photo } : {}), ...(of ? { photoOf: of } : {}) };
}

export function checkProfile(name: string, photo?: string | null): void {
  if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[\u0000-\u001f]/.test(name)) throw new WorkforceError('bad_request', 'Enter your name.');
  if (photo != null && (typeof photo !== 'string' || photo.length > 48000 || (photo && !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo)))) {
    throw new WorkforceError('bad_request', 'Choose a smaller photo.');
  }
}

const unavailable = () => new WorkforceError('unavailable', 'Local profiles are unavailable on this PC.');

function directory(folder: string, create = false): boolean {
  if (create) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = statFile(folder);
  if (stat && !stat.isDirectory()) throw unavailable();
  return !!stat;
}

/** One private reservation per new user. The rename publishes the complete card; a stopped writer's
 * folder or pending file registers nobody. No shared index to overwrite in another window. Keep this
 * out of .profiles/*.json: those files count in the first look at old sign-in homes (person.ts).
 * The folder for the user's notes comes before the card: a company of theirs is known by it from its first moment, also when
 * the registration is lost later (knowledge/pc-memory.ts). */
export function createLocalUser(app: App, name: string, photo?: string | null): LocalProfile {
  checkProfile(name, photo);
  if (!app.companies) throw unavailable();
  const result = profileCard(randomUUID(), name.trim(), photo);
  const { id } = result;
  const root = path.join(app.companies.dir, '.profiles');
  const registry = path.join(root, 'local');
  const folder = path.join(registry, id);
  try {
    directory(root, true);
    directory(registry, true);
    if (readdirSync(root).some((file) => file.startsWith(id + '.')) || statFile(path.join(loginsFolder(app)!, '.profiles', id))) throw unavailable();
    const binding = verifiedBindings(app);
    for (const entry of listCompanies(app)) {
      let owner;
      try { owner = binding(companyFolder(app, entry.id)!); } catch { continue; }
      if (owner?.id === id || owner?.storeId === id) throw unavailable();
    }
    mkdirSync(folder, { mode: 0o700 });
    const pending = path.join(folder, 'pending');
    const notes = path.join(app.companies.dir, PC_MEMORY_FOLDER, USER_NOTES_FOLDER, id);
    try {
      mkdirSync(notes, { recursive: true });
      writeFileSync(pending, JSON.stringify({ version: 1, id, name: result.name, photo: result.photo }), { flag: 'wx', mode: 0o600, flush: true });
      renameSync(pending, path.join(folder, 'profile.json'));
    } catch {
      for (const made of [notes, path.dirname(notes)]) { // first: also when the unfinished card is held and stays, nobody was added
        try { rmdirSync(made); } catch { /* not made, or another user's is in it */ }
      }
      rmSync(pending, { force: true });
      rmdirSync(folder);
      throw unavailable();
    }
    return result;
  } catch { throw unavailable(); }
}

function record(file: string, id: string) {
  const saved = readText(file, { maxBytes: 64 * 1024 });
  if (saved.kind === 'missing') return;
  if (saved.kind !== 'ok') throw unavailable();
  const row = JSON.parse(saved.text);
  if (row.id !== id) throw unavailable();
  return row;
}

function card(file: string, id: string): LocalProfile | undefined {
  const row = record(file, id);
  if (!row) return;
  checkProfile(row.name, row.photo);
  return profileCard(id, row.name.trim(), row.photo, row.photoOf);
}

/** Version 2 remembers the user, not an old display name or a right to reuse a plan store. */
function registration(registry: string, id: string): { file: string; initial?: LocalProfile } | undefined {
  if (!CREATED.test(id) || !directory(registry)) return;
  const folder = path.join(registry, id);
  if (!directory(folder)) return;
  const file = path.join(folder, 'profile.json');
  const row = record(file, id);
  if (!row) return;
  if (row.version === 2) return { file };
  if (row.version !== 1) throw unavailable();
  checkProfile(row.name, row.photo);
  return { file, initial: profileCard(id, row.name.trim(), row.photo) };
}

export interface LocalHome {
  profile: LocalProfile;
  companies: CompanyEntry[];
}

/** Only the two sources of identity: a verified, still-listed company binding or a committed registration.
 * A saved company card may update the display of that person; it can never add someone to the list. */
function homes(app: App, only?: string): Map<string, LocalHome> {
  const result = new Map<string, LocalHome>();
  if (!app.companies) return result;
  const { dir } = app.companies;
  const root = path.join(dir, '.profiles');
  const registry = path.join(root, 'local');
  try {
    const registered = directory(root) && directory(registry);
    const binding = verifiedBindings(app);
    for (const entry of listCompanies(app)) {
      const dataDir = companyFolder(app, entry.id)!;
      try {
        const id = binding(dataDir)?.id;
        if (!id || (only !== undefined && id !== only)) continue;
        const known = result.get(id);
        if (known) {
          known.companies.push(entry);
          if (!entry.current && known.profile.name) continue;
        }
        const profile = card(profileFile(dir, id), id) ?? profileCard(id, nameOf(dataDir) ?? '');
        if (!known) result.set(id, { profile, companies: [entry] });
        else if (profile.name) known.profile = profile;
      } catch { /* an unreadable company cannot choose a user, or hide other companies */ }
    }
    if (registered) {
      for (const id of readdirSync(registry).sort()) {
        if (!CREATED.test(id) || (only !== undefined && id !== only)) continue;
        try {
          const created = registration(registry, id);
          if (!created) continue;
          const profile = card(profileFile(dir, id), id) ?? created.initial ?? profileCard(id, '');
          result.set(id, { profile, companies: result.get(id)?.companies ?? [] });
        } catch { /* an incomplete registration cannot stand for a user */ }
      }
    }
    return result;
  } catch { throw unavailable(); }
}

/** On with the picker of this PC's users (shared/model/local-user-picker.ts); a test sets it. */
export const usersApart: { on: boolean } = { on: LOCAL_USERS_ON };

/** Whether the folder of the users added here is there; throws where something else is in its place. */
const kept = (registry: string): boolean => directory(path.dirname(registry)) && directory(registry);

/** Whether this id was given to a user added here. Its folder says so: a card that is gone or cannot be read is still
 * somebody's, although the picker cannot show them (homes). So is every id while that cannot be looked up. */
function registered(registry: string, id: string): boolean {
  try { return CREATED.test(id) && kept(registry) && directory(path.join(registry, id)); } catch { return true; }
}

/** Whether this PC has a registered user, so that its companies may be different users'. */
export function severalUsers(app: App | undefined): boolean {
  if (!usersApart.on || !app?.companies) return false;
  const registry = path.join(app.companies.dir, '.profiles', 'local');
  try { return kept(registry) && readdirSync(registry).some((id) => registered(registry, id)); } catch { return true; }
}

/**
 * This PC's companies of the user this company belongs to, itself always among them. Only a registration tells users apart:
 * a company whose profile is none, or that has no record yet, is from before there were users to choose. All of those stay
 * together, because one person's older companies can carry different profile ids (person.ts). A record that is there and
 * cannot be read, or something else in the place of the folder or its record, may be anybody's: that company is on its own
 * until it can be read. Both sides of a call come to the same answer.
 */
export function companiesOfUser(app: App): CompanyEntry[] {
  const all = listCompanies(app);
  if (!severalUsers(app)) return all;
  const registry = path.join(app.companies!.dir, '.profiles', 'local');
  const binding = verifiedBindings(app);
  const userOf = (dataDir: string): string | undefined => {
    try {
      if (!statFile(dataDir)?.isDirectory()) return undefined;
      const file = statFile(bindingFile(dataDir));
      if (file && !file.isFile()) return undefined;
      // With its binding file gone, the PC's record still says whose it is (verifiedBindings).
      const id = binding(dataDir)?.id;
      return id && registered(registry, id) ? id : '';
    } catch { return undefined; }
  };
  const own = userOf(app.dataDir);
  return all.filter((entry) => entry.current || (own !== undefined && userOf(companyFolder(app, entry.id)!) === own));
}

/** Whose the company in a folder is beside a person of this PC: `theirs`, `apart` (another profile's, and at least one of the
 * two was given to a user added here), or undefined: nothing proves either, because its record is missing, cannot be read, or
 * both profiles are from before there were users to choose and may be one person's. The registrations on the disk alone
 * decide, whether the picker shows or not, and what cannot be looked up proves nothing. */
export function whoseBeside(app: App, person: string): (dataDir: string) => 'theirs' | 'apart' | undefined {
  const binding = verifiedBindings(app);
  const added = (id: string): boolean => {
    const registry = path.join(app.companies!.dir, '.profiles', 'local');
    try { return CREATED.test(id) && kept(registry) && directory(path.join(registry, id)); } catch { return false; }
  };
  return (dataDir) => {
    try {
      const id = binding(dataDir)?.id;
      if (!id) return undefined;
      return id === person ? 'theirs' : added(id) || added(person) ? 'apart' : undefined;
    } catch { return undefined; }
  };
}

/** Whether two profile ids are one user to the picker: ids that no registration names are, as in companiesOfUser. */
export function oneLocalUser(app: App, a: string, b: string): boolean {
  if (a === b || !usersApart.on || !app.companies) return a === b;
  const registry = path.join(app.companies.dir, '.profiles', 'local');
  return !registered(registry, a) && !registered(registry, b);
}

/** The user with this id: all of their companies, whichever of their ids those have. The profile keeps the id and a name of
 * its own; one without a name shows the current company's, or the first there is. */
function whole(app: App, all: Map<string, LocalHome>, id: string): LocalHome | undefined {
  const own = all.get(id);
  const parts = own ? Array.from(all.values()).filter(({ profile }) => oneLocalUser(app, id, profile.id)) : [];
  if (!own || parts.length < 2) return own;
  const listed = new Set(parts.flatMap(({ companies }) => companies.map((entry) => entry.id)));
  return { profile: own.profile.name ? own.profile : { ...shown(parts), id }, companies: listCompanies(app).filter((entry) => listed.has(entry.id)) };
}

/** Which of one user's profiles stands for them. */
function shown(parts: LocalHome[]): LocalProfile {
  const named = parts.filter(({ profile }) => profile.name);
  return (named.find(({ companies }) => companies.some((entry) => entry.current)) ?? named[0] ?? parts[0]).profile;
}

/** One row for each user. */
export function listLocalUsers(app: App): LocalProfile[] {
  const all = Array.from(homes(app).values());
  return all.filter(({ profile }) => profile === shown(all.filter((other) => oneLocalUser(app, profile.id, other.profile.id)))).map(({ profile }) => profile);
}

const chosen = (home: LocalHome | undefined): LocalHome => {
  if (!home) throw new WorkforceError('not_found', 'Choose a profile on this PC.');
  return home;
};

/** A fresh local snapshot, not permission to open a company. Recheck the binding at that action. */
export function openLocalUser(app: App, id: string): LocalHome {
  return chosen(usersApart.on ? whole(app, homes(app), id) : homes(app, id).get(id));
}

/** Whether the company in folder `id` here is this company's user's too (companiesOfUser). */
export function sameUser(app: App, id: string | null): boolean {
  return !severalUsers(app) || companiesOfUser(app).some((entry) => entry.id === id);
}

/** The user added on this PC whose company this is; null: it is from before there were users to choose (companiesOfUser).
 * Undefined while that cannot be read, also when a registration's folder is there and its file is gone: whoever keeps
 * something for a user waits then. The switch (usersApart) does not count: what is kept for a user stays
 * theirs while it is off. On a PC that never had a second user nothing more is read. */
export function addedUser(app: App): string | null | undefined {
  if (!app.companies) return null;
  try {
    const registry = path.join(app.companies.dir, '.profiles', 'local');
    const added = directory(registry) ? readdirSync(registry).filter((id) => CREATED.test(id)) : [];
    if (!added.length) return null;
    const id = verifiedBindings(app)(app.dataDir)?.id;
    if (!id) return undefined;
    if (!added.includes(id)) return null;
    return registration(registry, id) ? id : undefined;
  } catch { return undefined; }
}

/** Flush the card before retiring its only earlier copy. Never truncate a live registration in place. */
function publish(file: string, value: unknown, replace = false): void {
  const temp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
  try {
    if (!replace && statFile(file)) throw unavailable();
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
}

type Owner = Pick<Bound, 'id' | 'storeId'>;

/** Recheck under the same PC transaction as profile reassignment. A company can keep its old store when
 * reassigned. Even after losing the last company the registration therefore proves only the profile. */
function selectedStore(app: App, home: LocalHome, initial: boolean): { storeId: string; fresh?: string } {
  const { id } = home.profile;
  const binding = verifiedBindings(app);
  const from = home.companies.find((row) => row.current) ?? home.companies[0];
  if (from) {
    const dataDir = companyFolder(app, from.id)!;
    const owner = binding(dataDir);
    if (owner?.id !== id || statFile(path.join(dataDir, REMOVED_FILE))) throw unavailable();
    return { storeId: owner.storeId };
  }
  let taken = false;
  for (const entry of listCompanies(app)) {
    const dataDir = companyFolder(app, entry.id)!;
    const owner = binding(dataDir);
    if ((!owner && used(dataDir)) || owner?.id === id) throw unavailable();
    taken ||= owner?.storeId === id;
  }
  const logins = loginsFolder(app)!;
  const stores = path.join(logins, '.profiles');
  directory(logins, true);
  directory(stores, true);
  taken ||= !!statFile(path.join(stores, id));
  if (initial && taken) throw unavailable();
  const storeId = taken ? randomUUID() : id;
  return { storeId, fresh: path.join(stores, storeId) };
}

/** For local creation only, and for exactly this id: a new company gets one profile and its store, also where the picker shows
 * several ids as one user. A selection made before the first owner record must already stand on its
 * own: recording old companies cannot turn an inferred name into a choice. Publish the binding last. */
export function withLocalUser(app: App, id: string, reserve: (owner: Owner) => string): string {
  if (!app.companies) throw unavailable();
  const { dir } = app.companies;
  const before = chosen(homes(app, id).get(id));
  checkProfile(before.profile.name, before.profile.photo);
  let published: string | undefined;
  try {
    if (!hasOwners(dir)) owners(app, () => {});
    return owners(app, () => {
      const home = chosen(homes(app, id).get(id));
      const { profile } = home;
      checkProfile(profile.name, profile.photo);
      const registered = registration(path.join(dir, '.profiles', 'local'), id);
      if (!home.companies.length && (!registered || before.companies.length)) throw unavailable();
      const { storeId, fresh } = selectedStore(app, home, !!registered?.initial);
      const file = profileFile(dir, id);
      if (!card(file, id)) {
        if (registered && !registered.initial) throw unavailable();
        publish(file, profile);
      }
      if (registered?.initial) publish(registered.file, { version: 2, id }, true);
      if (fresh) mkdirSync(fresh, { mode: 0o700 });
      try {
        published = reserve({ id, storeId });
        return published;
      } catch (error) {
        if (fresh) try { rmdirSync(fresh); } catch { /* never remove a populated store */ }
        throw error;
      }
    });
  } catch {
    if (published) return published; // the folder already exists, even if closing the owner record failed
    throw unavailable();
  }
}
