// Owns: local profile identity and company bindings.
// A local profile belongs to the OS user, not to an exported/synced company. The binding
// is local too. It is not a pairing credential; My ID still proves company membership.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, watchFile, unwatchFile, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { LOCAL_PROFILE_FILE, nextCompanyId, type CompanyEntry, type LocalProfile, type ProfileCompanyInput } from '../../shared/model/companies.ts';
import { parseText } from '../settings/schema.ts';
import { companyFolder, listCompanies, loginsFolder } from './companies.ts';
import { ROOT_SETTINGS } from './layout.ts';
import { writeAtomic } from './text-doc.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** The profile of the PC's first plan store, from before there were profiles. */
const LEGACY = 'legacy';
const binding = (data: string) => path.join(data, LOCAL_PROFILE_FILE);
const profileFile = (dir: string, id: string) => path.join(dir, '.profiles', id + '.json');
const valid = (id: unknown): id is string => typeof id === 'string' && /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id);
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

/** The name a company shows ('' = none); undefined: its settings cannot be read now, which is not the same as no name. */
function nameOf(data: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(path.join(data, ROOT_SETTINGS), 'utf8');
  } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? '' : undefined; }
  const { data: settings, whole } = parseText(text);
  if (whole) return undefined;
  const name = (settings?.profile as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' ? name.trim() : '';
}

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** The same id for the same words on every start. */
function idFrom(words: string): string {
  const h = createHash('sha256').update(words).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

/** One look at this PC's old companies: whose the old plan store is, whether that is sure, each folder's name (null: unreadable). */
interface ToldApart { owner: string; clear: boolean; names: Record<string, string | null> }

function savedOwner(dir: string): string | undefined {
  try {
    return nameKey(read(profileFile(dir, LEGACY)).name);
  } catch { return undefined; }
}

function look(app: App): ToldApart {
  const { dir } = app.companies!;
  const seen = listCompanies(app).map((entry) => {
    const folder = companyFolder(app, entry.id)!;
    const name = nameOf(folder);
    return [path.basename(folder), name === undefined ? null : nameKey(name)] as const;
  });
  const first = seen.find(([, name]) => name !== '');
  return {
    owner: savedOwner(dir) ?? seen.find(([, name]) => name)?.[1] ?? '',
    // A saved profile can be a rename the closed companies missed, so another name no longer proves another person.
    clear: !existsSync(profileFile(dir, LEGACY)) && first?.[1] !== null,
    names: Object.fromEntries(seen),
  };
}

/** That look is taken once per PC and kept, the first company to start wins: a rename afterwards changes no judgement, and
 * companies starting at once or later all come to the same one, each for itself – none writes into another's folder. */
function toldApart(app: App, keep: boolean): ToldApart {
  const file = path.join(app.companies!.dir, '.profiles', 'told-apart.json');
  const known = (): ToldApart | undefined => {
    try {
      const value = read(file);
      return typeof value.owner === 'string' && typeof value.clear === 'boolean' && value.names && typeof value.names === 'object' ? value : undefined;
    } catch { return undefined; }
  };
  const before = known();
  if (before || !keep) return before ?? look(app);
  const seen = look(app);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(temp, JSON.stringify(seen), { mode: 0o600, flush: true });
    try { linkSync(temp, file); } catch { if (!known()) renameSync(temp, file); } // a link never replaces another start's look
  } catch { /* not kept: the next start looks again */ } finally { rmSync(temp, { force: true }); }
  return known() ?? seen;
}

/** A company's profile: `id` is whose plans, calendar and phone it shares, `shown` the saved profile whose name it shows
 * (normally the same). `state`: as written in its folder, judged now, or open – nothing is written, the next start judges again. */
interface Bound { id: string; shown: string; company?: string; state: 'written' | 'judged' | 'open' }

/** A company from before local profiles, or one 0.3.61–0.3.66 bound to 'legacy' whoever its person was. Without a name, or
 * with the owner's, it follows the old profile. Another name gets a profile of its own, derived from that name so all that
 * person's companies land on the same one – with a plan store of its own only where it is clear that this is another person;
 * else it stays in the old store and only its name is kept apart. A wrong split or merge is worse than waiting. */
function judge(app: App, keep: boolean): Bound {
  const told = toldApart(app, keep);
  const folder = path.basename(app.dataDir);
  const seen = told.names[folder]; // undefined: it came here after the look
  const now = nameOf(app.dataDir);
  const name = seen ?? (now === undefined ? undefined : nameKey(now));
  if (name === undefined || (seen === null && !name)) return { id: LEGACY, shown: idFrom('autark-profile-folder:' + folder), state: 'open' };
  const owner = name === told.owner || (seen === undefined && name === savedOwner(app.companies!.dir));
  if (!name || owner) return { id: LEGACY, shown: LEGACY, state: 'judged' };
  const shown = idFrom('autark-profile:' + name);
  return { id: told.clear ? shown : LEGACY, shown, state: 'judged' };
}

/** The profile of the company in app.dataDir; undefined: an empty folder nobody chose one for. Throws when it is unreadable. */
function bound(app: App, keep = false): Bound | undefined {
  const file = binding(app.dataDir);
  if (existsSync(file)) {
    const { id, shown, company } = read(file);
    if (!valid(id) || !(shown === undefined || valid(shown))) throw new WorkforceError('conflict', 'Unreadable local profile.');
    if (id !== LEGACY || shown || company !== undefined || !app.companies) return { id, shown: shown ?? id, company, state: 'written' };
  } else if (!app.companies || !existsSync(path.join(app.dataDir, ROOT_SETTINGS))) return undefined;
  return judge(app, keep);
}

const bind = (dataDir: string, { id, shown, company }: Omit<Bound, 'state'>) => writeAtomic(binding(dataDir), JSON.stringify({ id, shown, company }));

/** All old companies already had one OS-user plan store. Keep that store in place.
 * Bind an empty folder before its first settings write, so it never inherits the old logins. */
export function profileLogins(app: App): string | undefined {
  const root = loginsFolder(app);
  if (!root) return undefined;
  toldApart(app, true); // before any rename in this run
  let own = bound(app, true);
  if (!own) {
    const id = randomUUID();
    own = { id, shown: id, state: 'judged' };
  }
  if (own.state === 'judged') bind(app.dataDir, own);
  return own.id === LEGACY ? root : path.join(root, '.profiles', own.id);
}

/** How the company in `dataDir` stands to this one: one plan store (`plans`), surely one person (`person`); undefined: a profile cannot be read. */
export function relation(app: App, dataDir: string): { plans: boolean; person: boolean } | undefined {
  try {
    const [own, other] = [bound(app), bound({ ...app, dataDir })];
    if (!own || !other) return undefined;
    const plans = own.id === other.id;
    return { plans, person: plans && own.shown === other.shown && own.state !== 'open' && other.state !== 'open' };
  } catch { return undefined; }
}

function profile(id: string, name: string, photo?: string | null): LocalProfile {
  const stem = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'me';
  return { id, name, username: id === LEGACY ? stem : stem + '.' + id.slice(0, 6), ...(photo ? { photo } : {}) };
}

export function localProfile(app: App): LocalProfile | undefined {
  const own = bound(app);
  if (!app.companies || !own) return;
  const file = profileFile(app.companies.dir, own.shown);
  if (!existsSync(file)) return profile(own.id, nameOf(app.dataDir) ?? '');
  const saved = read(file);
  if (saved.id !== own.shown || typeof saved.name !== 'string') throw new WorkforceError('conflict', 'Unreadable local profile.');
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

function save(dir: string, id: string, name: string, photo?: string | null): LocalProfile {
  if (!name.trim() || name.length > 120 || /[\u0000-\u001f]/.test(name)) throw new WorkforceError('bad_request', 'Enter your name.');
  if (photo && (photo.length > 48000 || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo))) throw new WorkforceError('bad_request', 'Choose a smaller photo.');
  const result = profile(id, name.trim(), photo);
  writeAtomic(profileFile(dir, id), JSON.stringify(result));
  return result;
}

export function saveProfile(app: App, name: string, photo?: string | null): LocalProfile {
  const own = bound(app);
  const now = localProfile(app);
  if (!app.companies || !own || !now) throw new WorkforceError('unavailable', 'No profile on this PC.');
  const saved = save(app.companies.dir, own.shown, name, photo === undefined ? now.photo : photo);
  if (own.state === 'open') bind(app.dataDir, own); // its person named themselves here: nothing left to judge
  return profile(own.id, saved.name, saved.photo);
}

/**
 * The person's name changed in this company on another PC of theirs (devices/sync/kinds/settings.ts): one account, so the
 * one here takes it too – and its other companies here follow (followProfile). Only where this company ran under that
 * account's own name: a company that shows somebody else never renames the account it is bound to.
 */
export function renamedElsewhere(app: App, before: string | undefined, after: string): void {
  const own = localProfile(app);
  const shown = bound(app)?.shown;
  if (!app.companies || !own || !shown || !after.trim() || own.name !== before?.trim() || !existsSync(profileFile(app.companies.dir, shown))) return;
  save(app.companies.dir, shown, after, own.photo);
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
  const from = input.profileId ? entries.find((entry) => entry.current && mine(entry)) ?? entries.find(mine) : undefined;
  const selected = from?.profile;
  if (input.profileId && !selected) throw new WorkforceError('not_found', 'Choose a profile on this PC.');
  const account = selected ?? save(dir, randomUUID(), input.name ?? '', input.photo);
  if (!account.name.trim()) throw new WorkforceError('bad_request', 'Add your name to this profile first.');
  const shown = from ? bound({ ...app, dataDir: companyFolder(app, from.id)! })!.shown : account.id;
  if (selected && !existsSync(profileFile(dir, shown))) save(dir, shown, selected.name, selected.photo);
  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  mkdirSync(folder);
  bind(folder, { id: account.id, shown, company }); // `shown` marks it as chosen: no start judges it by its name
  return id;
}

/** Keep the existing name field as a compatibility view for company members and prompts.
 * Only explicit profile saves fan out; editing company settings cannot rename a profile. */
export function followProfile(app: App, apply: (name: string, company?: string) => void, failed: () => void): () => void {
  if (!app.companies) return () => {};
  const shown = bound(app)?.shown;
  if (!shown) return () => {};
  const file = profileFile(app.companies.dir, shown);
  const refresh = () => {
    try {
      if (!existsSync(file) || !existsSync(binding(app.dataDir))) return;
      const own = bound(app);
      if (own?.shown === shown) apply(localProfile(app)!.name, own.company);
    } catch { failed(); }
  };
  refresh();
  watchFile(file, { persistent: false, interval: 1500 }, refresh);
  return () => unwatchFile(file, refresh);
}
