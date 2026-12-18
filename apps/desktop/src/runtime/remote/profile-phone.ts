// Owns: the way a phone of this PC's account gets into the account's other companies here: one desktop Accept for the
// chosen siblings (linkProfile), and a phone already linked that asks for the companies it lacks (laterCompanies).
// Either way each sibling gets one short-lived capability. A loopback token alone never authorizes a phone: the other
// runtime must redeem the random ticket at its issuer, and then decides by its own rules (service.ts linkPhone).
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { Numbers } from '../numbers/types.ts';
import { callCompany, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** A linked phone asks without a fresh Accept: whose it is, and the companies (their keys) it has or was told to forget. */
export interface Later { person: string; have: string[] }
interface Approval { phone: JoinerInfo; later?: Later }
const pending = new Map<string, Approval & { folder: string }>();
const deny = (): never => { throw new WorkforceError('forbidden', 'Approve linking this phone on the profile’s PC.'); };
const HAVE_MAX = 100;

function profile(app: App) {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return deny();
  const others = entries.filter((entry) => !entry.current && entry.profile?.id === own.profile!.id);
  return { folder: own.folder, others };
}

/** The account has other companies on this PC: an Accept without them is a choice for this company only. */
export function hasSiblings(app: App): boolean {
  try { return profile(app).others.length > 0; } catch { return false; }
}

/** One sibling's grant for the phone, or null: it does not run, or refuses. */
async function grantOf(app: App, folder: string, entry: CompanyEntry, approval: Approval, call: typeof callCompany): Promise<object | null> {
  const ticket = randomBytes(32).toString('hex');
  pending.set(ticket, { ...approval, folder: entry.folder, phone: { ...approval.phone, id: 'dev_' + randomBytes(10).toString('hex') } });
  try {
    const reply = await call(companyFolder(app, entry.id)!, 'profiles.linkPhone', { folder, ticket }, { timeoutMs: 8000 });
    return (reply as { grant: object }).grant;
  } catch { return null; }
  finally { pending.delete(ticket); }
}

export function linkProfile(app: App, folders: string[], open?: (id: string | null) => Promise<unknown>, call = callCompany) {
  const { folder, others } = profile(app);
  const selected = others.filter((entry) => folders.includes(entry.folder));
  if (selected.length !== folders.length) return deny();
  return async (info: JoinerInfo) => Promise.all(selected.map(async (entry) => {
    try {
      const dir = companyFolder(app, entry.id)!;
      if (open && !companyRuns(dir)) {
        await open(entry.id);
        for (let i = 0; i < 80 && !companyRuns(dir); i++) await delay(250);
      }
    } catch { return null; } // the phone reports a partial link; keep the primary grant
    return grantOf(app, folder, entry, { phone: info }, call);
  }));
}

/**
 * A linked phone asks for the account's companies it lacks: the grants of the siblings that run here now and admit it.
 * Only this company's own person's phone is answered – an employee's or a removed one gets nothing.
 */
export async function laterCompanies(
  deps: { app: App; numbers?: Numbers; call?: typeof callCompany; runs?: typeof companyRuns },
  phone: { name: string; publicKey?: string } | undefined, have: unknown,
): Promise<object[]> {
  const { app, numbers, call = callCompany, runs = companyRuns } = deps;
  const user = numbers?.self()?.user;
  const listed = phone?.publicKey ? numbers?.deviceByKey(phone.publicKey) : undefined;
  if (!numbers || !user || !phone?.publicKey || !listed || listed.removedAt !== undefined || listed.user !== user) return [];
  const person = numbers.user(user)?.name.trim() ?? '';
  if (!person || !Array.isArray(have) || have.length > HAVE_MAX || !have.every((key) => typeof key === 'string' && key.length <= 64)) return [];
  const { folder, others } = profile(app);
  const info: JoinerInfo = { id: '', name: phone.name.trim().slice(0, 60) || 'Phone', kind: 'phone', pub: phone.publicKey, addresses: [] };
  const grants = await Promise.all(others.filter((entry) => runs(companyFolder(app, entry.id)!))
    .map((entry) => grantOf(app, folder, entry, { phone: info, later: { person, have } }, call)));
  return grants.filter((grant): grant is object => grant !== null);
}

export function takePhone(ticket: string, folder: string): Approval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  return { phone: approval.phone, ...(approval.later ? { later: approval.later } : {}) };
}

export async function approvedPhone(app: App, ticket: string, issuer: string, call = callCompany): Promise<Approval> {
  const { folder, others } = profile(app);
  const from = others.find((entry) => entry.folder === issuer);
  if (!from) return deny();
  const reply = await call(companyFolder(app, from.id)!, 'profiles.takePhone', { ticket, folder }, { timeoutMs: 3000 }) as Approval;
  const phone = parseJoiner(reply.phone);
  return phone?.kind === 'phone' ? { phone, ...(reply.later ? { later: reply.later } : {}) } : deny();
}
