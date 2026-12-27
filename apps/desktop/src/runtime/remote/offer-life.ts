// A plan removed on one PC stops being offered by the others, even if an old answer comes late or stays
// in the cache while a PC is off. Only a later use of that home can bring it back, not a lingering file.
// Owns: matching offers against the person's removal times, on both ways between PCs. Never: removes anything.

import type { HomeOffer, OwnOffer } from '../accounts/adoption.ts';
import { lastRemoval } from '../accounts/offer-removal.ts';
import type { RemovedLogin } from '../accounts/removed-logins.ts';
import { planCompanies } from './plan-companies.ts';
import type { Here } from './profile-pc.ts';

/** Before answering, check a matching home for an account added since. A blocked cleanup can leave a file that looks signed in. */
export function offeredNow(app: Here['app'], plans: HomeOffer[], removed: RemovedLogin[]): HomeOffer[] {
  if (!removed.length || !plans.length) return plans;
  const last = lastRemoval(plans, removed);
  const later = new Map<number, ReturnType<typeof planCompanies>>();
  return plans.flatMap((plan) => {
    const after = last(plan);
    if (!after) return [plan];
    if (!later.has(after)) later.set(after, planCompanies(app, { own: true, after }));
    return later.get(after)!.some(({ runs }) => plan.homes.length > 0 && runs(plan.homes[0]!)) ? [{ ...plan, resumedAfter: after }] : [];
  });
}

/** Check at read time: the removal may have arrived after the question, or over the other way. */
export function stillOffered(plans: OwnOffer[], removed: RemovedLogin[]): OwnOffer[] {
  if (!removed.length || !plans.length) return plans;
  const last = lastRemoval(plans, removed);
  return plans.filter((plan) => last(plan) <= (plan.resumedAfter ?? 0));
}
