// Which accounts can run a model now: connected, healthy (accounts.candidates), of its provider and - when the catalog
// names them - its own, and, while Settings do not allow paid use, only plans within their quota, free ones and the keys
// a person entered (accounts/paid-lock.ts workCause). The one rule for a turn (router.ts), the pickers (RPC models.runnable), the prompt line and
// models.list. 11.12.2026: what is picked by itself leaves out an account kept to other uses (a free key for images only,
// provider-entries.ts servesAuto); 31.12.2026: only a choice that names that account's own model id runs on it all the same.
// Owns: these filters. Never: picks a model or changes state.

import type { RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { compareVersions, familyOf } from '../../shared/model/family.ts';
import { paidAllowed, paidCause, workCause, type PaidCause } from '../accounts/paid-lock.ts';
import { servesAuto, type ProviderEntries } from '../../shared/model/provider-entries.ts';
import type { ModelUse } from '../../shared/model/models-uses.ts';

export type Tier = ModelInfo['tier'];
const TIERS: Record<Tier, number> = { local: 0, small: 1, strong: 2, frontier: 3 };
export const tierRank = (tier: Tier | 'any' | undefined): number => (tier && tier !== 'any' ? TIERS[tier] : -1);

export interface PoolEntry { model: ModelInfo; accounts: Account[] }

/** The accounts that can run `model` now. */
export function runnableAccounts(s: Pick<RuntimeServices, 'accounts'>, model: ModelInfo): Account[] {
  try {
    return s.accounts.candidates(model.engine, model.model)
      .filter((account) => account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id)));
  } catch { return []; }
}

/** Availability and the paid-use lock, read once per model. `exclude`: model and account ids that just failed. */
export function modelAccess(s: Pick<RuntimeServices, 'accounts' | 'settings' | 'clock'>, exclude: ReadonlySet<string> = new Set(), use: ModelUse = 'work', alsoUse?: ModelUse) {
  const allowPaid = paidAllowed(s.settings);
  const now = s.clock.now();
  let entries: ProviderEntries | undefined;
  try { entries = s.settings.get().providers; } catch { entries = undefined; }
  const memo = new Map<string, Account[]>();
  const healthy = (model: ModelInfo): Account[] => {
    let list = memo.get(model.id);
    if (!list) {
      list = model.available && !exclude.has(model.id) ? runnableAccounts(s, model).filter((account) => !exclude.has(account.id)) : [];
      memo.set(model.id, list);
    }
    return list;
  };
  const cost = (model: ModelInfo, account: Account): PaidCause | undefined => (allowPaid ? undefined : workCause(account, now, model.model));
  /** A call there may be billed beyond a plan: what a plan can do instead goes first (router.ts, stand-in.ts). */
  const pays = (model: ModelInfo, account: Account): boolean => paidCause(account, now, model.model) !== undefined;
  const accountsFor = (model: ModelInfo): Account[] => healthy(model).filter((account) => !cost(model, account));
  const lockedFor = (model: ModelInfo) => healthy(model).flatMap((account) => { const cause = cost(model, account); return cause ? [{ account, cause }] : []; });
  const serves = (model: ModelInfo, account: Account) => servesAuto(account, entries, use, model.model) || (alsoUse !== undefined && servesAuto(account, entries, alsoUse, model.model));
  /** What may be picked by itself: accountsFor without an account that keeps this model to other uses. */
  const autoFor = (model: ModelInfo): Account[] => accountsFor(model).filter((account) => serves(model, account));
  return { healthy, accountsFor, autoFor, serves, lockedFor, pays, allowPaid, now };
}

/**
 * 10.12.2026 (task 3.4.60): for the person's pickers (RPC models.runnable) - the catalog ids that can run now (`runs`)
 * and those that only a login billed per use could run while paid use is off (`paid`: asking "billed per use - allow?" opens them).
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

/** Every model that can run now, each with its usable accounts. */
export function runnableEntries(models: readonly ModelInfo[], accountsFor: (model: ModelInfo) => Account[]): PoolEntry[] {
  return models.filter((model) => model.available).map((model) => ({ model, accounts: accountsFor(model) }))
    .filter((entry) => entry.accounts.length > 0);
}

/** The runnable ones, newest version per family. */
export function availableEntries(models: readonly ModelInfo[], accountsFor: (model: ModelInfo) => Account[]): PoolEntry[] {
  return newestOnly(runnableEntries(models, accountsFor));
}

/** The entries without a model whose family has a newer version among them (shared/model/family.ts reads both from the id). */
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
