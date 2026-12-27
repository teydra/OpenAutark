// The person's other PCs as the accounts of this company see them: those that are in this company (plan-offers.ts) and those that are
// only theirs (own-plans.ts), as one list of offers.
// Owns: that the two are asked, shown and told together, that a removal heard on one way goes out on the other, and their joining to
// the accounts (devices/connect.ts). Never: what an offer says, or whether a device is the person's; each way knows that for itself.

import { WorkforceError } from '../../shared/errors.ts';
import type { OtherPcs } from '../accounts/adoption.ts';
import type { RuntimeServices } from '../contracts.ts';
import { realTimers } from '../flow/timers.ts';
import { ownDevices } from '../person/own-devices.ts';
import { OwnPlans, personOffers, type OwnPlansDeps } from './own-plans.ts';
import { PlanOffers, type PlanOffersDeps } from './plan-offers.ts';

/** `shared`: for both ways; `line`: what only the way between own devices needs. */
export function otherPcs(shared: PlanOffersDeps, line: Omit<OwnPlansDeps, 'here' | 'now' | 'removed' | 'takeRemoved' | 'log'>) {
  const { here, now, removed, takeRemoved, log } = shared;
  const heard = (tell: () => Promise<void>): PlanOffersDeps['takeRemoved'] => async (logins, rows) => {
    const some = await takeRemoved(logins, rows);
    if (some) void tell();
    return some;
  };
  const offers = new PlanOffers({ ...shared, takeRemoved: heard(() => own.tellRemoved()) });
  const fromOwn = heard(() => offers.tellRemoved());
  const own: OwnPlans = new OwnPlans({ ...line, here, now, removed, takeRemoved: (logins) => fromOwn(logins, []), ...(log ? { log } : {}) });
  const pcs: OtherPcs & Pick<PlanOffers, 'answer'> = {
    open: () => offers.open(),
    refresh: async () => { await Promise.all([offers.refresh(), offers.forCeo() ? own.refresh() : undefined]); },
    list: () => {
      if (!offers.forCeo()) return [];
      // Adoption shows the first match. Local sign-in works even when the company cannot reach the other PC.
      const company = offers.list();
      return [...company.filter((p) => p.on), ...own.list(), ...company.filter((p) => !p.on)];
    },
    use: (offer, everyone) => offers.use(offer, everyone),
    notMine: () => offers.notMine(),
    answer: (device, mine) => offers.answer(device, mine),
    tellRemoved: async () => { await Promise.all([offers.tellRemoved(), own.tellRemoved()]); },
  };
  return { offers, own, pcs };
}

/** Joins this company's accounts to the person's other PCs. Nothing where the accounts know none (a test's). */
export function joinOtherPcs(s: RuntimeServices, way: Pick<PlanOffersDeps, 'here' | 'device' | 'mesh'>): ReturnType<typeof otherPcs> | undefined {
  const { accounts } = s;
  if (!accounts.setOtherPcs) return undefined;
  const now = () => s.clock.now();
  const ways = otherPcs({
    ...way, now, log: s.log,
    own: () => accounts.ownOffers?.() ?? Promise.resolve([]),
    use: (key, everyone) => accounts.useFound?.(key, everyone) ?? Promise.reject(new WorkforceError('unavailable', 'Plans cannot be used on that PC.')),
    removed: () => accounts.removedPlans?.() ?? [], removedRows: () => accounts.removedRows?.() ?? [],
    takeRemoved: (logins, rows) => accounts.takeRemoved?.(logins, rows) ?? Promise.resolve(false),
  }, {
    own: ownDevices(s), timers: realTimers,
    offered: () => personOffers(way.here(), s.paths.accounts, accounts.removedPlans?.() ?? [], (provider) => accounts.defaultRemoved?.(provider)),
  });
  accounts.setOtherPcs(ways.pcs);
  return ways;
}
