// Owns: the way a phone of this company's own person gets into their other companies here: the ones chosen at its Accept
// (linkProfile), and later the one whose "Add to this device" they tap on the phone (grantPhone, company-offers.ts).
// Either way that company gets one short-lived capability. A loopback token alone never authorizes a phone: the other
// runtime must redeem the random ticket at its issuer, and then decides by its own rules (service.ts linkPhone).
// A phone that pairs names the companies it holds already (shared/company/about.ts, 22.12.2026): a sibling that is one of
// them makes no second row for it and answers `held` – the phone dropped such a grant, and its new row stayed forever.
// tellSiblings (22.12.2026): a linked phone said which device it is, and the siblings that list one of its keys hear it the
// same way, with a ticket of its own kind (`was`) that admits nothing.
import { randomBytes } from 'node:crypto';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isMark, readAbout, type About } from '../../shared/company/index.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { Numbers } from '../numbers/types.ts';
import { callCompany, companyAnswers, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { startCompany } from './follow-lock.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** The person tapped "Add to this device" on a linked phone: whose it is, and its key in the company that vouches for it. */
export interface Later { person: string; key?: string }
/** `about`: what it says about itself; `was`: no admission – the phone's mark and the keys it had there before; `wanted`: false once the phone cancelled, or was taken out meanwhile. */
interface Approval { phone: JoinerInfo; later?: Later; about?: About; was?: string[]; wanted?: () => boolean }
/** How a sibling company on this PC is reached (tests). */
export interface SiblingCalls { call?: typeof callCompany; runs?: typeof companyRuns }
const pending = new Map<string, Approval & { folder: string }>();
const LATER_MS = 30_000;
/** A company chosen at an Accept has this long to start; the phone waits for its answer meanwhile. */
export const LINK_START_MS = 20_000;
const deny = (): never => { throw new WorkforceError('forbidden', 'Approve linking this phone on the profile’s PC.'); };
const isWas = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 20 && value.every((key) => typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key));

function profile(app: App) {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile || own.loading) return deny();
  const others = entries.filter((entry) => !entry.current && !entry.loading && entry.profile?.id === own.profile!.id);
  return { folder: own.folder, others };
}

/** One call to a sibling that redeems a ticket for this phone; null: it does not run, or refuses. */
async function ask(app: App, folder: string, entry: CompanyEntry, method: string, approval: Approval, call: typeof callCompany, timeoutMs = 8000): Promise<unknown> {
  const ticket = randomBytes(32).toString('hex');
  pending.set(ticket, { ...approval, folder: entry.folder, phone: { ...approval.phone, id: 'dev_' + randomBytes(10).toString('hex') } });
  try { return await call(companyFolder(app, entry.id)!, method, { folder, ticket }, { timeoutMs }); }
  catch { return null; }
  finally { pending.delete(ticket); }
}

/** One sibling's grant for the phone, or null: it does not run, or refuses; undefined: the phone holds that company already. */
async function grantOf(app: App, folder: string, entry: CompanyEntry, approval: Approval, call: typeof callCompany, laterMs = LATER_MS): Promise<object | null | undefined> {
  // a method of its own: a sibling still running an older version would not see `later` and admit without its checks
  // a tap may have started that company just now: on a busy PC it answers slowly, and the phone waits for it (company-offers.ts)
  const reply = await (approval.later ? ask(app, folder, entry, 'profiles.linkLater', approval, call, laterMs) : ask(app, folder, entry, 'profiles.linkPhone', approval, call)) as { grant: object | null; held?: boolean } | null;
  return reply?.held ? undefined : reply?.grant ?? null;
}

/** `open` starts a chosen company that has ended: in the background, for the person is linking a phone and asked for no window. */
export function linkProfile(app: App, folders: string[], open?: (input: { id: string | null; background: true }) => Promise<unknown>, call = callCompany) {
  const { folder, others } = profile(app);
  const selected = others.filter((entry) => folders.includes(entry.folder));
  if (selected.length !== folders.length) return deny();
  return async (info: JoinerInfo, wanted?: () => boolean, about?: About) => (await Promise.all(selected.map(async (entry) => {
    try {
      if (open) await startCompany(companyFolder(app, entry.id)!, { runs: companyAnswers, open: () => open({ id: entry.id, background: true }), startMs: LINK_START_MS });
    } catch { return null; } // the phone reports a partial link; keep the primary grant
    if (wanted?.() === false) return null;
    return grantOf(app, folder, entry, { phone: info, ...(about ? { about } : {}), ...(wanted ? { wanted } : {}) }, call);
  }))).filter((grant): grant is object | null => grant !== undefined); // a null is told to the person as a company that is missing
}

/** This PC's own person, when the device with this key is a live one of theirs. */
export function ownerOf(numbers: Numbers | undefined, key: string | undefined): number | undefined {
  const user = numbers?.self()?.user;
  const listed = key ? numbers?.deviceByKey(key) : undefined;
  return user && listed && listed.removedAt === undefined && listed.user === user ? user : undefined;
}
const infoOf = (name: string, pub: string): JoinerInfo => ({ id: '', name: name.trim().slice(0, 60) || 'Phone', kind: 'phone', pub, addresses: [] });

/** The grant of the company `entry` here, which runs, for the new key of a linked phone whose person tapped it there; null: it refuses, or does not answer. `wanted`: asked again as the ticket is redeemed; `waitMs`: how long the phone still waits. */
export async function grantPhone(app: App, entry: CompanyEntry, phone: { name: string; pub: string }, later: Later, mark?: string, call = callCompany, wanted?: () => boolean, waitMs?: number): Promise<object | null> {
  const { folder } = profile(app);
  return await grantOf(app, folder, entry, { phone: infoOf(phone.name, phone.pub), later, ...(mark ? { about: { mark } } : {}), ...(wanted ? { wanted } : {}) }, call, waitMs) ?? null;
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
  const { phone, later, about, was } = approval;
  return { phone, ...(later ? { later } : {}), ...(about ? { about } : {}), ...(was ? { was } : {}) };
}

export async function approvedPhone(app: App, ticket: string, issuer: string, call = callCompany): Promise<Approval> {
  const { folder, others } = profile(app);
  const from = others.find((entry) => entry.folder === issuer);
  if (!from) return deny();
  const reply = await call(companyFolder(app, from.id)!, 'profiles.takePhone', { ticket, folder }, { timeoutMs: 15_000 }) as Approval;
  const phone = parseJoiner(reply.phone);
  const about = readAbout(reply.about);
  if (phone?.kind !== 'phone' || (reply.was !== undefined && !isWas(reply.was))) return deny();
  return { phone, ...(reply.later ? { later: reply.later } : {}), ...(about ? { about } : {}), ...(reply.was ? { was: reply.was } : {}) };
}

/** What a `profiles.markPhone` ticket says: the phone's key, its mark and its earlier keys. */
export function markedPhone({ phone, about, was }: Approval): { key: string; mark: string; was: string[] } {
  return was && isMark(about?.mark) ? { key: phone.pub, mark: about.mark, was } : deny();
}
