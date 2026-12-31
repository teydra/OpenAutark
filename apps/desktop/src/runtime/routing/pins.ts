// How a named model is found (B-083 D5: one lookup for every place that names a model). One provider model on
// several connections (a plan and a key) is one model for the router (shared/model/family.ts modelKey).
// 08.12.2026 (live: "Claude Fable 5.2" in agents.split took the catalog's first copy, the pay-per-use anthropic: key):
// copies of one name are taken as they can run - routeOrder.
// 31.12.2026 (live: a part on "GPT-6 Astra" ran on the key kept for live video, to that key's limit): for an agent's own work a
// plan's copy comes before a key's even while the plan cannot run, and a name alone opens no key kept to other uses - workOrder.
// 3.4.63: a family or provider word ("grok", "gemini") names that family's best model, the last step of the one lookup.
// Owns: these lookups. Never: picks what a turn runs on (router.ts does).

import type { RuntimeServices } from '../contracts.ts';
import { servesModel, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { ENGINE_PROVIDERS } from '../accounts/candidates.ts';
import { paidAllowed, workCause } from '../accounts/paid-lock.ts';
import { modelAccess, runnableAccounts } from './pool.ts';
import { familyOf } from '../../shared/model/family.ts';

/** "claude", "gpt", "gemini" ... - whose model it is, as far as a stand-in cares. */
export const makerOf = (model: Pick<ModelInfo, 'model'>): string => familyOf(model.model.slice(model.model.lastIndexOf('/') + 1)).family.split('-')[0];

/** Provider prefixes of catalog ids (`${provider}:${model}`). */
const PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(ENGINE_PROVIDERS).flat());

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
export function routeOrder(s: Pick<RuntimeServices, 'accounts' | 'settings' | 'clock'>): ModelOrder {
  const seats = new Map<string, { behind: number; account?: Account }>();
  const seatOf = (model: ModelInfo, now: number): { behind: number; account?: Account } => {
    try {
      const candidates = runnableAccounts(s, model);
      const usable = paidAllowed(s.settings) ? candidates : candidates.filter((account) => !workCause(account, now, model.model));
      const own = usable.length ? usable : s.accounts.list()
        .filter((account) => servesModel(account, model));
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

type Connections = Pick<RuntimeServices, 'accounts' | 'settings' | 'clock'>;

/** The switched-on accounts that offer `model`, whether they can run now or not. */
const offering = (s: Connections, model: ModelInfo): Account[] => {
  try { return s.accounts.list().filter((account) => account.enabled && servesModel(account, model)); } catch { return []; }
};

/** Whether every account that offers `model` is kept to other uses (settings.json providers, provider-entries.ts servesAuto). */
export function keptFromWork(s: Connections, model: ModelInfo): boolean {
  const accounts = offering(s, model);
  const { serves } = modelAccess(s);
  return accounts.length > 0 && !accounts.some((account) => serves(model, account));
}

/**
 * Copies of one name for an agent's own work: a plan's (or a free one) that can run now, a plan's that cannot now, a key's that
 * can, the others, and last those only a key kept to other uses offers. The plan's copy stays the choice while its quota is used
 * up, so the router answers with another plan's model first and says so (router.ts), instead of the choice becoming a key.
 */
export function workOrder(s: Connections): ModelOrder {
  const byRoute = routeOrder(s);
  const access = modelAccess(s);
  const ranks = new Map<string, number>();
  const rankOf = (model: ModelInfo): number => {
    const plan = (account: Account) => accountCharge(account) !== 'paid';
    const usable = access.autoFor(model);
    if (usable.some(plan)) return 0;
    if (offering(s, model).some((account) => plan(account) && access.serves(model, account))) return 1;
    return usable.length ? 2 : keptFromWork(s, model) ? 4 : 3;
  };
  const rank = (model: ModelInfo) => ranks.get(model.id) ?? ranks.set(model.id, rankOf(model)).get(model.id)!;
  return (a, b) => rank(a) - rank(b) || byRoute(a, b);
}

/** Whether `named` is this copy's own id (also the older "<provider>:<model>" and its plain form) - not only the model's name. */
export const namesCopy = (model: ModelInfo, named: string): boolean =>
  model.id === named || `${model.provider}:${model.model}` === named || plain(model.id) === plain(named);

/** What I read when a name alone would open a key kept to other uses. */
export const keptText = (model: ModelInfo): string =>
  `${model.name} is offered only by a key kept to other uses. Its own id, ${model.id}, runs on that key, billed per use.`;

/**
 * Every catalog model `named` names, the one to take first: the exact id, the older "<provider>:<model>" (a connection
 * that now names itself, settings.json providers), an id in plain form, then (never for a provider-qualified id – a
 * "codex:" plan pin never becomes an "openai:" key) the provider's model id, then the display name, both in plain form;
 * within each, available first, then `order` – required, so no caller reads another copy than the router runs
 * (workOrder for an agent's work, else routeOrder) –, the catalog order breaks ties; none of these: a family or provider word (familyMatches). B-083 D5: the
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
 * model table's overall score, then `order`. Nothing for a word with digits or signs (that is a model name that is missing).
 */
function familyMatches(models: readonly ModelInfo[], wanted: string, order: ModelOrder): ModelInfo[] {
  if (!/^[a-z]{2,}$/.test(wanted)) return [];
  const score = (model: ModelInfo) => model.smarts ?? model.scores?.overall ?? -1;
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
