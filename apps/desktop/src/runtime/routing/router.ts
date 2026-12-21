// The router: what one turn runs on. One rule (14.12.2026, the CEO: simpler and more open, agents do not sleep, never
// silently weaker):
//   model   = what was named for it (a part, a preview, another AI), else the agent's own (ModelPolicy.pin: the person's
//             or its own model.set), else the company's (Settings › Work), else the one its live session is on, else the
//             best connected one.
//   account = among all accounts that run that same model: the one the agent chose, then plans (the week that resets
//             soonest), then plan API credits, then paying keys (only with routing.allowPaidFallback).
//   none    = the same maker's model of equal or higher tier if the person allows it (routing.standIn), else the turn
//             waits and says which model it waits for. The best connected model is the top tier: nothing below it is taken.
//   effort  = what was asked for this turn (a task, a part), else the agent's, else the default, else medium.
// Runtime helper calls (agent 'system'): the Decisions model, else a small one (helper-default.ts).
// Owns: that rule and its reason. Never: changes state or asks a model.

import type { RouteRequest, Router, RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo, RouteDecision } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { isProviderChoice, chosenFor } from '../../shared/model/models-uses.ts';
import { servesModel } from '../../shared/model/providers.ts';
import { compareAccounts } from '../../shared/model/account-order.ts';
import { clampEffort } from '../models/efforts.ts';
import { compareVersions, familyOf } from '../../shared/model/family.ts';
import { paidCause, paidOffError } from '../accounts/paid-lock.ts';
import { companyPlansOnly } from './company-plans.ts';
import { effectivePolicy } from './policies.ts';
import { modelKey } from '../../shared/model/family.ts';
import { makerOf, resolvePin, routeOrder } from './pins.ts';
import { modelAccess, newestOnly, runnableEntries, tierRank, type PoolEntry, type Tier } from './pool.ts';
import { smallModel } from './helper-default.ts';
import { accountsReason, backAt, LIMITED_MESSAGE, NO_MODEL_MESSAGE, pausedOnly, PAUSED_MESSAGE } from './unfit.ts';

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
  const chat = s.catalog.list().filter((model) => !model.functions?.length);
  if (!chat.some((model) => model.available)) return { waiting: { error: new WorkforceError('unavailable', accountsReason(s, [], s.clock.now()) ?? NO_MODEL_MESSAGE), models: [] } };

  const runtime = request.agent.id === SYSTEM_ID;
  const settings = s.settings.get().routing;
  const policy = effectivePolicy(s, request.agent);
  const exclude = new Set(request.exclude ?? []);
  const access = modelAccess(s, exclude, runtime ? 'decision' : 'work', request.alsoUse);
  const now = access.now;
  const order = routeOrder(s);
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
  const wait = (models: ModelInfo[], wanted?: ModelInfo): Choice => {
    const what = `Waiting for ${wanted?.name ?? 'a model'}`;
    const locked = models.flatMap((model) => access.lockedFor(model));
    const back = backAt(s, models, now, locked.length > 0);
    const why = accountsReason(s, models, now);
    const retry = back.until === undefined ? undefined : back.until - now;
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
  const allowed = (model: ModelInfo) => model.available && !exclude.has(model.id) && !policy.avoid.includes(model.id);
  const rank = (model: ModelInfo) => model.smarts ?? model.scores?.overall ?? -1;

  /** The best connected model at the top tier (at least `floor`): a plan's provider chosen as the company default first. */
  const best = (floor: number, lead: string): Choice => {
    const connected = chat.filter((model) => allowed(model) && s.accounts.list().some((account) => servesModel(account, model) && access.serves(model, account)));
    const able = connected.filter((model) => !unmet(model));
    if (!able.length) {
      const need = connected.map(unmet).find(Boolean);
      if (need) throw new WorkforceError('unavailable', NEED_TEXT[need], { details: { need, setup: true } });
      return wait(chat.filter((model) => !exclude.has(model.id)));
    }
    // a key billed per use while paid use is off is no connection for "the best" - unless nothing else is there
    const payable = able.filter((model) => access.allowPaid || s.accounts.list().some((account) => servesModel(account, model) && paidCause(account, now, model.model) !== 'pay_per_use'));
    const usable = payable.length ? payable : able;
    const tools = usable.filter((model) => model.caps?.tools !== false); // 3.1.223: a model that cannot call tools only when no other can
    const listed = tools.length ? tools : usable;
    const top = Math.max(floor, ...listed.map((model) => tierRank(model.tier)));
    const atTop = listed.filter((model) => tierRank(model.tier) >= top);
    const preferred = isProviderChoice(settings.work) ? settings.work : undefined;
    const entries = newestOnly(runnableEntries(atTop.filter((model) => !unmet(model)), access.autoFor));
    const seat = (entry: PoolEntry) => seatsOf([entry.model])[0];
    const [first] = entries.sort((a, b) => Number(b.model.provider === preferred) - Number(a.model.provider === preferred)
      || Number(!b.model.newer) - Number(!a.model.newer) || rank(b.model) - rank(a.model) || compareAccounts(seat(a).account, seat(b).account, now) || a.model.id.localeCompare(b.model.id));
    if (first) return decide(seat(first), 'rules', lead);
    return wait(atTop, [...atTop].sort((a, b) => Number(b.provider === preferred) - Number(a.provider === preferred) || rank(b) - rank(a))[0]);
  };

  if (runtime) {
    const chosen = find(chosenFor(settings, 'decision'));
    const fits = (models: readonly ModelInfo[]) => runnableEntries(models.filter((model) => allowed(model) && !unmet(model)), access.autoFor);
    const own = chosen && seatsOf([chosen])[0];
    if (own) return decide(own, 'pin', 'the Decisions model');
    const small = smallModel(s, fits(chat));
    return small ? decide({ model: small.model, account: small.accounts[0] }, 'rules', 'helper default') : wait(chat.filter(allowed));
  }

  const own = request.best ? undefined : request.model ?? policy.pin;
  const company = request.best || isProviderChoice(settings.work) ? undefined : chosenFor(settings, 'work');
  const wanted = find(own ?? company);
  const on = request.best || wanted ? undefined : find(request.on);
  if (on) { // nothing chosen: the live session's model, on whichever account runs it
    const [seat] = seatsOf(chat.filter((model) => allowed(model) && modelKey(model) === modelKey(on)), on);
    if (seat) return decide(seat, 'previous', ON_TEXT);
  }
  const lead = !wanted ? BEST_TEXT : request.model ? NAMED_TEXT : policy.pin ? OWN_TEXT : COMPANY_TEXT;
  if (!wanted || (!own && exclude.has(wanted.id))) return best(-1, lead);

  const copies = chat.filter((model) => !exclude.has(model.id) && (model.id === wanted.id || modelKey(model) === modelKey(wanted)));
  const [seat] = seatsOf(copies.filter((model) => !policy.avoid.includes(model.id) || model.id === wanted.id), wanted);
  if (seat) return decide(seat, 'pin', lead);
  // A need no connection of it meets (a picture for a model that reads none): the best at least as strong, and it says so.
  if (copies.length && copies.every(unmet)) return best(tierRank(wanted.tier), `${wanted.name} lacks ${unmet(wanted)}`);
  // Connected nowhere any more (a retired version): its family's newer one is the same model, updated.
  const connected = copies.some((model) => model.available && s.accounts.list().some((account) => servesModel(account, model)));
  if (!connected) {
    const { family, version } = familyOf(wanted.model);
    const newer = newestOnly(runnableEntries(chat.filter((model) => {
      const other = familyOf(model.model);
      return allowed(model) && other.family === family && compareVersions(other.version, version) > 0;
    }), access.accountsFor));
    const [next] = seatsOf(newer.map((entry) => entry.model));
    if (next) return decide(next, 'fallback', `${next.model.name} replaces ${wanted.name}`);
  }
  if (settings.standIn) {
    const like = newestOnly(runnableEntries(chat.filter((model) => allowed(model) && !unmet(model) && makerOf(model) === makerOf(wanted)
      && tierRank(model.tier) >= tierRank(wanted.tier as Tier)), access.autoFor))
      .sort((a, b) => tierRank(a.model.tier) - tierRank(b.model.tier) || rank(b.model) - rank(a.model))[0];
    if (like) {
      const why = accountsReason(s, copies, now)?.replaceAll(' · ', ', ');
      return decide(seatsOf([like.model])[0], 'fallback', `${wanted.name} cannot run now${why ? ` (${why})` : ''} – ${like.model.name} stands in`, true);
    }
  }
  return wait(copies.length ? copies : [wanted], wanted);
}

const NEED_TEXT = {
  vision: 'No connected model can read images.',
  computerUse: 'No connected model supports computer use.',
  structured: 'No connected model supports structured answers.',
};
