// The candidate pool of one route (router.ts; model-list.ts and context/setup-facts.ts also read the available entries): stage-wise hard filters – connected
// and not excluded → capability needs → not "never" for the category → inside the agent's policy band –, the mode's
// minimum tier as a preference (models below it only when none at or above it is connected), the accounts that can
// run each model now (its provider and listed accounts, healthy for that model – accounts.candidates gets it –, not
// excluded), and, while Settings do not allow paid use, only those that cost nothing beyond a plan – 30.11.2026 (feedback
// 3EF84743): the hard lock of accounts/paid-lock.ts, until then a spill-over that ran a paying key once nothing else was
// left. A key holding a plan's monthly API credits (B-083 Account.credits) is no pay-per-use key: it competes like a plan,
// and accounts.candidates (accounts/candidates.ts) lists it before the same model's paying keys, whatever their priority.
// 09.12.2026 (task 3.4.47): a credits key marked prepaid-only serves under the lock once no plan has included quota left
// (request-specific exhaustion proof, read once per pool from all accounts); `whole` keeps it out like every credits key.
// Last, the newest version of each model family (models/family.ts) stands for the older ones that can run now (owner
// 14.11.2026: "Warum Fabel Fünf. Eins … 5.2"): an older version leaves the entries while a newer one of its family is in
// them, and entryFor maps an older version to it. This is for automatic picks: a pin of the older version still runs it
// (unusable is unchanged), and so does a model named for a turn or a part (router.ts, 08.12.2026).
// 17.11.2026 (the model settles): `runs` answers whether one model can run this turn at all – usable, inside the band, with an
// account under the same rule –, whatever its tier or version: the model a live session is on stays while it can.
// `whole` is the same pool as if every enabled account were healthy and nothing excluded (a used-up plan included, paying
// keys still not while paid use is off): what Auto would choose when everything runs, so a choice made only because a model
// cannot run now is known as a stand-in (router.ts).
// 11.12.2026 (task 3.1.217: a free Gemini key for images only): what Auto picks from – `entries`, `whole` and the prompt
// shortlist – leaves out an account whose settings.json entry declares uses for its models unless the model declares this
// route's use (work for agents, decision for runtime helper calls; provider-entries.ts servesAuto, as for media and
// realtime voice). A model chosen on purpose – a pin, the Settings use, a model named for a turn – runs it all the same.
// Owns: these filters, their order and why a single model is unusable (for pins).
// Never: scores or picks a model, reads the policy itself, or changes state.

import type { RouteRequest, RuntimeServices } from '../contracts.ts';
import { servesModel, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import type { EffectivePolicy } from './policies.ts';
import { NEVER, strengthOf, tierRank, unmetNeed, withinTiers, type Tier } from './score.ts';
import { compareVersions, familyOf } from '../models/family.ts';
import { paidAllowed, paidCause, type PaidCause } from '../accounts/paid-lock.ts';
import { servesAuto, type ProviderEntries } from '../../shared/model/provider-entries.ts';
import type { ModelUse } from '../../shared/model/models-uses.ts';

export interface PoolInput {
  s: RuntimeServices;
  models: readonly ModelInfo[];
  category: string;
  policy: Pick<EffectivePolicy, 'floorTier' | 'ceilingTier' | 'avoid'>;
  needs?: RouteRequest['needs'];
  minTier?: Tier | 'any';
  /** Model and account ids that just failed. */
  exclude?: ReadonlySet<string>;
  /** Positive proof from the complete, scoped catalog for this route. */
  plansExhausted?: () => boolean;
  /** The use Auto serves: agents' work (default) or runtime helper calls' decisions (servesAuto). */
  use?: Extract<ModelUse, 'work' | 'decision'>;
  /** RouteRequest.alsoUse: models named for it serve too. */
  alsoUse?: ModelUse;
}

export interface PoolEntry { model: ModelInfo; accounts: Account[] }

export interface Pool {
  /** The filter stages, so the error can say which one left nothing (unfit.ts nothingFits). */
  connected: ModelInfo[];
  capable: ModelInfo[];
  tiered: ModelInfo[];
  suitable: ModelInfo[];
  bounded: ModelInfo[];
  /** Runnable models with their accounts, each family at its newest version among them. */
  entries: PoolEntry[];
  /** The entries as they would be with every enabled account healthy and no model or account excluded. */
  whole(): PoolEntry[];
  /** The entry that runs for a model: its own, else the newest version of its family among the entries. */
  entryFor(model: ModelInfo): PoolEntry | undefined;
  accountsFor(model: ModelInfo): Account[];
  /** The accounts that could run the model now but would cost money while paid use is off, each with why (accounts/paid-lock.ts). */
  lockedFor(model: ModelInfo): Array<{ account: Account; cause: PaidCause }>;
  /** The model with the accounts that run it this turn, whatever its tier or version; undefined = it cannot run now. */
  runs(model: ModelInfo): PoolEntry | undefined;
  /** Why the model cannot run at all: 'unavailable', an unmet need or 'never'; undefined = it can. */
  unusable(model: ModelInfo): string | undefined;
  inBand(model: ModelInfo): boolean;
}

/** The accounts that can run `model` now: its engine's healthy, enabled candidates (accounts.candidates) of its provider and – when the catalog names them – its own. */
export function runnableAccounts(s: Pick<RuntimeServices, 'accounts'>, model: ModelInfo): Account[] {
  try {
    return s.accounts.candidates(model.engine, model.model)
      .filter((account) => account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id)));
  } catch { return []; }
}

/** Read availability and the paid-use lock once per model. The same account rules apply to picking a
 * route (including splits), the prompt shortlist, and the comparison tool's diagnostics. */
export function modelAccess(s: RuntimeServices, exclude: ReadonlySet<string> = new Set(), plansExhausted?: () => boolean, use: ModelUse = 'work', alsoUse?: ModelUse) {
  const allowPaid = paidAllowed(s.settings);
  const now = s.clock.now();
  let plans: boolean | undefined; // 3.4.47: read once, only when a prepaid-only credits key asks
  const plansNow = () => (plans ??= !(plansExhausted?.() ?? false));
  const cost = (model: ModelInfo, account: Account) => (allowPaid ? undefined : paidCause(account, now, model.model, account.prepaidOnly ? plansNow() : true));
  const memo = new Map<string, Account[]>();
  const healthy = (model: ModelInfo): Account[] => {
    let list = memo.get(model.id);
    if (!list) {
      list = model.available && !exclude.has(model.id)
        ? runnableAccounts(s, model).filter((account) => !exclude.has(account.id)) : [];
      memo.set(model.id, list);
    }
    return list;
  };
  const accountsFor = (model: ModelInfo): Account[] => healthy(model).filter((account) => !cost(model, account));
  const lockedFor = (model: ModelInfo) => healthy(model).flatMap((account) => { const cause = cost(model, account); return cause ? [{ account, cause }] : []; });
  const entries = providerEntries(s);
  const serves = (model: ModelInfo, account: Account) => servesAuto(account, entries, use, model.model) || (alsoUse !== undefined && servesAuto(account, entries, alsoUse, model.model));
  /** What Auto may pick: accountsFor without an account whose entry keeps this model to other uses. */
  const autoFor = (model: ModelInfo): Account[] => accountsFor(model).filter((account) => serves(model, account));
  return { healthy, accountsFor, autoFor, serves, lockedFor, allowPaid, now };
}

function providerEntries(s: Pick<RuntimeServices, 'settings'>): ProviderEntries | undefined {
  try { return s.settings.get().providers; } catch { return undefined; }
}

/**
 * 10.12.2026 (task 3.4.60): this rule as one answer for the person's pickers (RPC models.runnable) – the catalog ids that
 * can run now (`runs`) and those that only a pay-per-use key could run while paid use is off (`paid`: asking "billed per
 * use – allow?" opens them). Anything else cannot run now and is left out. No policy band: a model the person picks runs as picked.
 */
export function runnableNow(s: RuntimeServices): { runs: string[]; paid: string[] } {
  const access = modelAccess(s);
  const runs: string[] = [];
  const paid: string[] = [];
  for (const model of s.catalog.list()) {
    if (access.accountsFor(model).length) { runs.push(model.id); continue; }
    const locked = access.lockedFor(model);
    if (locked.length && locked.every((item) => item.cause === 'pay_per_use')) paid.push(model.id);
  }
  return { runs, paid };
}

/** Every model that can run now, each with its usable accounts – older versions too, since a model named runs as named. */
export function runnableEntries(models: readonly ModelInfo[], accountsFor: (model: ModelInfo) => Account[]): PoolEntry[] {
  return models.filter((model) => model.available).map((model) => ({ model, accounts: accountsFor(model) }))
    .filter((entry) => entry.accounts.length > 0);
}

/** One eligibility filter for agents' own model choices: the runnable ones, newest version per family. Keep same-version routes separate for scoring and fallback. */
export function availableEntries(models: readonly ModelInfo[], accountsFor: (model: ModelInfo) => Account[]): PoolEntry[] {
  return newestOnly(runnableEntries(models, accountsFor));
}

export function buildPool(input: PoolInput): Pool {
  const { s, category, policy, needs, minTier } = input;
  const exclude = input.exclude ?? new Set<string>();
  const { accountsFor, autoFor, serves, lockedFor, allowPaid, now } = modelAccess(s, exclude, input.plansExhausted, input.use, input.alsoUse);
  const structured = (model: ModelInfo) => { try { return s.engines.get(model.engine).caps.structured; } catch { return false; } };
  const inBand = (model: ModelInfo) => withinTiers(model.tier, policy.floorTier, policy.ceilingTier) && !policy.avoid.includes(model.id);
  const unusable = (model: ModelInfo): string | undefined => {
    if (!model.available || exclude.has(model.id)) return 'unavailable';
    const need = unmetNeed(model, needs, structured(model));
    if (need) return need;
    if (strengthOf(model, category) <= NEVER) return 'never';
    return undefined;
  };

  // Stage-wise filtering keeps the reason when nothing is left.
  const stages = (connected: ModelInfo[]) => {
    const capable = connected.filter((model) => !unmetNeed(model, needs, structured(model)));
    const tiered = preferTier(capable, minTier);
    const suitable = tiered.filter((model) => strengthOf(model, category) > NEVER);
    return { connected, capable, tiered, suitable, bounded: suitable.filter(inBand) };
  };
  const { connected, capable, tiered, suitable, bounded } = stages(input.models.filter((model) => model.available && !exclude.has(model.id)));
  const entries = preferToolEntries(availableEntries(bounded, autoFor));
  // a used-up plan counts here (it is healthy "as if"), so its readings do not lock it; a paying or unknown account still does
  const whole = () => preferToolEntries(availableEntries(stages(input.models.filter((model) => model.available)).bounded, (model) => s.accounts.list()
    .filter((account) => servesModel(account, model)
      && serves(model, account) && (allowPaid || (!account.credits && !['pay_per_use', 'unclassified'].includes(paidCause(account, now, model.model) ?? ''))))));
  const runs = (model: ModelInfo): PoolEntry | undefined => {
    if (unusable(model) || !inBand(model)) return undefined;
    const accounts = accountsFor(model);
    return accounts.length ? { model, accounts } : undefined;
  };
  const entryFor = (model: ModelInfo): PoolEntry | undefined => {
    const own = entries.find((entry) => entry.model.id === model.id);
    if (own) return own;
    const named = familyOf(model.model);
    const newer = entries.filter((entry) => {
      const { family, version } = familyOf(entry.model.model);
      return family === named.family && compareVersions(version, named.version) > 0;
    });
    return newer.find((entry) => entry.model.provider === model.provider) ?? newer[0];
  };
  return { connected, capable, tiered, suitable, bounded, entries, whole, entryFor, accountsFor, lockedFor, runs, unusable, inBand };
}

/**
 * The mode's minimum tier as a preference, never a refusal: the models at or above it while a connected one is among them,
 * else all of them (models.list follows the same rule, model-list.ts).
 */
export function preferTier<T extends Pick<ModelInfo, 'tier' | 'available'>>(models: readonly T[], minTier: Tier | 'any' | undefined): T[] {
  const atTier = models.filter((model) => !minTier || tierRank(model.tier) >= tierRank(minTier));
  return atTier.some((model) => model.available) ? atTier : [...models];
}

/**
 * 3.1.223 (Sara's first setup: a Manager on gemma3:1b): a model its server says cannot call tools (caps.tools false) is picked only when no runnable
 * model can – a preference like the tier, never a refusal. Applied to the runnable entries (after the accounts are known), so a tool-capable model
 * that is limited or cooling does not leave the no-tools model out. A server that does not say (caps.tools absent) counts as able.
 */
export function preferToolEntries<T extends { model: Pick<ModelInfo, 'caps'> }>(entries: readonly T[]): T[] {
  const able = entries.filter((entry) => entry.model.caps.tools !== false);
  return able.length ? able : [...entries];
}

/** The entries without a model whose family has a newer version among them (models/family.ts reads both from the id). */
export function newestOnly<T extends { model: ModelInfo }>(entries: readonly T[]): T[] {
  const top = new Map<string, number[]>();
  for (const { model } of entries) {
    const { family, version } = familyOf(model.model);
    const best = top.get(family);
    if (!best || compareVersions(version, best) > 0) top.set(family, version);
  }
  return entries.filter(({ model }) => {
    const { family, version } = familyOf(model.model);
    return compareVersions(version, top.get(family)!) === 0;
  });
}
