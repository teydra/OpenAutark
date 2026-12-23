// Which model stands in while the chosen one cannot run (22.12.2026, 2.1.112: whoever writes to an agent gets an answer
// now, from a model that can run). One rule for every agent's own work (2.1.172, Stanislaus: intelligence first, then "not
// the very most expensive if there is something a bit cheaper that is minimally weaker"). Taken in this order:
//   able     at least `floor` strong, and on a plan (or free) rather than on a key billed per use – a weaker one or a key
//            only when nothing better can run;
//   near     about as strong as the chosen model: at most NEAR points behind it on every scale known for both (smarts, and
//            the model table's benchmarks);
//   steady   of those the one the live session is already on, so an agent does not change its model from turn to turn;
//   value    else the cheapest of those;
//   closest  none is near: the one least behind, whatever it costs – never a weak one because it is cheap.
// A part that names a cheap model runs on that model (router.ts); this rule is only for a model that cannot run.
// Owns: that pick, and whether the live session's model only stood in. Never: asks whether the chosen model can run, or who
// is allowed (router.ts does).

import type { RuntimeServices, Strength } from '../contracts.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { modelKey } from '../../shared/model/family.ts';
import { newestOnly, tierRank, type PoolEntry } from './pool.ts';

/** Points a model may lie behind the chosen one and still count as about as strong (the feed of 08.12.2026, behind Opus 5.6:
 *  Astra 6.3 and Fable 5.2 within it; Sonnet 5.5 6, Sol 6.2 6.6 and Terra 6.1 9.6 are not). */
const NEAR = 3;

export const smartsOf = (model: Pick<ModelInfo, 'smarts' | 'scores'>): number => model.smarts ?? model.scores?.overall ?? -1;

/** How many of the agent's own turns are looked through for the last one on a model. */
const TURNS = 20;

/** The agent's last own turn on `model` only stood in for another: with nothing chosen it does not stay there, it goes back to the
 *  best. The turns of its parts do not count: one split starts more of them than are looked through. */
export function stoodIn(s: Pick<RuntimeServices, 'runs'>, agentId: string, model: Pick<ModelInfo, 'model'>): boolean {
  const same = (id: string | undefined) => id?.slice(id.indexOf(':') + 1) === model.model; // over any connection
  try {
    const own = s.runs.listTopLevel?.(agentId, TURNS) ?? s.runs.list(agentId, TURNS).filter((run) => !run.splitId);
    return own.find((run) => run.status === 'done' && same(run.model))?.route?.standIn === true;
  } catch { return false; }
}

export interface StandInFor {
  /** Tier rank a stand-in should have at least. */
  floor: number;
  /** How strong the chosen model is; nothing known about it: the strongest that can run set the mark. */
  like: Strength;
  /** How strong a model is. */
  strength(model: ModelInfo): Strength;
  /** modelKey of the model its live session is on. */
  on?: string;
  now: number;
  pays(entry: PoolEntry): boolean;
}

const SCALES = ['smarts', 'overall'] as const;

/** Points `model` lies behind `like`, on the scale where it lies furthest behind (below 0: stronger on all); Infinity without a scale both have. */
export function behind(model: Strength, like: Strength): number {
  const gaps = SCALES.flatMap((scale) => (model[scale] === undefined || like[scale] === undefined ? [] : [like[scale] - model[scale]]));
  return gaps.length ? Math.max(...gaps) : Infinity;
}

const known = (strength: Strength): boolean => SCALES.some((scale) => strength[scale] !== undefined);

/** Whether `model` is about as strong as the chosen one (true while nothing is known about that one). */
export const near = (model: ModelInfo, wish: Pick<StandInFor, 'like' | 'strength'>): boolean =>
  !known(wish.like) || behind(wish.strength(model), wish.like) <= NEAR;

/** How far an entry is from a full stand-in; 0 = strong enough and on a plan. */
export const lacking = (entry: PoolEntry, wish: Pick<StandInFor, 'floor' | 'pays'>): number =>
  (tierRank(entry.model.tier) < wish.floor ? 2 : 0) + (wish.pays(entry) ? 1 : 0);

/** The best value on each scale among `entries`. */
function strongestOf(entries: readonly PoolEntry[], wish: StandInFor): Strength {
  const best: Strength = {};
  for (const entry of entries) {
    const has = wish.strength(entry.model);
    for (const scale of SCALES) if (has[scale] !== undefined) best[scale] = Math.max(best[scale] ?? -Infinity, has[scale]);
  }
  return best;
}

export function pickStandIn(entries: readonly PoolEntry[], wish: StandInFor): PoolEntry | undefined {
  const least = Math.min(...entries.map((entry) => lacking(entry, wish)));
  const pool = entries.filter((entry) => lacking(entry, wish) === least);
  const like = known(wish.like) ? wish.like : strongestOf(pool, wish);
  const gap = new Map(pool.map((entry) => [entry, behind(wish.strength(entry.model), like)]));
  const close = pool.filter((entry) => gap.get(entry)! <= NEAR);
  const same = close.filter((entry) => modelKey(entry.model) === wish.on);
  const cost = (a: PoolEntry, b: PoolEntry) => (a.model.relCost ?? 1) - (b.model.relCost ?? 1);
  const strong = (a: PoolEntry, b: PoolEntry) => { const x = gap.get(a)!, y = gap.get(b)!; return x === y ? 0 : x - y; }; // Infinity - Infinity is no order
  const seat = (a: PoolEntry, b: PoolEntry) => compareAccounts(a.accounts[0], b.accounts[0], wish.now) || a.model.id.localeCompare(b.model.id);
  const list = same.length ? same : newestOnly(close.length ? close : pool);
  return [...list].sort((a, b) => (close.length ? cost(a, b) || strong(a, b) : strong(a, b) || cost(a, b)) || seat(a, b))[0];
}
