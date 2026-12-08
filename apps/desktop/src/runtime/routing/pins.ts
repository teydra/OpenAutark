// Pin helpers of the router (moved out of router.ts unchanged, RT1): the reason texts of start models (B-083),
// the Settings use pin (Work for agents, Decisions for runtime helper calls – shared/model/models-uses.ts),
// why a pin is unusable, and how a named model is found (B-083 D5: one lookup for every place that names a model).
// 08.12.2026 (live: "Claude Fable 5.2" in agents.split took the catalog's first copy, the pay-per-use anthropic: key, and
// both parts fell back while paid use was off): copies of one name are taken as they can run – routeOrder.
// Owns: these lookups and texts. Never: decides whether a pin wins (router.ts does) or reads
// state beyond the settings, accounts and catalog list it is given.

import type { RouteRequest, RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import type { RoutingSettings } from '../../shared/model/system.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { chosenFor, isProviderChoice } from '../../shared/model/models-uses.ts';
import { compareAccounts, inOverage } from '../../shared/model/account-order.ts';
import { accountCharge, type AccountCharge } from '../../shared/model/charge.ts';
import { ENGINE_PROVIDERS } from '../accounts/candidates.ts';
import { withinPlan } from '../accounts/paid-lock.ts';
import { categoryLabel } from './categories.ts';
import { runnableAccounts } from './pool.ts';

/** Provider prefixes of catalog ids (`${provider}:${model}`). */
const PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(ENGINE_PROVIDERS).flat());

/** Route reasons of a start model (B-083: a suggestion and a start, no pin – the agent's own model.set changes it). */
export const PIN_TEXT: Record<'agent' | 'settings' | 'decision' | 'helper', string> = {
  agent: 'my start model', settings: 'the Work model in Settings',
  decision: 'the Decisions model in Settings', // runtime helper calls' Settings use
  helper: 'helper default', // SG: runtime text calls on a Codex plan's small model (helper-default.ts)
};

/**
 * The Settings use of a route as a pin: agent turns take the Work model (every kind of work; a plan's provider id is
 * no pin – it is the work plan, preference.ts), runtime helper calls (agent 'system') the Decisions model. "auto" = none.
 */
export function settingsPin(settings: RoutingSettings, request: RouteRequest): { modelId: string; source: 'settings' | 'decision' } | undefined {
  const use = request.agent.id === SYSTEM_ID ? 'decision' : 'work';
  const chosen = chosenFor(settings, use);
  return chosen && !isProviderChoice(chosen) ? { modelId: chosen, source: use === 'work' ? 'settings' : 'decision' } : undefined;
}

export function pinProblem(why: string, category: string): string {
  if (why === 'never') return `not for ${categoryLabel(category)}`;
  if (why === 'policy') return 'outside the model policy';
  return `needs ${why}`;
}

/** D5: the plain form of a model name – "GPT-6 Luna" = "GPT-6-Luna" = "gpt-6-luna" (case, spaces, hyphens, underscores). */
const plain = (value: string) => value.toLowerCase().replace(/[\s_-]+/g, '');

/** Which of two copies of one name comes first; negative = `a`. */
export type ModelOrder = (a: ModelInfo, b: ModelInfo) => number;

/** Plans before free and local routes before keys billed per use. */
const CHARGE_ORDER: Record<AccountCharge, number> = { plan: 0, free: 1, paid: 2 };
const CHARGES = Object.keys(CHARGE_ORDER).length;

/**
 * Copies of one name in the order the router would take them: first the ones an account can run now – a plan with quota,
 * then a free or local route, then a key billed per use (only while Settings allow paid use, accounts/paid-lock.ts; a plan
 * on its extra usage counts as one) –, then, in the same order, those that wait or are locked, so a used-up plan stays
 * ahead of a key that may not pay. Among equals the account order decides (the plan whose week resets first).
 */
export function routeOrder(s: Pick<RuntimeServices, 'accounts' | 'settings' | 'clock'>): ModelOrder {
  const seats = new Map<string, { rank: number; account?: Account }>();
  const chargeOf = (account: Account, now: number, model: string) => CHARGE_ORDER[inOverage(account, now, model) ? 'paid' : accountCharge(account)];
  const seatOf = (model: ModelInfo, now: number): { rank: number; account?: Account } => {
    try {
      const usable = withinPlan(s.settings, runnableAccounts(s, model), now, model.model);
      const own = usable.length ? usable : s.accounts.list()
        .filter((account) => account.enabled && account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id)));
      const [account] = [...own].sort((a, b) => chargeOf(a, now, model.model) - chargeOf(b, now, model.model) || compareAccounts(a, b, now, model.model));
      if (account) return { rank: (usable.length ? 0 : CHARGES) + chargeOf(account, now, model.model), account };
    } catch { /* accounts that cannot be read: the catalog order */ }
    return { rank: 2 * CHARGES };
  };
  return (a, b) => {
    const now = s.clock.now();
    const seat = (model: ModelInfo) => seats.get(model.id) ?? seats.set(model.id, seatOf(model, now)).get(model.id)!;
    const [x, y] = [seat(a), seat(b)];
    return x.rank - y.rank || (x.account && y.account ? compareAccounts(x.account, y.account, now) : 0);
  };
}

/**
 * Every catalog model `named` names, the one to take first: the exact id, the older "<provider>:<model>" (a connection
 * that now names itself, settings.json providers), an id in plain form, then (never for a provider-qualified id – a
 * "codex:" plan pin never becomes an "openai:" key) the provider's model id, then the display name, both in plain form;
 * within each, available first, then `order` (routeOrder – a caller that runs the model passes it), the catalog order
 * breaks ties. B-083 D5: the one model lookup – pins, Settings uses, model.set, agents.update, a split's part and
 * agents.split_tell name alike.
 */
export function modelMatches(models: readonly ModelInfo[], named: string, order?: ModelOrder): ModelInfo[] {
  const wanted = plain(named);
  const colon = named.indexOf(':');
  const qualified = colon > 0 && PROVIDER_IDS.has(named.slice(0, colon));
  const steps: Array<(model: ModelInfo) => boolean> = [
    (model) => model.id === named,
    (model) => `${model.provider}:${model.model}` === named,
    (model) => plain(model.id) === wanted,
    ...(qualified ? [] : [(model: ModelInfo) => plain(model.model) === wanted, (model: ModelInfo) => plain(model.name ?? '') === wanted]),
  ];
  const found = new Set<ModelInfo>();
  for (const step of steps) {
    const hits = models.filter(step).sort((a, b) => Number(b.available) - Number(a.available) || (order?.(a, b) ?? 0));
    for (const model of hits) found.add(model);
  }
  return [...found];
}

/** The model a pin (or any named model) runs on: the first of modelMatches. */
export function resolvePin(models: readonly ModelInfo[], pin: string, order?: ModelOrder): ModelInfo | undefined {
  return modelMatches(models, pin, order)[0];
}
