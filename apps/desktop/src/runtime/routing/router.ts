// The router: what one turn runs on. One rule (14.12.2026, the CEO: simpler and more open, agents do not sleep):
//   model   = what was named for it (a part, a preview, another AI), else the agent's own (ModelPolicy.pin: the person's
//             or its own model.set), else the company's (Settings › Work), else the one its live session is on, else the
//             best connected one.
//   account = among all accounts that run that same model: the one the agent chose, then plans (the week that resets
//             soonest), then plan API credits, then keys a person entered (accounts/paid-lock.ts workCause; what a plan
//             bills beyond its quota only with routing.allowPaidFallback).
//   none    = another connected model about as strong stands in at once, of any maker (stand-in.ts says which), and the
//             route says for which model and why. 22.12.2026 (2.1.112) this replaced "wait for the chosen model": an agent
//             stood still for days on a model whose plan was gone, while others could run. The choice itself stays, so the
//             first turn after the chosen model can run again is back on it. A pause of a few minutes after an error is
//             waited out, also that of one about as strong while only a weaker one could stand in (2.1.172), and a plan
//             that can stand in goes before a key that bills the chosen model. 31.12.2026: also with paid use on, a model
//             chosen from a plan never moves to a key by itself while a plan can stand in; then the same model on a key comes
//             before a weak plan model, and the route says "billed per use".
//             A key kept to other uses (provider-entries.ts servesAuto) runs only what names its own model id.
//             Only when nothing connected can run does the turn wait - for whichever is back first.
//   never   = a model, connection or maker the company excludes (policies.ts `excluded`): not chosen, not standing in.
//   effort  = what was asked for this turn (a task, a part), else the agent's, else the default, else medium.
// Runtime helper calls (agent 'system'): the Decisions model, else a small one (helper-default.ts).
// Owns: that rule and its reason. Never: changes state or asks a model.

import type { RouteRequest, Router, RuntimeServices, Strength } from '../contracts.ts';
import type { Account, ModelInfo, RouteDecision } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { chosenFor, isProviderChoice, isRealtimeModel, servesUse } from '../../shared/model/models-uses.ts';
import { servesModel } from '../../shared/model/providers.ts';
import { blockedUntil, compareAccounts } from '../../shared/model/account-order.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { clampEffort } from '../models/efforts.ts';
import { compareVersions, familyOf, modelKey } from '../../shared/model/family.ts';
import { OVERLOAD_COOLDOWN_MS } from '../accounts/failure.ts';
import { paidCause, paidOffError } from '../accounts/paid-lock.ts';
import { companyPlansOnly } from './company-plans.ts';
import { effectivePolicy, excludes } from './policies.ts';
import { namesCopy, resolvePin, routeOrder, workOrder } from './pins.ts';
import { modelAccess, newestOnly, runnableEntries, tierRank, type PoolEntry } from './pool.ts';
import { smallModel } from './helper-default.ts';
import { lacking, near, pickStandIn, smartsOf, stoodIn, type StandInFor } from './stand-in.ts';
import { accountsReason, backAt, EXCLUDED_MESSAGE, LIMITED_MESSAGE, NO_MODEL_MESSAGE, pausedOnly, PAUSED_MESSAGE } from './unfit.ts';

export { NO_MODEL_MESSAGE };
/** The reasons a route gives, as the run log and the quiet switch line show them. */
export const ON_TEXT = 'continues on my model';
export const OWN_TEXT = 'my model';
export const COMPANY_TEXT = "the company's model";
export const BEST_TEXT = 'best available';
export const NAMED_TEXT = 'asked for';
export const EFFORT_TEXT = 'effort asked for';

/** A route, or why the turn has to wait and for which models. */
export type Choice = { route: RouteDecision; waiting?: undefined } | { route?: undefined; waiting: { error: WorkforceError; models: ModelInfo[] } };

interface Seat { model: ModelInfo; account: Account }
/** Whether an account may run a model for this choice. */
type May = (model: ModelInfo, account: Account) => boolean;

/** What a stand-in is measured against: the chosen model, or its name alone when no connection lists it. */
type Wanted = Pick<ModelInfo, 'model'> & Partial<Pick<ModelInfo, 'tier' | 'smarts' | 'scores'>>;

/** How soon a turn that waits for a reading under way asks again (the account's own event usually comes first). */
const READING_MS = 20_000;

export class RouterImpl implements Router {
  private readonly deps: { services: () => RuntimeServices };

  constructor(deps: { services: () => RuntimeServices }) {
    this.deps = deps;
  }

  async route(request: RouteRequest): Promise<RouteDecision> {
    const services = this.deps.services();
    // Fresh install / first start: the catalog may not have been built yet (coalesced, throttled).
    if (!services.catalog.list().some((model) => model.available)) await services.catalog.refresh().catch(() => undefined);
    const choice = choose(services, request);
    if (choice.waiting) throw choice.waiting.error;
    return choice.route;
  }
}

/** The rule, without side effects: the dispatcher's gate asks it too (agents/dispatch-gate.ts). Throws only for a setup the person must change. */
export function choose(services: RuntimeServices, request: RouteRequest): Choice {
  const s = companyPlansOnly(services, request.agent); // Konrad 27.11.2026: a company agent on an employee's PC runs on the company's plans only
  const policy = effectivePolicy(s, request.agent);
  const listed = s.catalog.list().filter((model) => !model.functions?.length && (!isRealtimeModel(model) || servesUse(model, 'work'))); // a call model refuses a written turn
  const chat = listed.filter((model) => !excludes(policy.excluded, model));
  /** None is left that `can` run this: the company excludes those there are, or none is connected. */
  const none = (can: (model: ModelInfo) => boolean = () => true): Choice => {
    const text = listed.some((model) => model.available && can(model)) ? EXCLUDED_MESSAGE : NO_MODEL_MESSAGE;
    return { waiting: { error: new WorkforceError('unavailable', accountsReason(s, [], s.clock.now()) ?? text), models: [] } };
  };
  if (!chat.some((model) => model.available)) return none();

  const runtime = request.agent.id === SYSTEM_ID;
  const settings = s.settings.get().routing;
  const exclude = new Set(request.exclude ?? []);
  const access = modelAccess(s, exclude, runtime ? 'decision' : 'work', request.alsoUse);
  const now = access.now;
  const order = runtime ? routeOrder(s) : workOrder(s);
  const find = (name: string | undefined) => (name ? resolvePin(chat, name, order) : undefined);

  const needs = request.needs;
  const structured = (model: ModelInfo) => { try { return s.engines.get(model.engine).caps.structured; } catch { return false; } };
  const unmet = (model: ModelInfo) => (needs?.vision && !model.caps?.vision ? 'vision' : needs?.computerUse && !model.caps?.computerUse ? 'computerUse' : needs?.structured && !structured(model) ? 'structured' : undefined);

  const seatsOf = (models: readonly ModelInfo[], wanted?: ModelInfo): Seat[] => models
    .flatMap((model) => (unmet(model) ? [] : access.accountsFor(model).map((account) => ({ model, account }))))
    .sort((a, b) => Number(b.account.id === policy.account) - Number(a.account.id === policy.account)
      || compareAccounts(a.account, b.account, now, a.model.model) || Number(b.model.id === wanted?.id) - Number(a.model.id === wanted?.id));

  const decide = (seat: Seat, by: RouteDecision['by'], reason: string, standIn = false): Choice => {
    const asked = request.effort;
    const fallback = runtime ? 'low' : 'medium';
    const effort = clampEffort(asked ?? policy.agentEffort ?? (runtime ? undefined : policy.defaultEffort) ?? fallback, seat.model.efforts ?? []);
    return {
      route: {
        modelId: seat.model.id, engine: seat.model.engine, accountId: seat.account.id, effort, category: request.mode.category || 'chat',
        reason: asked && !runtime ? `${reason} · ${EFFORT_TEXT}` : reason,
        by, effortBy: asked ? 'request' : policy.agentEffort ? 'agent' : 'default',
        ...(standIn ? { standIn: true as const } : {}), alternatives: [],
      },
    };
  };

  /** No account can run `models` now: the error says for which model, why and when it goes on. */
  const wait = (models: ModelInfo[], wanted?: Pick<ModelInfo, 'id' | 'name'>, retryMs?: number): Choice => {
    const what = `Waiting for ${wanted?.name ?? 'a model'}`;
    const locked = models.flatMap((model) => access.lockedFor(model));
    const back = backAt(s, models, now, locked.length > 0);
    const why = accountsReason(s, models, now);
    const retry = back.until === undefined ? retryMs : back.until - now;
    const details = { ...(wanted ? { waitingFor: wanted.id } : {}) };
    const error = locked.length
      ? paidOffError(`${what}: no plan can run it now${why ? ` (${why})` : ''}`, {
        ...details, purpose: 'turn', cause: locked[0].cause,
        ...(locked.some(({ account, cause }) => !account.credits && cause !== 'pay_per_use') ? { quotaWait: true as const } : {}),
      }, retry)
      : new WorkforceError('unavailable', `${what}: ${why ?? (pausedOnly(back, now) ? PAUSED_MESSAGE : LIMITED_MESSAGE)}`, {
        details, ...(retry !== undefined ? { retryAfterMs: retry } : {}),
      });
    return { waiting: { error, models } };
  };

  /** Never a model the person excluded for this agent. */
  const allowed = (model: ModelInfo) => model.available && !exclude.has(model.id) && !excludes(policy.avoid, model);
  const fits = (): ModelInfo[] => chat.filter((model) => allowed(model) && !unmet(model));
  const able = (): PoolEntry[] => runnableEntries(fits(), access.autoFor);
  const billed = (entry: PoolEntry) => entry.accounts.every((account) => access.pays(entry.model, account));
  const live = request.best ? undefined : find(request.on);

  const strength = (model: Wanted): Strength => {
    const byName = model.smarts === undefined || !model.scores ? s.catalog.strength?.(model.model) : undefined;
    return { smarts: model.smarts ?? byName?.smarts, overall: model.scores?.overall ?? byName?.overall };
  };
  const wishFor = (wanted?: Wanted): StandInFor => ({
    floor: Math.min(tierRank('strong'), wanted?.tier ? tierRank(wanted.tier) : Infinity), like: wanted ? strength(wanted) : {}, strength,
    on: live && modelKey(live), now, pays: billed,
  });
  /** What runs in place of `models`, of which none can or should now; `full`: only one that lacks nothing. */
  const instead = (models: readonly ModelInfo[], wanted?: Wanted, full = false): Seat | undefined => {
    const out = new Set(models.map(modelKey));
    const tools = fits().some((model) => model.caps?.tools !== false); // 3.1.223: one that cannot call tools only where no other is connected
    const wish = wishFor(wanted);
    const entry = pickStandIn(able().filter(({ model }) => !out.has(modelKey(model)) && (!tools || model.caps?.tools !== false)), wish);
    if (!entry || (full && lacking(entry, wish))) return undefined;
    return { model: entry.model, account: entry.accounts.find((account) => account.id === policy.account) ?? entry.accounts[0] };
  };
  const standsIn = (seat: Seat, why: string): Choice =>
    decide(seat, 'fallback', `${why} – ${seat.model.name} stands in${accountCharge(seat.account) === 'paid' ? ', billed per use' : ''}`, true);
  const cannot = (name: string, models: readonly ModelInfo[], where = ''): string => {
    const why = accountsReason(s, models, now, true)?.replaceAll(' · ', ', ') ?? (models.some((model) => access.lockedFor(model).length) ? 'billed per use, and paid use is off' : undefined);
    return `${name} cannot run ${where}now${why ? ` (${why})` : ''}`;
  };
  /** Its seat costs money although a plan serves the model too, only not now: a plan that can stand in goes first. */
  const yields = (seat: Seat, models: readonly ModelInfo[]): boolean => !access.allowPaid && seat.account.id !== policy.account && access.pays(seat.model, seat.account)
    && s.accounts.list().some((account) => accountCharge(account) !== 'paid' && !account.credits && models.some((model) => servesModel(account, model)));
  /**
   * One of `models` is back within minutes (paused after an error, failed only just now in this turn, or a plan whose quota
   * is being read), so the turn waits that long - unless another model already stands in: that one goes on.
   */
  const soon = (models: readonly ModelInfo[], may?: May): boolean => (!live || models.some((model) => modelKey(model) === modelKey(live))) && backSoon(models, true, may);
  const backSoon = (models: readonly ModelInfo[], failed = true, may: May = () => true): boolean => s.accounts.list().some((account) => isUsableState(account) && models.some((model) => {
    if (!servesModel(account, model) || !may(model, account)) return false;
    const until = blockedUntil(account, now, model.model);
    if (until !== undefined) return until - now <= OVERLOAD_COOLDOWN_MS;
    return (failed && exclude.has(account.id)) || (s.accounts.reading?.(account.id) === true
      && access.lockedFor(model).some((locked) => locked.account.id === account.id && locked.cause === 'extra_usage_unverified'));
  }));
  /**
   * The turn goes on without `models`, on the stand-in – but while only a clearly weaker one can run, it waits the few minutes
   * until one about as strong is back. One that failed in this turn without a pause is not waited for: it could fail for ever.
   */
  const goOn = (models: readonly ModelInfo[], wanted: Wanted | undefined, why: string): Choice | undefined => {
    const seat = instead(models, wanted);
    if (!seat) return undefined;
    const wish = wishFor(wanted);
    const back = near(seat.model, wish) ? undefined : fits().find((model) => near(model, wish) && tierRank(model.tier) >= wish.floor && backSoon([model], false));
    return back ? wait([back], back, READING_MS) : standsIn(seat, why);
  };

  /** The best connected model at the top tier (at least `floor`), a plan's provider chosen as the company default first; when none there can run, a stand-in. `plansFirst`: before keys, also with paid use on. */
  const best = (floor: number, lead: string, plansFirst = !access.allowPaid): Choice => {
    const connected = chat.filter((model) => allowed(model) && s.accounts.list().some((account) => servesModel(account, model) && access.serves(model, account)));
    const fitting = connected.filter((model) => !unmet(model));
    if (!fitting.length) {
      const need = connected.map(unmet).find(Boolean);
      if (need) throw new WorkforceError('unavailable', NEED_TEXT[need], { details: { need, setup: true } });
      return wait(chat.filter((model) => !exclude.has(model.id)));
    }
    // a key billed per use while paid use is off is no connection for "the best" - unless nothing else is there
    const payable = fitting.filter((model) => access.allowPaid || s.accounts.list().some((account) => servesModel(account, model) && paidCause(account, now, model.model) !== 'pay_per_use'));
    const usable = payable.length ? payable : fitting;
    const tools = usable.filter((model) => model.caps?.tools !== false); // 3.1.223: a model that cannot call tools only when no other can
    const offered = tools.length ? tools : usable;
    const top = Math.max(floor, ...offered.map((model) => tierRank(model.tier)));
    const atTop = offered.filter((model) => tierRank(model.tier) >= top);
    const preferred = isProviderChoice(settings.work) ? settings.work : undefined;
    const entries = newestOnly(runnableEntries(atTop.filter((model) => !unmet(model)), access.autoFor));
    const seat = (entry: PoolEntry) => seatsOf([entry.model])[0];
    const [first] = entries.sort((a, b) => (plansFirst ? Number(billed(a)) - Number(billed(b)) : 0) || Number(b.model.provider === preferred) - Number(a.model.provider === preferred)
      || Number(!b.model.newer) - Number(!a.model.newer) || smartsOf(b.model) - smartsOf(a.model) || compareAccounts(seat(a).account, seat(b).account, now) || a.model.id.localeCompare(b.model.id));
    const [missed] = [...atTop].sort((a, b) => Number(b.provider === preferred) - Number(a.provider === preferred) || smartsOf(b) - smartsOf(a));
    if (first && !(yields(seat(first), atTop) && instead(atTop, missed, true))) return decide(seat(first), 'rules', lead);
    if (soon(atTop)) return wait(atTop, missed, READING_MS);
    return goOn(atTop, missed, missed ? cannot(missed.name, atTop) : lead) ?? wait(fits(), missed);
  };

  if (runtime) {
    const chosen = find(chosenFor(settings, 'decision'));
    const own = chosen && seatsOf([chosen])[0];
    if (own) return decide(own, 'pin', 'the Decisions model');
    const small = smallModel(s, able());
    if (small) return decide({ model: small.model, account: small.accounts[0] }, 'rules', 'helper default');
    const writes = (model: ModelInfo) => servesUse(model, 'decision');
    const writers = chat.filter((model) => model.available && writes(model));
    return writers.length ? wait(writers.filter(allowed)) : none(writes);
  }

  const own = request.best ? undefined : request.model ?? policy.pin;
  const choice = own ?? (request.best || isProviderChoice(settings.work) ? undefined : chosenFor(settings, 'work'));
  const named = s.catalog.list().some((model) => model.id === choice && model.functions?.length) ? undefined : choice; // a speech or image model is no choice for a turn
  const wanted = find(named);
  if (live && !named && !stoodIn(s, request.agent.id, live)) { // nothing chosen: the live session's model, on whichever account runs it
    const [seat] = seatsOf(chat.filter((model) => allowed(model) && modelKey(model) === modelKey(live)), live)
      .filter(({ model, account }) => account.id === policy.account || access.serves(model, account));
    // on a key only while no plan could run the agent: one that can again goes first
    const plan = seat && !access.allowPaid && access.pays(seat.model, seat.account)
      && able().some((entry) => entry.model.caps?.tools !== false && !billed(entry) && tierRank(entry.model.tier) >= Math.min(tierRank('strong'), tierRank(seat.model.tier)));
    if (seat && !plan) return decide(seat, 'previous', ON_TEXT);
  }
  const lead = !named ? BEST_TEXT : request.model ? NAMED_TEXT : policy.pin ? OWN_TEXT : COMPANY_TEXT;
  if (!named || (wanted && !own && exclude.has(wanted.id))) return best(-1, lead);

  const copies = wanted ? chat.filter((model) => !exclude.has(model.id) && (model.id === wanted.id || modelKey(model) === modelKey(wanted))) : [];
  const planned = fromPlan(s, wanted, named);
  /** The accounts this choice stays on: none kept to other uses unless its own model id was named, and for a plan's model no key. */
  const may: May = (model, account) => account.id === policy.account
    || (((model.id === wanted?.id && namesCopy(model, named)) || access.serves(model, account)) && !(planned && accountCharge(account) === 'paid'));
  const seats = seatsOf(copies.filter((model) => !excludes(policy.avoid, model) || model.id === wanted?.id), wanted);
  const [seat] = seats.filter(({ model, account }) => may(model, account));
  if (seat && !(yields(seat, copies) && instead(copies, wanted, true))) return decide(seat, 'pin', lead);
  // A need no connection of it meets (a picture for a model that reads none): the best at least as strong, and it says so.
  if (wanted && copies.length && copies.every(unmet)) {
    const need = unmet(wanted) ?? 'vision';
    const choice = best(tierRank(wanted.tier), `${wanted.name} lacks ${need}`, planned || !access.allowPaid);
    // None that sees can run for now: the turn goes on without the picture (agents/turn-prepare.ts visionUnavailable).
    if (choice.waiting && need === 'vision' && !soon(choice.waiting.models)) throw new WorkforceError('unavailable', NEED_TEXT.vision, { details: { need, setup: true } });
    return choice;
  }
  const barred = wanted ? undefined : resolvePin(listed, named, order);
  const name = wanted?.name ?? barred?.name ?? named.slice(named.indexOf(':') + 1);
  // Connected nowhere any more (a retired version): its family's newer one is the same model, updated.
  const mine = copies.filter((model) => model.available && s.accounts.list().some((account) => servesModel(account, model) && may(model, account)));
  const connected = mine.length > 0;
  if (!connected && !barred) {
    const { family, version } = familyOf(wanted?.model ?? name);
    const newer = newestOnly(runnableEntries(chat.filter((model) => {
      const other = familyOf(model.model);
      return allowed(model) && other.family === family && compareVersions(other.version, version) > 0;
    }), access.autoFor));
    const [next] = seatsOf(newer.map((entry) => entry.model)).filter(({ model, account }) => may(model, account));
    if (next) return decide(next, 'fallback', `${next.model.name} replaces ${name}`);
  }
  if (soon(copies, may)) return wait(copies, wanted, READING_MS);
  if (planned && !instead(copies, wanted, true)) { // no plan can stand in: the model itself on a key before a weaker one
    const key = seats.find(({ model, account }) => access.serves(model, account));
    if (key) return standsIn(key, cannot(name, mine, 'on a plan '));
  }
  return goOn(copies, wanted ?? barred ?? { model: name }, barred ? `${name} is excluded for this company` : wanted ? cannot(name, connected ? mine : copies) : `${name} is not connected`)
    ?? wait([...new Set([...copies, ...fits()])], { id: wanted?.id ?? named, name });
}

/** Whether the choice is a plan's model: a plan provider's, not one whose every login there bills per use (a CLI signed in with a key). */
function fromPlan(s: Pick<RuntimeServices, 'accounts'>, wanted: ModelInfo | undefined, named: string): boolean {
  const provider = wanted?.provider ?? named.slice(0, Math.max(0, named.indexOf(':')));
  if (!isProviderChoice(provider)) return false;
  const logins = wanted ? s.accounts.list().filter((account) => servesModel(account, wanted)) : [];
  return !logins.length || logins.some((account) => accountCharge(account) !== 'paid');
}

const NEED_TEXT = {
  vision: 'No connected model can read images.',
  computerUse: 'No connected model supports computer use.',
  structured: 'No connected model supports structured answers.',
};
