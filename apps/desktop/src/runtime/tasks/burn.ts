// Build list 8-L11 ("burn the expiring plan"): the router already takes the plan whose week resets first
// (shared/model/account-order.ts weeklyReset); what was missing is work for it. Each pass (tasks/ownership.ts start, every
// BURN_PASS_MS) looks for a plan whose weekly window resets within BURN_AHEAD_MS with at least BURN_LEFT_PCT left – quota
// that is lost at the reset – and, when work is queued for later (open agent tasks whose time lies ahead), wakes the
// personal manager once per plan and reset with that list, to bring some forward or leave it.
// Owns: that offer. Never: moves a task's time or starts work itself; spends extra usage (a plan on extra usage is skipped).

import type { Account } from '../../shared/model/providers.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { isCooling } from '../../shared/model/account-order.ts';
import { extraUsageAllowed, weeklyWindow } from '../../shared/model/plan-quota.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import type { RuntimeServices } from '../contracts.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { KvRepo } from '../store/kv.ts';
import { responsibleManager } from './owners.ts';
import { tell } from './tell.ts';

export const BURN_AHEAD_MS = 12 * 3_600_000;
export const BURN_LEFT_PCT = 30;
export const BURN_PASS_MS = 3_600_000;
const BURN_NS = 'plan_burn'; // per account: the weekly reset it already offered work for
const OFFERED = 6;

export type BurnDeps = Pick<RuntimeServices, 'db' | 'clock' | 'org' | 'wakes' | 'bus'> & Partial<Pick<RuntimeServices, 'accounts' | 'log' | 'devices' | 'host'>>;

/** Plans whose week ends soon with quota left that would be lost, soonest reset first. */
export function expiringPlans(accounts: readonly Account[], now: number): Array<{ account: Account; left: number; resetsAt: number }> {
  const out: Array<{ account: Account; left: number; resetsAt: number }> = [];
  for (const account of accounts) {
    if (accountCharge(account) !== 'plan' || extraUsageAllowed(account) || !isUsableState(account) || isCooling(account, now)) continue;
    const week = weeklyWindow(account.limits, now);
    if (week?.resetsAt === undefined || week.resetsAt <= now || week.resetsAt - now > BURN_AHEAD_MS) continue;
    const left = Math.max(0, 100 - week.usedPercent);
    if (left >= BURN_LEFT_PCT) out.push({ account, left, resetsAt: week.resetsAt });
  }
  return out.sort((a, b) => a.resetsAt - b.resetsAt);
}

/** One pass; returns how many plans it offered work for. */
export function burnPass(s: BurnDeps, now = s.clock.now()): number {
  try {
    const plans = expiringPlans(s.accounts?.list() ?? [], now);
    if (!plans.length) return 0;
    const manager = responsibleManager(s.org);
    if (!manager || homeElsewhere(s, manager.id)) return 0; // the manager's own PC offers it, once
    const kv = new KvRepo(s.db);
    const fresh = plans.filter(({ account, resetsAt }) => kv.get<number>(BURN_NS, account.id) !== resetsAt);
    if (!fresh.length) return 0;
    const queued = s.db.all<{ id: string; title: string; created_by: string; at: number }>(
      `SELECT id, title, created_by, at FROM tasks WHERE status = 'open' AND assignee_kind = 'agent' AND at IS NOT NULL AND at > ? ORDER BY at LIMIT ${OFFERED}`, [now]);
    if (!queued.length) return 0; // nothing waits for later: the plan's quota serves the work that runs now
    for (const { account, resetsAt } of fresh) kv.set(BURN_NS, account.id, resetsAt, now);
    const hours = (ms: number) => Math.max(1, Math.round((ms - now) / 3_600_000));
    const which = fresh.map(({ account, left, resetsAt }) => `${account.label} (${left} % left, resets in ${hours(resetsAt)} h)`).join(', ');
    const list = queued.map((task) => `${saidTitle(task.created_by, task.title, 60)} (planned in ${hours(task.at)} h)`).join('; ');
    tell(s, manager.id, {
      reason: 'event', key: 'plan-burn',
      note: `The weekly quota of ${which} is lost at its reset. Work planned for later could use it now: ${list}. I bring forward what fits (tasks.update at: "") and leave the rest.`,
    });
    return fresh.length;
  } catch (error) {
    s.log?.warn('burn pass failed', { error: String(error) });
    return 0;
  }
}
