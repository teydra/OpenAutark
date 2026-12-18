// Which local person a company folder belongs to. Two separate facts stand in its binding (.local-profile.json): `id`, who
// the person is – compared for calendar, phone, picker and offered sign-ins, and the field older versions read – and
// `storeId`, which plan store its new homes go to. Several persons may still share the store from before there were
// profiles; that never makes them one person. Old companies are told apart by their verified names, once per PC
// (home-owners.ts); a name that is missing, blank or unreadable proves nothing: such a company stays open – it keeps the
// store and the homes it runs, shares nothing more, and is judged again at its next start.
// Owns: the binding file, that judgement and the first record of who runs which home. Never: writes into another company.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../shared/model/companies.ts';
import { homesIn, homesOf, otherCompanies } from '../accounts/company-homes.ts';
import { DB_FILE } from '../portability/backup.ts';
import { parseText } from '../settings/schema.ts';
import { companyFolder, listCompanies } from './companies.ts';
import { addUser, hasOwners, keepTold, movePerson, toldIn, withOwners, type Told } from './home-owners.ts';
import { ROOT_SETTINGS } from './layout.ts';
import { writeAtomic } from './text-doc.ts';

export type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** The person, and the plan store, from before there were profiles. */
export const LEGACY = 'legacy';
export const bindingFile = (data: string) => path.join(data, LOCAL_PROFILE_FILE);
export const profileFile = (dir: string, id: string) => path.join(dir, '.profiles', id + '.json');
export const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const valid = (id: unknown): id is string => typeof id === 'string' && /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id);

/** `state`: as written in its folder, judged now, or open (see above); `failed`: open because the PC's record cannot be read. */
export interface Bound { id: string; storeId: string; company?: string; state: 'written' | 'judged' | 'open'; failed?: boolean }

/** The name a company shows ('' = left blank); undefined: none can be read now. */
export function nameOf(data: string): string | undefined {
  try {
    const { data: settings, whole } = parseText(readFileSync(path.join(data, ROOT_SETTINGS), 'utf8'));
    const name = whole ? undefined : (settings?.profile as { name?: unknown } | undefined)?.name;
    return typeof name === 'string' ? name.trim() : undefined;
  } catch { return undefined; }
}

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** The same id for the same words on every start. */
function idFrom(words: string): string {
  const h = createHash('sha256').update(words).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

const stamp = (file: string): string => {
  try {
    const { dev, ino, birthtimeNs } = statSync(file, { bigint: true });
    return `${dev}:${ino}:${birthtimeNs}`;
  } catch { return ''; }
};
/** This very folder with this very database: a new or restored company under the same folder name is another one. */
const generation = (data: string) => `${stamp(data)}/${stamp(path.join(data, DB_FILE))}`;
const sameFolder = (kept: string, now: string) => kept === now || (kept.endsWith('/') && now.startsWith(kept)); // its database came later

const used = (data: string) => [LOCAL_PROFILE_FILE, ROOT_SETTINGS, DB_FILE].some((name) => existsSync(path.join(data, name)));

function savedOwner(dir: string): string | undefined {
  try { return nameKey(readJson(profileFile(dir, LEGACY)).name) || undefined; } catch { return undefined; }
}

function written(app: App): Bound | undefined {
  const file = bindingFile(app.dataDir);
  if (!existsSync(file)) return undefined;
  const { id, shown, storeId, company } = readJson(file); // `shown`: the person, where the version before this one kept the store in `id`
  if (![id, shown ?? id, storeId ?? id].every(valid)) throw new WorkforceError('conflict', 'Unreadable local profile.');
  if (id === LEGACY && !shown && !storeId && company === undefined && app.companies) return undefined; // 0.3.61–0.3.66 wrote this whoever the person was
  return { id: shown ?? id, storeId: storeId ?? id, company, state: 'written' };
}

/** One look at this PC's old companies. */
function look(app: App): Told {
  const { dir } = app.companies!;
  const seen = listCompanies(app).map((entry) => companyFolder(app, entry.id)!).filter(used);
  const companies = seen.map((data) => [path.basename(data), { generation: generation(data), name: nameKey(nameOf(data) ?? '') || null }] as const);
  // A binding of this version without the record: it was lost, and today's names may be later ones.
  const lost = seen.some((data) => { try { return readJson(bindingFile(data)).storeId !== undefined; } catch { return false; } });
  const saved = existsSync(profileFile(dir, LEGACY));
  const first = seen.find((data) => nameOf(data) !== ''); // an unreadable one may be the owner's
  const owner = lost ? undefined : saved ? savedOwner(dir) : nameKey((first && nameOf(first)) ?? '');
  // A saved profile can be a rename the closed companies missed, so another name no longer proves another person.
  return { owner: owner || null, clear: Boolean(owner) && !saved, companies: new Map(companies) };
}

const provisional = (app: App): Bound => ({ id: idFrom(`autark-profile-folder:${path.basename(app.dataDir)}:${stamp(app.dataDir)}`), storeId: LEGACY, state: 'open' });

/** The old store's first person keeps 'legacy'. Another name gets an id derived from it, so all that person's companies come
 * to the same one – with a plan store of its own only where it is clear that this is another person. */
function judge(app: App, told: Told | undefined, typed = ''): Bound {
  if (!told) return { ...provisional(app), failed: true };
  const kept = told.companies.get(path.basename(app.dataDir));
  const known = kept && sameFolder(kept.generation, generation(app.dataDir)) ? kept : undefined;
  const name = nameKey(typed) || known?.name || nameKey(nameOf(app.dataDir) ?? '');
  if (!name) return provisional(app);
  if (name === told.owner || (!known && told.owner !== null && name === savedOwner(app.companies!.dir))) return { id: LEGACY, storeId: LEGACY, state: 'judged' };
  const id = idFrom('autark-profile:' + name);
  return { id, storeId: told.clear ? id : LEGACY, state: 'judged' };
}

/** The person of the company in app.dataDir; undefined: an empty folder nobody chose one for. Throws when its binding is unreadable. */
export function bound(app: App, told?: Told): Bound | undefined {
  const own = written(app);
  if (own || !app.companies || !used(app.dataDir)) return own;
  try {
    return judge(app, told ?? (hasOwners(app.companies.dir) ? owners(app, toldIn) : look(app)));
  } catch { return judge(app, undefined); }
}

export const bind = (dataDir: string, { id, storeId, company }: Pick<Bound, 'id' | 'storeId' | 'company'>) => writeAtomic(bindingFile(dataDir), JSON.stringify({ id, storeId, company }));

/** Whether every sign: folder numbers, removal marks, locks and saved profiles, says no other person was ever here. */
function onlyOne(dir: string, first: string, persons: Set<string>): boolean {
  const names = readdirSync(dir);
  const folders = names.flatMap((name) => /^company-(\d+)$/.exec(name)?.[1] ?? []).map(Number);
  const locks = names.flatMap((name) => /^\.(company-\d+)\.workforce-lock$/.exec(name)?.[1] ?? []);
  return persons.size === 1 && Math.max(1, ...folders) === folders.length + 1 && locks.every((name) => names.includes(name))
    && ![first, ...names.map((name) => path.join(dir, name))].some((folder) => existsSync(path.join(folder, REMOVED_FILE)))
    && readdirSync(path.join(dir, '.profiles')).every((name) => !name.endsWith('.json') || name === 'told-apart.json' || persons.has(name.slice(0, -5)));
}

/** The first record: that look, and who runs which home now. A home no readable company names gets none: unknown. */
function firstRecord(db: DatabaseSync, app: App): void {
  const told = look(app);
  keepTold(db, told);
  const { dir, first } = app.companies!;
  let sure = told.clear;
  const persons = new Set<string>();
  const rows: Array<{ home: string; person: string }> = [];
  let others: string[] = [];
  try { others = otherCompanies(app); } catch { sure = false; }
  for (const dataDir of [app.dataDir, ...others].filter(used)) {
    try {
      const own = bound({ ...app, dataDir }, told)!;
      persons.add(own.id);
      if (own.state === 'open') sure = false;
      using leases = new DisposableStack();
      for (const home of dataDir === app.dataDir ? ownHomes(dataDir) : homesOf(dataDir, leases)) rows.push({ home, person: own.id });
    } catch { sure = false; }
  }
  sure &&= onlyOne(dir, first, persons);
  for (const { home, person } of rows) addUser(db, home, person, { sure });
}

const ownHomes = (data: string) => (existsSync(path.join(data, DB_FILE)) ? homesIn(data) : new Set<string>()); // under its own start's lease

/** One transaction on this PC's record of persons and homes, made first when there is none. */
export const owners = <T>(app: App, work: (db: DatabaseSync) => T): T => withOwners(app.companies!.dir, (db) => firstRecord(db, app), work);

/** The start of the company in app.dataDir: its person, kept in its folder once known, and the homes it runs as that person's.
 * Bound before the first settings write, an empty folder never inherits the old logins. */
export function startPerson(app: App): Bound {
  const given = written(app);
  const settle = (told?: Told): Bound => {
    if (given) return given;
    if (used(app.dataDir)) return judge(app, told);
    const id = randomUUID();
    return { id, storeId: id, state: 'judged' };
  };
  let own: Bound;
  try {
    own = owners(app, (db) => {
      const person = settle(toldIn(db));
      if (person.state !== 'open') movePerson(db, provisional(app).id, person.id);
      let homes = new Set<string>();
      try { homes = ownHomes(app.dataDir); } catch { /* its own start says what is wrong with its database */ }
      for (const home of homes) addUser(db, home, person.id);
      return person;
    });
  } catch { own = settle(); } // no decision every company would share: nothing is judged or written
  if (own.state === 'judged') bind(app.dataDir, own);
  return own;
}

/** An open company whose person typed their name here. Throws when the record cannot keep it. */
export function resolvePerson(app: App, typed: string): Bound {
  const own = owners(app, (db) => {
    const person = judge(app, toldIn(db), typed);
    movePerson(db, provisional(app).id, person.id);
    return person;
  });
  bind(app.dataDir, own);
  return own;
}
