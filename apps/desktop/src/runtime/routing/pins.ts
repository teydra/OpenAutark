// Pin helpers of the router (moved out of router.ts unchanged, RT1): the reason texts of start models (B-083),
// the Settings use pin (Work for agents, Decisions for runtime helper calls – shared/model/models-uses.ts),
// why a pin is unusable, and how a named model is found (B-083 D5: one lookup for every place that names a model).
// 08.12.2026 (live: "Claude Fable 5.2" in agents.split took the catalog's first copy, the pay-per-use anthropic: key, and
// both parts fell back while paid use was off): copies of one name are taken as they can run – routeOrder.
// 3.4.63: a family or provider word ("grok", "gemini") names that family's best model, the last step of the one lookup.
// Owns: these lookups and texts. Never: decides whether a pin wins (router.ts does) or reads
// state beyond the settings, accounts and catalog list it is given.

import type { RouteRequest, RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import type { RoutingSettings } from '../../shared/model/system.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { chosenFor, isProviderChoice } from '../../shared/model/models-uses.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { ENGINE_PROVIDERS } from '../accounts/candidates.ts';
import { withinPlan } from '../accounts/paid-lock.ts';
import { categoryLabel } from './categories.ts';
import { runnableAccounts } from './pool.ts';
import { familyOf } from '../models/family.ts';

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

/** The copies as the catalog lists them: only for a caller that reads what all copies share, never to pick one to run. */
export const asListed: ModelOrder = () => 0;

/**
 * Copies of one name in the order the router would take them: first the ones an account can run now (nothing paid while
 * Settings forbid it, accounts/paid-lock.ts), then the others; within both, by each copy's best account as the router ranks
 * accounts (compareAccounts: a key billed per use or a plan on its extra usage last, B-083) – so a used-up plan stays ahead
 * of a key that may not pay.
 */
export function routeOrder(s: Pick<RuntimeServices, 'accounts' | 'settings' | 'clock'>, plansExhausted?: () => boolean): ModelOrder {
  const seats = new Map<string, { behind: number; account?: Account }>();
  const seatOf = (model: ModelInfo, now: number): { behind: number; account?: Account } => {
    try {
      const candidates = runnableAccounts(s, model);
      const usable = withinPlan(s.settings, candidates, now, model.model, !candidates.some((a) => a.prepaidOnly) || !(plansExhausted?.() ?? false));
      const own = usable.length ? usable : s.accounts.list()
        .filter((account) => account.enabled && account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id)));
      const [account] = [...own].sort((a, b) => compareAccounts(a, b, now, model.model));
      return { behind: usable.length ? 0 : 1, account };
    } catch { return { behind: 1 }; /* accounts that cannot be read: the catalog order */ }
  };
  return (a, b) => {
    const now = s.clock.now();
    const seat = (model: ModelInfo) => seats.get(model.id) ?? seats.set(model.id, seatOf(model, now)).get(model.id)!;
    const [x, y] = [seat(a), seat(b)];
    // copies of one name are one model, so `a`'s id reads the model windows of both accounts
    return x.behind - y.behind || (x.account && y.account ? compareAccounts(x.account, y.account, now, a.model) : Number(!x.account) - Number(!y.account));
  };
}

/**
 * Every catalog model `named` names, the one to take first: the exact id, the older "<provider>:<model>" (a connection
 * that now names itself, settings.json providers), an id in plain form, then (never for a provider-qualified id – a
 * "codex:" plan pin never becomes an "openai:" key) the provider's model id, then the display name, both in plain form;
 * within each, available first, then `order` – required, so no caller reads another copy than the router runs
 * (routeOrder) –, the catalog order breaks ties; none of these: a family or provider word (familyMatches). B-083 D5: the
 * one model lookup – pins, Settings uses, model.set, agents.update, a split's part, agents.split_tell and models.ask name alike.
 */
export function modelMatches(models: readonly ModelInfo[], named: string, order: ModelOrder): ModelInfo[] {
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
    const hits = models.filter(step).sort((a, b) => Number(b.available) - Number(a.available) || order(a, b));
    for (const model of hits) found.add(model);
  }
  return found.size || qualified ? [...found] : familyMatches(models, wanted, order);
}

/**
 * 3.4.63: a bare word that names no model – "grok", "gemini", "claude", "xai" – names the best model of that family or
 * provider: chat models only, available first, a family's newest before its older versions, then our smarts and the
 * Artificial Analysis index, then `order`. Nothing for a word with digits or signs (that is a model name that is missing).
 */
function familyMatches(models: readonly ModelInfo[], wanted: string, order: ModelOrder): ModelInfo[] {
  if (!/^[a-z]{2,}$/.test(wanted)) return [];
  const score = (model: ModelInfo) => model.smarts ?? model.aaIndex ?? -1;
  const chat = models.filter((model) => !model.functions?.length);
  const words = (model: ModelInfo) => familyOf(model.model).family.split('-');
  const first = chat.filter((model) => plain(model.provider) === wanted || words(model)[0] === wanted);
  // 11.12.2026 (0.3.51 check): a line's own word – "haiku", "sonnet", "opus", "flash" – when no maker or family has that name
  return (first.length ? first : chat.filter((model) => words(model).includes(wanted)))
    .sort((a, b) => Number(b.available) - Number(a.available) || Number(!b.newer) - Number(!a.newer) || score(b) - score(a) || order(a, b));
}

/** The model a pin (or any named model) runs on: the first of modelMatches. */
export function resolvePin(models: readonly ModelInfo[], pin: string, order: ModelOrder): ModelInfo | undefined {
  return modelMatches(models, pin, order)[0];
}
