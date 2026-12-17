// Owns: one desktop Accept, one short-lived capability per selected sibling. A loopback token alone
// never authorizes a phone: the other runtime must redeem the random ticket at its issuer.
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import { callCompany, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
const pending = new Map<string, { folder: string; info: JoinerInfo }>();
const deny = (): never => { throw new WorkforceError('forbidden', 'Approve linking this phone on the profile’s PC.'); };

function profile(app: App) {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return deny();
  const others = entries.filter((entry) => !entry.current && entry.profile?.id === own.profile!.id);
  return { folder: own.folder, others };
}

export function linkProfile(app: App, folders: string[], open?: (id: string | null) => Promise<unknown>, call = callCompany) {
  const { folder, others } = profile(app);
  const selected = others.filter((entry) => folders.includes(entry.folder));
  if (selected.length !== folders.length) return deny();
  return async (info: JoinerInfo) => Promise.all(selected.map(async (entry) => {
    const ticket = randomBytes(32).toString('hex');
    pending.set(ticket, { folder: entry.folder, info: { ...info, id: 'dev_' + randomBytes(10).toString('hex') } });
    try {
      const dir = companyFolder(app, entry.id)!;
      if (open && !companyRuns(dir)) {
        await open(entry.id);
        for (let i = 0; i < 80 && !companyRuns(dir); i++) await delay(250);
      }
      const reply = await call(dir, 'profiles.linkPhone', { folder, ticket }, { timeoutMs: 8000 });
      return (reply as { grant: object }).grant;
    } catch { return null; } // the phone reports a partial link; keep the primary grant
    finally { pending.delete(ticket); }
  }));
}

export function takePhone(ticket: string, folder: string) {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  return approval.info;
}

export async function approvedPhone(app: App, ticket: string, issuer: string, call = callCompany) {
  const { folder, others } = profile(app);
  const from = others.find((entry) => entry.folder === issuer);
  if (!from) return deny();
  const reply = await call(companyFolder(app, from.id)!, 'profiles.takePhone', { ticket, folder }, { timeoutMs: 3000 });
  const info = parseJoiner((reply as { phone: object }).phone);
  return info?.kind === 'phone' ? info : deny();
}
