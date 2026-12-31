// 29.12.2026 (a person's ask: a plan not under a share of its week): the share of a plan's week that stays for the person
// (Account.reservePercent, Settings › Models › Details "Keep in reserve"). Agents stop using the plan there and take other
// plans; live calls count against the same week, so they stop at it too. Where a plan carries live calls (Codex), agents
// already stop RESERVE_MARGIN points above it, or their work would use up the person's voice. The person's dictation goes
// on into the reserve – hearing it again takes a little of the week – until the week is used up. A turn or call that runs
// is not cut, so the last ones can go a little below the share.
// Owns: which plans can keep a reserve and when it holds one back. Never: reads the clock or changes an account.

import { accountCharge } from './charge.ts';
import { hasPools, monthlyPlan, quotaResetAt, windowPool } from './plan-quota.ts';
import { readsUsage } from './plan-roles.ts';
import type { Account, AccountLimits } from './providers.ts';

/** Who wants the plan: agents' own work, a live call of the person's, or the person's own dictation. */
export type PlanUse = 'agents' | 'calls' | 'dictation';

/** How far above the reserve agents stop on a plan that also carries live calls, in points of the week. */
export const RESERVE_MARGIN = 10;
export const RESERVE_MAX = 80;

/** A plan login whose share left can be read: only there a reserve means something. */
export function canReserve(account: Account): boolean {
  return account.auth === 'cli' && readsUsage(account.provider) && accountCharge(account) === 'plan';
}

/** The share left at which `use` stops on this plan (0: only once the week is used up); undefined: it keeps no reserve. */
export function reserveOf(account: Account, use: PlanUse = 'agents'): number | undefined {
  if (!account.reservePercent || !canReserve(account)) return undefined;
  if (use === 'dictation') return 0;
  return account.reservePercent + (use === 'agents' && account.provider === 'codex' ? RESERVE_MARGIN : 0);
}

/** The windows a reserve counts: the week (each pool's own), or the month of a plan that counts by the month alone. */
function isLong(name: string, limits: AccountLimits): boolean {
  if (monthlyPlan(limits)) return name === 'monthly';
  return name === 'weekly' || (hasPools(limits) && name.startsWith('weekly') && windowPool(name) !== undefined);
}

/** Until when the reserve holds `use` of `model` back: the reset of the week (or month); undefined: there is more left than it. */
export function reserveUntil(account: Account, now: number, model?: string, use: PlanUse = 'agents'): number | undefined {
  const keep = reserveOf(account, use);
  const limits = account.limits;
  if (keep === undefined || !limits) return undefined;
  // a long window down to the reserve counts as used up, so pools and expired readings follow the one rule
  const windows = limits.windows.map((one) => ({ ...one, usedPercent: isLong(one.name, limits) && one.usedPercent >= 100 - keep ? 100 : 0 }));
  return quotaResetAt({ ...limits, windows }, now, model);
}
