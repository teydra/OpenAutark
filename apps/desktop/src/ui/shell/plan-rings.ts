// The plans of the phone's top row, as numbers (shell/PlanRings.tsx draws them). A plan's turn is its place among its
// provider's plans – the one in use first, then in the router's order (UsageSummary.rank, runtime/accounts/monitor.ts).
// What a plan shows is what is left before it stops: the smaller of its 5-hour and its weekly share, with that limit's
// reset. Unknown or a passed reset is no number, never a full or an empty one.
// 28.12.2026: the closed icon has one line, the plan used first (planNow); the arcs of all plans in one circle could not be read.
// Owns: the turns, the shares and which plan the icon shows. Never: draws, reads a store or names a colour.

import type { UsageSummary } from '../../shared/model/providers.ts';
import { fiveHourOf, shortWait } from '../lib/limits.ts';

export interface PlanTurn { entry: UsageSummary; turn: number; left?: number; resetsAt?: number }

interface Share { left: number; resetsAt?: number }

function leftNow(entry: UsageSummary, now: number): Share | undefined {
  const { weeklyRemainingPercent: week, weeklyResetsAt } = entry;
  const shares: Share[] = [];
  if (week !== undefined && (weeklyResetsAt === undefined || weeklyResetsAt > now)) {
    shares.push({ left: Math.max(0, Math.min(100, Math.round(week))), ...(weeklyResetsAt === undefined ? {} : { resetsAt: weeklyResetsAt }) });
  }
  const five = fiveHourOf(entry.limits, now);
  if (five && Number.isFinite(five.left)) shares.push({ left: five.left!, ...(five.resetsAt === undefined ? {} : { resetsAt: five.resetsAt }) });
  const left = Math.min(...shares.map((share) => share.left));
  // on a tie the later reset: the plan is not back before it. With nothing left, one unknown reset leaves the time unknown.
  const open = left ? -Infinity : Infinity;
  const resets = shares.filter((share) => share.left === left).map((share) => share.resetsAt ?? open);
  const last = Math.max(...resets);
  return shares.length ? { left, ...(Number.isFinite(last) ? { resetsAt: last } : {}) } : undefined;
}

/** The plans with a reading (as the rail shows them), the first turns first. */
export function planTurns(list: readonly UsageSummary[], now: number): PlanTurn[] {
  const read = list.filter((entry) => entry.weeklyRemainingPercent !== undefined || entry.limits?.windows.length);
  const taken = new Map<string, number>();
  return [...read]
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.rank ?? 0) - (b.rank ?? 0))
    .map((entry) => {
      const turn = taken.get(entry.provider) ?? 0;
      taken.set(entry.provider, turn + 1);
      return { entry, turn, ...leftNow(entry, now) };
    })
    .sort((a, b) => a.turn - b.turn);
}

const HOUR = 3_600_000;
/** The time to a reset in one unit, rounded, as the bubble has room for: "42m", "2h", "6d". */
export function waitInOne(resetsAt: number, now: number): string | undefined {
  const hours = Math.round((resetsAt - now) / HOUR);
  if (resetsAt - now < HOUR) return shortWait(resetsAt, now);
  return hours < 24 ? `${hours}h` : `${Math.round((resetsAt - now) / (24 * HOUR))}d`;
}

/** The one plan the closed icon shows: the first in use whose share is known, else the first in turn. */
export const planNow = (plans: readonly PlanTurn[]): PlanTurn | undefined =>
  plans.find((plan) => plan.entry.active && plan.left !== undefined) ?? plans[0];
