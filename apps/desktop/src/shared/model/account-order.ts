// The one order in which routing takes a provider's accounts, and the health rules behind it – shared so Settings ›
// Models shows the accounts exactly as the router ranks them (owner 06.12.2026: "Plans in current use should be on top").
// Health: state, cooling and used-up limit windows (a window at 100 % with a future reset counts as cooling until then;
// model windows such as weekly-opus only for matching models; a plan whose owner switched on its extra usage –
// Account.extraUsage – is not held by a used-up window, only by cooling, and ranks behind every plan with quota left,
// like a paying key). Order (compareAccounts): plans and free ones first, then keys holding a plan's API credits, then
// accounts that pay per use (charge.ts accountCharge 'paid'), whatever their priority; then the plan whose current
// weekly reading resets first – `weeklyReset`, its quota left by then is lost (owner 09.11.2026) –, then priority, then
// the largest remaining share of the windows that apply.
// accountOrder: the list a person sees – the usable accounts in that order, then the ones that wait (paused, used up,
// signed out), then the switched-off ones.
// Owns: these rules. Never: touches the DB or the clock (callers pass `now`); runtime/accounts/candidates.ts picks the
// engine's candidates with them.

import type { Account, LimitWindow } from './providers.ts';
import { extraUsageAllowed, quotaResetAt, weeklyWindow, windowApplies } from './plan-quota.ts';
import { reserveUntil, type PlanUse } from './plan-reserve.ts';
import { isUsableState } from './plan-roles.ts';
import { accountCharge } from './charge.ts';

export function isCooling(account: Account, now: number): boolean {
  return account.coolingUntil !== undefined && account.coolingUntil > now;
}

/** Current readings that limit a turn on `model` (expired readings are unknown, not 0 %). */
export function applicableWindows(account: Account, now: number, model?: string): LimitWindow[] {
  return (account.limits?.windows ?? []).filter((reading) => (reading.resetsAt === undefined || reading.resetsAt > now) && windowApplies(reading.name, model, account.limits));
}

/** The account's turn on `model` runs on extra usage now: a plan allowed to, with a used-up window that applies. */
export function inOverage(account: Account, now: number, model?: string): boolean {
  return extraUsageAllowed(account) && quotaResetAt(account.limits, now, model) !== undefined;
}

/** When the account can run `model` again (cooling, a used-up window or – extra usage or not – the share its owner keeps,
 *  plan-reserve.ts); undefined = now. */
export function blockedUntil(account: Account, now: number, model?: string, use: PlanUse = 'agents'): number | undefined {
  const cooling = isCooling(account, now) ? account.coolingUntil : undefined;
  const reset = extraUsageAllowed(account) ? undefined : quotaResetAt(account.limits, now, model);
  const holds = [cooling, reset, reserveUntil(account, now, model, use)].filter((at) => at !== undefined);
  return holds.length ? Math.max(...holds) : undefined;
}

export function isHealthy(account: Account, now: number, model?: string, use?: PlanUse): boolean {
  // 'cooling' with an expired coolingUntil is healthy again; 'unknown' = not yet checked (try it).
  return isUsableState(account) && blockedUntil(account, now, model, use) === undefined;
}

/** Smallest remaining percent of the windows that apply (5h, weekly, the model's own window); undefined when unknown. */
export function headroom(account: Account, now: number, model?: string): number | undefined {
  const windows = applicableWindows(account, now, model);
  return windows.length ? Math.max(0, 100 - Math.max(...windows.map((reading) => reading.usedPercent))) : undefined;
}

/**
 * When a plan's current weekly reading resets. Infinity for keys, local runtimes and plans without a current weekly
 * reading (never read, or the reading's reset has passed and the monitor has not read the new week yet): those rank
 * behind, by priority.
 */
export function weeklyReset(account: Account, now: number): number {
  if (accountCharge(account) !== 'plan') return Infinity; // a key paying per use or a local runtime has no week to lose
  return weeklyWindow(account.limits, now)?.resetsAt ?? Infinity;
}

/** The router's comparator for usable accounts (see the header); negative = `a` runs first. */
export function compareAccounts(a: Account, b: Account, now: number, model?: string): number {
  // plans, then plan API credits, then paying keys; a plan running on its extra usage counts as paying
  const level = (account: Account) => (accountCharge(account) === 'paid' || inOverage(account, now, model) ? 2 : account.credits ? 1 : 0);
  const paid = level(a) - level(b);
  if (paid) return paid;
  const ra = weeklyReset(a, now); // the plan whose week resets first goes first
  const rb = weeklyReset(b, now);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (a.priority !== b.priority) return a.priority - b.priority;
  const ha = headroom(a, now, model) ?? 50; // unknown ranks in the middle
  const hb = headroom(b, now, model) ?? 50;
  if (ha !== hb) return hb - ha;
  if (a.state !== b.state) return a.state === 'ok' ? -1 : b.state === 'ok' ? 1 : 0;
  return a.createdAt - b.createdAt;
}

/** The accounts as the person sees them: usable ones in the router's order, then waiting ones, then switched-off ones. */
export function accountOrder(accounts: readonly Account[], now: number): Account[] {
  const usable = accounts.filter((account) => account.enabled && isHealthy(account, now)).sort((a, b) => compareAccounts(a, b, now));
  const rest = accounts.filter((account) => !usable.includes(account))
    .sort((a, b) => Number(!a.enabled) - Number(!b.enabled) || a.priority - b.priority || a.createdAt - b.createdAt);
  return [...usable, ...rest];
}
