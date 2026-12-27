// The model runtime helper calls run on when Settings name none (SYSTEM agent: subject lines, decisions, checks): the newest
// "Luna" a Codex plan login with quota left lists, else the cheapest model that runs and writes an answer - a plan or a local one before a key.
// Owns: that choice. Never: routes a turn.

import type { RuntimeServices } from '../contracts.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import { servesUse } from '../../shared/model/models-uses.ts';
import { headroom } from '../accounts/candidates.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { defaultPolicy, excludes } from './policies.ts';
import { modelAccess, runnableEntries, tierRank, type PoolEntry } from './pool.ts';

/** A plan with less quota left than this (percent) is kept for agent work. */
export const HELPER_MIN_HEADROOM = 20;

/** Codex plan logins that may serve helper calls now (not an API-key login, quota left). */
export function helperPlans(s: Pick<RuntimeServices, 'accounts' | 'clock'>): Set<string> {
  const now = s.clock.now();
  let accounts;
  try { accounts = s.accounts.candidates('codex'); } catch { return new Set(); }
  return new Set(accounts.filter((account) => account.provider === 'codex' && accountCharge(account) === 'plan'
    && (headroom(account, now) ?? 100) >= HELPER_MIN_HEADROOM).map((account) => account.id));
}

const byCost = (a: ModelInfo, b: ModelInfo) => tierRank(a.tier) - tierRank(b.tier) || (a.relCost ?? 1) - (b.relCost ?? 1) || a.id.localeCompare(b.id);

/** The pick among runnable entries: an embedding model is the cheapest of a key or a local server, but writes no answer (8.1.39). */
export function smallModel(s: Pick<RuntimeServices, 'accounts' | 'clock'>, runnable: readonly PoolEntry[]): PoolEntry | undefined {
  const entries = runnable.filter(({ model }) => servesUse(model, 'decision'));
  const plans = helperPlans(s);
  const luna = entries.filter((entry) => entry.model.provider === 'codex' && /luna/i.test(entry.model.model) && entry.accounts.some((account) => plans.has(account.id)))
    .sort((a, b) => b.model.model.localeCompare(a.model.model, 'en', { numeric: true }))[0];
  if (luna) return { model: luna.model, accounts: luna.accounts.filter((account) => plans.has(account.id)) };
  const paid = (entry: PoolEntry) => Number(entry.accounts.every((account) => accountCharge(account) === 'paid'));
  return entries.sort((a, b) => paid(a) - paid(b) || byCost(a.model, b.model))[0];
}

/** What helper calls run on now, for the facts line (context/setup-facts.ts) and anyone who only asks. */
export function helperModel(s: RuntimeServices): { model: ModelInfo; accountId?: string } | undefined {
  try {
    const access = modelAccess(s, new Set(), 'decision');
    const out = defaultPolicy(s)?.avoid ?? [];
    const pick = smallModel(s, runnableEntries(s.catalog.list().filter((model) => !excludes(out, model)), access.autoFor));
    return pick ? { model: pick.model, accountId: pick.accounts[0].id } : undefined;
  } catch { return undefined; }
}
