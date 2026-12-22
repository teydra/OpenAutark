// Owns: the way a phone of this PC's account gets into the account's other companies here: one desktop Accept for the
// chosen siblings (linkProfile), and a phone already linked that asks for the companies it lacks (laterCompanies).
// Either way each sibling gets one short-lived capability. A loopback token alone never authorizes a phone: the other
// runtime must redeem the random ticket at its issuer, and then decides by its own rules (service.ts linkPhone).
// What the Accept covered stays here per phone key (keepScope): without it – "This company only", a Company ID join, a
// phone linked before 0.3.67 – the phone gets no later company, whatever it says itself.
// A phone that pairs names the companies it holds already (shared/company/about.ts, 22.12.2026): a sibling that is one of
// them makes no second row for it and answers `held` – the phone dropped such a grant, and its new row stayed forever.
// tellSiblings (22.12.2026): a linked phone said which device it is, and the siblings that list one of its keys hear it the
// same way, with a ticket of its own kind (`was`) that admits nothing.
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isHave, isMark, readAbout, type About } from '../../shared/company/index.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { callCompany, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { KvRepo } from '../store/kv.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** A linked phone asks without a fresh Accept: whose it is, and the companies (their keys) it has or was told to forget. */
export interface Later { person: string; have: string[] }
/** `except`: the account's companies (folders) the person left out when they accepted the phone; `about`: what it says about itself; `was`: no admission – the phone's mark and the keys it had there before; `wanted`: false once the phone cancelled. */
interface Approval { phone: JoinerInfo; later?: Later; except?: string[]; about?: About; was?: string[]; wanted?: () => boolean }
/** How a sibling company on this PC is reached (tests). */
export interface SiblingCalls { call?: typeof callCompany; runs?: typeof companyRuns }
const pending = new Map<string, Approval & { folder: string }>();
const deny = (): never => { throw new WorkforceError('forbidden', 'Approve linking this phone on the profile’s PC.'); };
const SCOPE = 'profile-phone';
const isWas = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 20 && value.every((key) => typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key));

/** The newest Accept of this phone (its key): for the account except these folders, or – undefined – for this company only. */
export function keepScope(db: Db, key: string, except: string[] | undefined, at: number): void {
  const kv = new KvRepo(db);
  if (except) kv.set(SCOPE, key, except, at); else kv.delete(SCOPE, key);
}
export const scopeOf = (db: Db, key: string): string[] | undefined => new KvRepo(db).get<string[]>(SCOPE, key) ?? undefined;

function profile(app: App) {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return deny();
  const others = entries.filter((entry) => !entry.current && entry.profile?.id === own.profile!.id);
  return { folder: own.folder, others };
}

/** What an Accept on this PC covers: the account except the companies not chosen; with none of several chosen, this one alone. */
export function acceptScope(app: App, folders: string[] = []): { alone?: true; except?: string[] } {
  let others: string[];
  try { others = profile(app).others.map((entry) => entry.folder); } catch { return {}; }
  return others.length && !folders.length ? { alone: true } : { except: others.filter((folder) => !folders.includes(folder)) };
}

/** One call to a sibling that redeems a ticket for this phone; null: it does not run, or refuses. */
async function ask(app: App, folder: string, entry: CompanyEntry, method: string, approval: Approval, call: typeof callCompany): Promise<unknown> {
  const ticket = randomBytes(32).toString('hex');
  pending.set(ticket, { ...approval, folder: entry.folder, phone: { ...approval.phone, id: 'dev_' + randomBytes(10).toString('hex') } });
  try { return await call(companyFolder(app, entry.id)!, method, { folder, ticket }, { timeoutMs: 8000 }); }
  catch { return null; }
  finally { pending.delete(ticket); }
}

/** One sibling's grant for the phone, or null: it does not run, or refuses; undefined: the phone holds that company already. */
async function grantOf(app: App, folder: string, entry: CompanyEntry, approval: Approval, call: typeof callCompany): Promise<object | null | undefined> {
  // a method of its own: a sibling still running an older version would not see `later` and admit without its checks
  const reply = await ask(app, folder, entry, approval.later ? 'profiles.linkLater' : 'profiles.linkPhone', approval, call) as { grant: object | null; held?: boolean } | null;
  return reply?.held ? undefined : reply?.grant ?? null;
}

export function linkProfile(app: App, folders: string[], open?: (id: string | null) => Promise<unknown>, call = callCompany) {
  const { folder, others } = profile(app);
  const selected = others.filter((entry) => folders.includes(entry.folder));
  if (selected.length !== folders.length) return deny();
  const { except } = acceptScope(app, folders);
  return async (info: JoinerInfo, wanted?: () => boolean, about?: About) => (await Promise.all(selected.map(async (entry) => {
    try {
      const dir = companyFolder(app, entry.id)!;
      if (open && !companyRuns(dir)) {
        await open(entry.id);
        for (let i = 0; i < 80 && !companyRuns(dir); i++) await delay(250);
      }
    } catch { return null; } // the phone reports a partial link; keep the primary grant
    if (wanted?.() === false) return null;
    return grantOf(app, folder, entry, { phone: info, ...(except ? { except } : {}), ...(about ? { about } : {}), ...(wanted ? { wanted } : {}) }, call);
  }))).filter((grant): grant is object | null => grant !== undefined); // a null is told to the person as a company that is missing
}

/** This PC's own person, when the device with this key is a live one of theirs. */
function ownerOf(numbers: Numbers | undefined, key: string | undefined): number | undefined {
  const user = numbers?.self()?.user;
  const listed = key ? numbers?.deviceByKey(key) : undefined;
  return user && listed && listed.removedAt === undefined && listed.user === user ? user : undefined;
}
const infoOf = (name: string, pub: string): JoinerInfo => ({ id: '', name: name.trim().slice(0, 60) || 'Phone', kind: 'phone', pub, addresses: [] });

/**
 * A linked phone asks for the account's companies it lacks: the grants of the siblings that run here now and admit it.
 * Only this company's own person's phone is answered, and only within what its Accept covered (`scope`) – an employee's,
 * a removed one or one accepted for this company only gets nothing.
 */
export async function laterCompanies(
  deps: { app: App; numbers?: Numbers; scope(key: string): string[] | undefined } & SiblingCalls,
  phone: { name: string; publicKey?: string } | undefined, have: unknown,
): Promise<object[]> {
  const { app, numbers, call = callCompany, runs = companyRuns } = deps;
  const user = ownerOf(numbers, phone?.publicKey);
  if (!numbers || !user || !phone?.publicKey) return [];
  const except = deps.scope(phone.publicKey);
  if (!except) return [];
  const person = numbers.user(user)?.name.trim() ?? '';
  if (!person || !isHave(have)) return [];
  const { folder, others } = profile(app);
  const info = infoOf(phone.name, phone.publicKey);
  const grants = await Promise.all(others.filter((entry) => !except.includes(entry.folder) && runs(companyFolder(app, entry.id)!))
    .map((entry) => grantOf(app, folder, entry, { phone: info, later: { person, have }, except }, call)));
  return grants.filter((grant): grant is object => Boolean(grant));
}

/**
 * A linked phone of this company's own person said its mark: the siblings that run here now hear it, with the keys the phone
 * had here before (devices/marks.ts sibling). It admits nothing and carries no name to go by. Returns the folders that heard it.
 */
export async function tellSiblings(
  deps: { app: App; numbers?: Numbers } & SiblingCalls,
  phone: { name: string; publicKey: string }, said: { mark: string; was: string[] }, wanted: (folder: string) => boolean = () => true,
): Promise<string[]> {
  const { app, numbers, call = callCompany, runs = companyRuns } = deps;
  if (!app.companies || !ownerOf(numbers, phone.publicKey)) return [];
  const { folder, others } = profile(app);
  const approval: Approval = { phone: infoOf(phone.name, phone.publicKey), about: { mark: said.mark }, was: said.was };
  const heard = await Promise.all(others.filter((entry) => wanted(entry.folder) && runs(companyFolder(app, entry.id)!))
    .map(async (entry) => (await ask(app, folder, entry, 'profiles.markPhone', approval, call) ? entry.folder : undefined)));
  return heard.filter((entry): entry is string => entry !== undefined);
}

export function takePhone(ticket: string, folder: string): Approval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  if (approval.wanted?.() === false) return deny();
  const { phone, later, except, about, was } = approval;
  return { phone, ...(later ? { later } : {}), ...(except ? { except } : {}), ...(about ? { about } : {}), ...(was ? { was } : {}) };
}

export async function approvedPhone(app: App, ticket: string, issuer: string, call = callCompany): Promise<Approval> {
  const { folder, others } = profile(app);
  const from = others.find((entry) => entry.folder === issuer);
  if (!from) return deny();
  const reply = await call(companyFolder(app, from.id)!, 'profiles.takePhone', { ticket, folder }, { timeoutMs: 3000 }) as Approval;
  const phone = parseJoiner(reply.phone);
  const about = readAbout(reply.about);
  if (phone?.kind !== 'phone' || (reply.was !== undefined && !isWas(reply.was))) return deny();
  return { phone, ...(reply.later ? { later: reply.later } : {}), ...(Array.isArray(reply.except) ? { except: reply.except.map(String) } : {}), ...(about ? { about } : {}), ...(reply.was ? { was: reply.was } : {}) };
}

/** What a `profiles.markPhone` ticket says: the phone's key, its mark and its earlier keys. */
export function markedPhone({ phone, about, was }: Approval): { key: string; mark: string; was: string[] } {
  return was && isMark(about?.mark) ? { key: phone.pub, mark: about.mark, was } : deny();
}
