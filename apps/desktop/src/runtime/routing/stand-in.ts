// Which model stands in while the chosen one cannot run (22.12.2026, 2.1.112: whoever writes to an agent gets an answer
// now, from a model that can run). Taken in this order:
//   able    at least `floor` strong, and on a plan (or free) rather than on a key billed per use – a weaker one or a key
//           only when nothing better can run;
//   steady  the one the live session is already on, so an agent does not change its model from turn to turn;
//   lead    whoever leads gets the strongest (tier, then smarts);
//   others  a clever one that is good value: the cheapest within NEAR points of the best that is not above the chosen model.
// Owns: that pick, and whether the live session's model only stood in. Never: asks whether the chosen model can run, or who
// is allowed (router.ts does).

import type { RuntimeServices } from '../contracts.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { modelKey } from '../../shared/model/family.ts';
import { newestOnly, tierRank, type PoolEntry } from './pool.ts';

/** Points of overall score a cheaper model may lie behind and still count as about as clever (Sonnet to Opus: 6, Terra to Sol: 5). */
const NEAR = 10;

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
  /** The chosen model's own smarts, when known. */
  smarts?: number;
  /** The agent leads others. */
  lead: boolean;
  /** modelKey of the model its live session is on. */
  on?: string;
  now: number;
  pays(entry: PoolEntry): boolean;
}

/** How far an entry is from a full stand-in; 0 = strong enough and on a plan. */
export const lacking = (entry: PoolEntry, wish: Pick<StandInFor, 'floor' | 'pays'>): number =>
  (tierRank(entry.model.tier) < wish.floor ? 2 : 0) + (wish.pays(entry) ? 1 : 0);

export function pickStandIn(entries: readonly PoolEntry[], wish: StandInFor): PoolEntry | undefined {
  const least = Math.min(...entries.map((entry) => lacking(entry, wish)));
  const pool = entries.filter((entry) => lacking(entry, wish) === least);
  const same = pool.filter((entry) => modelKey(entry.model) === wish.on);
  const list = same.length ? same : newestOnly(pool);
  const best = Math.max(...list.map((entry) => smartsOf(entry.model)));
  const enough = Math.min(best, wish.smarts !== undefined && wish.smarts >= 0 ? wish.smarts : best) - NEAR;
  const seat = (a: PoolEntry, b: PoolEntry) => compareAccounts(a.accounts[0], b.accounts[0], wish.now) || a.model.id.localeCompare(b.model.id);
  const strongest = (a: PoolEntry, b: PoolEntry) => tierRank(b.model.tier) - tierRank(a.model.tier) || smartsOf(b.model) - smartsOf(a.model);
  const value = (a: PoolEntry, b: PoolEntry) => (a.model.relCost ?? 1) - (b.model.relCost ?? 1) || smartsOf(b.model) - smartsOf(a.model);
  return list.filter((entry) => wish.lead || smartsOf(entry.model) >= enough).sort((a, b) => (wish.lead ? strongest(a, b) : value(a, b)) || seat(a, b))[0];
}
