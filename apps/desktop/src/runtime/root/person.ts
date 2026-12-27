// Which local person a company folder belongs to. Two separate facts stand in its binding (.local-profile.json): `id`, who
// the person is – compared for calendar, phone, picker and offered sign-ins, and the field older versions read – and
// `storeId`, which plan store its new homes go to. Several persons may still share the store from before there were
// profiles; that never makes them one person. Old companies are told apart once per PC (home-owners.ts), by their names
// as far as those prove anything; a company they do not place is on its own: it keeps the store and the homes it runs
// and shares nothing more.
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
import { addRun, hadOwners, hasOwners, keepSeen, keepStarted, readOwners, seenIn, withOwners, type Seen } from './home-owners.ts';
import { ROOT_SETTINGS } from './layout.ts';
import { statFile, writeAtomic } from './text-doc.ts';

export type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** The person, and the plan store, from before there were profiles. */
export const LEGACY = 'legacy';
export const bindingFile = (data: string) => path.join(data, LOCAL_PROFILE_FILE);
export const profileFile = (dir: string, id: string) => path.join(dir, '.profiles', id + '.json');
export const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const valid = (id: unknown): id is string => typeof id === 'string' && /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id);

/** `start`, `code`: made under "+" › Connect (profiles.ts madeToJoin, handedCode). `written`: as it stands in the company's folder – whole, or by an older version that did not name the store; `failed`: not known while the PC's record cannot be read. */
export interface Bound { id: string; storeId: string; company?: string; start?: string; code?: string; written?: 'whole' | 'older'; failed?: boolean }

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

/** This very folder: a new company under a removed one's folder name is another one. */
const stampOf = (data: string): string => {
  try {
    const { dev, ino, birthtimeNs } = statSync(data, { bigint: true });
    return `${dev}:${ino}:${birthtimeNs}`;
  } catch { return ''; }
};
/** A person of its own for a company nothing places, the same on every start, in the store it runs in. */
const apart = (data: string) => ({ id: idFrom(`autark-profile-folder:${path.basename(data)}:${stampOf(data)}`), storeId: LEGACY });

export const used = (data: string) => [LOCAL_PROFILE_FILE, ROOT_SETTINGS, DB_FILE].some((name) => existsSync(path.join(data, name)));

function savedOwner(dir: string): string | undefined {
  try { return nameKey(readJson(profileFile(dir, LEGACY)).name) || undefined; } catch { return undefined; }
}

function written(app: App): Bound | undefined {
  const file = bindingFile(app.dataDir);
  if (!existsSync(file)) return undefined;
  const { id, shown, storeId, company, start, code } = readJson(file); // `shown`: the person, where the version before this one kept the store in `id`
  if (![id, shown ?? id, storeId ?? id].every(valid)) throw new WorkforceError('conflict', 'Unreadable local profile.');
  if (id === LEGACY && !shown && !storeId && company === undefined && app.companies) return undefined; // 0.3.61–0.3.66 wrote this whoever the person was
  return { id: shown ?? id, storeId: storeId ?? id, company, ...(start ? { start } : {}), ...(code ? { code } : {}), written: storeId ? 'whole' : 'older' };
}

/** Only an existing binding, or what the PC's record holds of this exact folder (an old one before its first start, any
 * after it). A picker cannot start migration, infer ownership by name, or use an unrecorded fallback person. */
export function verifiedBindings(app: App) {
  let seen: Seen | undefined;
  return (dataDir: string): Pick<Bound, 'id' | 'storeId'> | undefined => {
    if (!app.companies || !statFile(dataDir)?.isDirectory()) return;
    const file = statFile(bindingFile(dataDir));
    if (file && !file.isFile()) return;
    const saved = written({ ...app, dataDir });
    if (saved) return { id: saved.id, storeId: saved.storeId };
    if (!used(dataDir)) return;
    seen ??= readOwners(app.companies.dir, seenIn)?.got ?? new Map();
    const kept = seen.get(path.basename(dataDir));
    if (kept?.stamp && kept.stamp === stampOf(dataDir) && valid(kept.id) && valid(kept.storeId)) {
      return { id: kept.id, storeId: kept.storeId };
    }
  };
}

/** The first look at this PC's old companies. The old store's first person keeps 'legacy'. Another name gets an id derived
 * from it, so all that person's companies come to the same one – with a plan store of its own only where it is clear that
 * this is another person. `lost`: there was a record, so today's names may be later ones and prove nothing. */
function look(app: App): { seen: Seen; clear: boolean; lost: boolean } {
  const { dir } = app.companies!;
  const old: string[] = [];
  let lost = hadOwners(dir);
  let chosen = false;
  for (const entry of listCompanies(app)) {
    const dataDir = companyFolder(app, entry.id)!;
    if (!used(dataDir)) continue;
    try {
      const own = written({ ...app, dataDir });
      if (!own) old.push(dataDir);
      else {
        chosen ||= own.id === LEGACY; // made for that profile by its person's choice (createForProfile)
        lost ||= own.written === 'whole';
      }
    } catch { /* its own start says so */ }
  }
  const named = (data: string) => nameKey(nameOf(data) ?? '');
  // Once that profile was saved, its name went into every company bound to it, whoever's they were (0.3.61–0.3.66): equal
  // names prove nothing then. One company keeps the profile – the one made for it, else the only one or the one of its name –
  // the others are on their own until their person joins them.
  const saved = chosen || existsSync(profileFile(dir, LEGACY)); // making a company for it saved it
  const keeper = chosen ? undefined : old.length === 1 ? old[0] : saved ? old.find((data) => named(data) === savedOwner(dir)) : undefined;
  const first = old.find((data) => nameOf(data) !== ''); // an unreadable one may be the owner's
  const owner = first && named(first);
  const clear = Boolean(owner) && !saved && !lost;
  const judge = (data: string) => {
    const name = named(data);
    if (!lost && data === keeper) return { id: LEGACY, storeId: LEGACY };
    if (lost || saved || !name) return apart(data);
    if (name === owner) return { id: LEGACY, storeId: LEGACY };
    const id = idFrom('autark-profile:' + name);
    return { id, storeId: clear ? id : LEGACY };
  };
  return { seen: new Map(old.map((data) => [path.basename(data), { stamp: stampOf(data), ...judge(data) }])), clear, lost };
}

const placed = (seen: Seen, data: string): Bound => {
  const kept = seen.get(path.basename(data));
  return kept?.stamp && kept.stamp === stampOf(data) ? { id: kept.id, storeId: kept.storeId } : apart(data);
};

/** The person of the company in app.dataDir; undefined: an empty folder nobody chose one for. Throws when its binding is unreadable. */
export function bound(app: App, seen?: Seen): Bound | undefined {
  const own = written(app);
  if (own || !app.companies || !used(app.dataDir)) return own;
  // A writer may have just recorded these folders. A second connection cannot see that decision yet.
  if (seen) return placed(seen, app.dataDir);
  try {
    return placed(hasOwners(app.companies.dir) ? recorded(app, seenIn) : look(app).seen, app.dataDir);
  } catch { return { ...apart(app.dataDir), failed: true }; }
}

export const bind = (dataDir: string, { id, storeId, company, start, code }: Omit<Bound, 'written' | 'failed'>) =>
  writeAtomic(bindingFile(dataDir), JSON.stringify({ id, storeId, company, start, code }));

/** Whether every sign: folder numbers, removal marks, locks and saved profiles, says no other person was ever here. */
function onlyOne(dir: string, first: string, persons: Set<string>): boolean {
  const names = readdirSync(dir);
  const folders = names.flatMap((name) => /^company-(\d+)$/.exec(name)?.[1] ?? []).map(Number);
  const locks = names.flatMap((name) => /^\.(company-\d+)\.workforce-lock$/.exec(name)?.[1] ?? []);
  return persons.size === 1 && Math.max(1, ...folders) === folders.length + 1 && locks.every((name) => names.includes(name))
    && ![first, ...names.map((name) => path.join(dir, name))].some((folder) => existsSync(path.join(folder, REMOVED_FILE)))
    && readdirSync(path.join(dir, '.profiles')).every((name) => !name.endsWith('.json') || persons.has(name.slice(0, -5)));
}

/** The first record: that look, and who runs which home now. A home no readable company names gets none: unknown. */
function firstRecord(db: DatabaseSync, app: App): void {
  const { seen, clear, lost } = look(app);
  keepSeen(db, seen, lost);
  const { dir, first } = app.companies!;
  let sure = clear;
  const persons = new Set<string>();
  const rows: Array<{ home: string; person: string }> = [];
  let others: string[] = [];
  try { others = otherCompanies(app); } catch { sure = false; }
  for (const dataDir of [app.dataDir, ...others].filter(used)) {
    try {
      const { id } = written({ ...app, dataDir }) ?? placed(seen, dataDir);
      persons.add(id);
      using leases = new DisposableStack();
      for (const home of dataDir === app.dataDir ? ownHomes(dataDir) : homesOf(dataDir, leases)) rows.push({ home, person: id });
    } catch { sure = false; }
  }
  sure &&= onlyOne(dir, first, persons);
  for (const { home, person } of rows) addRun(db, home, person, sure);
}

const ownHomes = (data: string) => (existsSync(path.join(data, DB_FILE)) ? homesIn(data) : new Set<string>()); // under its own start's lease

/** One transaction on this PC's record of persons and homes, made first when there is none. */
export const owners = <T>(app: App, work: (db: DatabaseSync) => T): T => withOwners(app.companies!.dir, (db) => firstRecord(db, app), work);

/** The same for looking only: no transaction that others wait for. A record that is not there yet, or was left open by a crash, goes the way above. */
export function recorded<T>(app: App, work: (db: DatabaseSync) => T): T {
  try {
    const read = readOwners(app.companies!.dir, work);
    if (read) return read.got;
  } catch { /* that way tells whether it can be read at all */ }
  return owners(app, work);
}

/** The start of the company in app.dataDir: its person, kept in its folder, and the homes it runs as that person's.
 * Bound before the first settings write, an empty folder never inherits the old logins. */
export function startPerson(app: App): Bound {
  let own = written(app);
  if (!own && !used(app.dataDir)) {
    const id = randomUUID();
    own = { id, storeId: id };
  }
  try {
    own = owners(app, (db) => {
      const person = own ?? placed(seenIn(db), app.dataDir);
      let homes = new Set<string>();
      try { homes = ownHomes(app.dataDir); } catch { /* its own start says what is wrong with its database */ }
      for (const home of homes) addRun(db, home, person.id);
      keepStarted(db, path.basename(app.dataDir), stampOf(app.dataDir), person);
      return person;
    });
  } catch {
    if (!own) return { ...apart(app.dataDir), failed: true }; // no decision every company would share: nothing is written
    if (own.written) return own;
  }
  if (own.written !== 'whole') bind(app.dataDir, own);
  return own;
}
