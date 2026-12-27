// The phone header's plan rings, as numbers (shell/PlanRings.tsx draws them). Stanislaus 26.12.2026: the plans in use on
// the outer ring as arcs over each other, the largest share left underneath; the plans that take over when those are empty
// on the ring inside, and so on. A plan's turn is its place among its provider's plans – the one in use first, then in the
// router's order (UsageSummary.rank, runtime/accounts/monitor.ts). What an arc shows is what is left
// before the plan stops: the smaller of its 5-hour and its weekly share. Unknown or a passed reset is no number, never a
// full or an empty one.
// Owns: the turns, the arcs and their widths. Never: draws, reads a store or names a colour.

import type { UsageSummary } from '../../shared/model/providers.ts';
import { fiveHourOf } from '../lib/limits.ts';

export interface PlanTurn { entry: UsageSummary; turn: number; left?: number }

/** The rings from the outside in: radius and stroke width in a 30 px box. A plan whose turn has no ring is in the list alone. */
export const RINGS = [{ r: 13, width: 3.4 }, { r: 8.5, width: 2.8 }, { r: 4.25, width: 2.2 }] as const;

/** Arcs closer than this would hide the one underneath, so the upper one is drawn narrower and both colours show. */
const HIDES = 8;

function leftNow(entry: UsageSummary, now: number): number | undefined {
  const { weeklyRemainingPercent: week, weeklyResetsAt } = entry;
  const shares = [
    fiveHourOf(entry.limits, now)?.left,
    week === undefined || (weeklyResetsAt !== undefined && weeklyResetsAt <= now) ? undefined : Math.max(0, Math.min(100, Math.round(week))),
  ].filter((share): share is number => share !== undefined);
  return shares.length ? Math.min(...shares) : undefined;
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
      const left = leftNow(entry, now);
      return { entry, turn, ...(left === undefined ? {} : { left }) };
    })
    .sort((a, b) => a.turn - b.turn);
}

export interface Arc { plan: PlanTurn; left: number; width: number }

/** One entry per ring drawn, outside in: its arcs in painting order (the largest first, underneath). */
export function planArcs(plans: readonly PlanTurn[]): Arc[][] {
  return RINGS.map((ring, turn) => {
    const inTurn = plans.filter((plan) => plan.turn === turn);
    if (!inTurn.length) return undefined;
    const arcs: Arc[] = [];
    for (const plan of inTurn.filter((one) => one.left !== undefined).sort((a, b) => b.left! - a.left!)) {
      const under = arcs.at(-1);
      arcs.push({ plan, left: plan.left!, width: under && under.left - plan.left! < HIDES ? under.width * 0.6 : ring.width });
    }
    return arcs;
  }).filter((arcs): arcs is Arc[] => arcs !== undefined);
}
