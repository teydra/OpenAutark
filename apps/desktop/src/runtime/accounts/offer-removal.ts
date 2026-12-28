// A removal names a plan by its address and workspace, or the home when no address is known.
// Owns: matching that word to individual offers before copies are grouped. Never: alters any login.

import type { OwnOffer } from './adoption.ts';
import { planWho, sameEmail, type SharedLogin } from './cli-homes.ts';
import { otherUse } from './company-homes.ts';
import { homeLoginKey, whoseKey } from './dismissed.ts';
import type { RemovedLogin } from './removed-logins.ts';
import type { AccountServiceDeps } from './service-shape.ts';

/** As in RemovedLogins.names: an address alone only stands for a named workspace if there is no second one.
 * The additional :only key is what a PC with one named workspace says to one that knows no name for it. */
export function lastRemoval(plans: OwnOffer[], removed: RemovedLogin[]) {
  const times = new Map(removed.map(({ key, at }) => [key, at]));
  return ({ key, provider, email, who }: OwnOffer): number => {
    const home = times.get(key) ?? 0;
    if (!email || !times.size) return home;
    const address = whoseKey(provider, email);
    if (!who) return Math.max(home, times.get(address) ?? 0, times.get(address + ':only') ?? 0);
    const several = times.has(address) && plans.some((p) => p.provider === provider && sameEmail(p.email, email) && p.who && p.who !== who);
    return Math.max(home, times.get(whoseKey(provider, email, who)) ?? 0, several ? 0 : times.get(address) ?? 0);
  };
}

/** A file waiting for cleanup is not an alias of a new sign-in. Only another company's later use
 * of that particular home counts here: this company's own rows are not candidates for adoption. */
export function activeShared(app: AccountServiceDeps['app'], logins: SharedLogin[], removed: RemovedLogin[]): SharedLogin[] {
  if (!app?.companies || !removed.length || !logins.length) return logins;
  const plans = logins.map((login) => ({
    ...login, key: homeLoginKey(login.provider, login.home), where: 'other-company' as const, who: planWho(login),
  }));
  const last = lastRemoval(plans, removed);
  return logins.filter(({ home }, index) => {
    const after = last(plans[index]!);
    if (!after) return true;
    using leases = new DisposableStack();
    return otherUse(app, home, leases, undefined, after) === true;
  });
}
