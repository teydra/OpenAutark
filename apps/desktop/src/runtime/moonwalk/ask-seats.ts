// Which model answers which question of a Moonwalk job, and on which account of the company.
// Nobody is without Moonwalk because one plan or key is missing (Stanislaus, 29.12.2026): each role has one list of what can
// answer right now, best first, and its first entry answers.
//   work, pick-login: Claude Haiku 5.5, then GPT Luna, then the fastest other model that is connected.
//   help: Claude Sonnet 5.6, then the next model stronger than the worker. Without one the worker goes on alone (job.ts).
// A model chosen in Settings › Moonwalk goes before all of them for work and pick-login; while it cannot run, the list is as above.
// Haiku works, because every press is a question and a plan has to last for all of them; Sonnet is asked only where it is stuck.
// Right now: signed in, not cooling, not at its limit or at the share its owner keeps, not locked by the switch for paid use, not
// a model the company avoids. The list is made anew for each question, so an account that drops out makes room for the next.
// For one model a plan goes before a key, because it is paid already.
// Owns: role -> model, effort and account, and the sentence when there is none. Never: sends anything.

import type { RuntimeServices } from '../contracts.ts';
import type { MoonwalkModel } from '../../shared/model/moonwalk.ts';
import type { Account, Effort, ModelInfo } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isChatModel, servesUse } from '../../shared/model/models-uses.ts';
import { PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';
import { endpointFor } from '../engines/http/common.ts';
import { clampEffort } from '../models/efforts.ts';
import { defaultPolicy, excludes } from '../routing/policies.ts';
import { modelAccess, newestOnly, tierRank } from '../routing/pool.ts';
import type { MoonRole } from './types.ts';

export interface MoonSeat {
  account: Account;
  model: ModelInfo;
  effort: Effort;
  /** 'key': streamed straight from the provider. 'plan': through the account's own engine, as every engine turn. */
  way: 'plan' | 'key';
  /** A call here may cost money beyond a plan. */
  pays: boolean;
  /** Asked at OpenAI's Ultrafast speed, for a multiple of the list price (shared/model/moonwalk.ts). */
  fast?: true;
}

/** A provider lists a model with or without its release day behind the name, a service for many providers with the maker before it. */
const SONNET = /^(?:anthropic\/)?claude-sonnet-5[-.]6(?:-\d{8})?$/;
const HAIKU = /^(?:anthropic\/)?claude-haiku-5[-.]5(?:-\d{8})?$/;
const LUNA = /^(?:openai\/)?gpt-[\d.]+-luna\b/i;
const CHOSEN: Record<Exclude<MoonwalkModel, 'auto'>, RegExp> = {
  sonnet: SONNET, sol: /^(?:openai\/)?gpt-6\.2-sol(?:-\d{4}-\d{2}-\d{2})?$/i, astra: /^(?:openai\/)?gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/i,
};

const EFFORT: Record<MoonRole, Effort> = { work: 'low', help: 'low', 'pick-login': 'none' };

/** The app holds no speed of a model, so a small one counts as fast. One on the person's own PC is mostly slower than a service's. */
const SLOWNESS: Record<ModelInfo['tier'], number> = { small: 0, strong: 1, local: 2, frontier: 3 };

/**
 * The seat for a role now. `out`: model and account ids that just failed this question. `last`: the seat of the job's question
 * before; it stays while it can still run and costs nothing extra, so the conversation kept there goes on, but never in the place
 * of the model the person chose. Throws the one sentence the agent gets when no account can do it.
 */
export function pickSeat(s: RuntimeServices, role: MoonRole, out: ReadonlySet<string> = new Set(), last?: MoonSeat): MoonSeat {
  const { seats, locked, chosen } = seatsFor(s, role, out);
  const kept = last && seats.find((one) => !one.pays && one.model.id === last.model.id && one.account.id === last.account.id);
  const seat = kept && (!chosen.length || chosen.includes(kept)) ? kept : seats[0];
  if (!seat) throw noSeat(role, locked);
  return seat;
}

/** Everyone who can answer for this role now, best first. `locked`: someone could, if paid use were on. `chosen`: those of the model chosen in Settings. */
function seatsFor(s: RuntimeServices, role: MoonRole, out: ReadonlySet<string>): { seats: MoonSeat[]; locked: boolean; chosen: MoonSeat[] } {
  const choice = s.settings.get().moonwalk?.model ?? 'auto';
  const access = modelAccess(s, out, 'decision', 'work');
  const avoided = defaultPolicy(s)?.avoid ?? [];
  const models = s.catalog.list().filter((model) => isChatModel(model) && servesUse(model, 'decision') && !excludes(avoided, model));
  const all = models.flatMap((model) => access.autoFor(model).map((account): MoonSeat => ({
    account, model,
    // Only Claude was tested with a login's name and no thinking.
    effort: HAIKU.test(model.model) || SONNET.test(model.model) ? EFFORT[role] : clampEffort('low', model.efforts),
    way: model.provider === 'anthropic' ? 'key' : 'plan', pays: access.pays(model, account),
    ...(choice === 'sol' && CHOSEN.sol.test(model.model) && atOpenAi(account) ? { fast: true as const } : {}),
  })));

  const named = (is: RegExp): MoonSeat[] => all.filter(({ model }) => is.test(model.model)).sort((a, b) => gpt(b) - gpt(a) || cheaper(a, b));
  const others = (rank: (model: ModelInfo) => number): MoonSeat[] => newestOnly(all).sort((a, b) => rank(a.model) - rank(b.model) || cheaper(a, b));

  // Chosen for its speed, so the key that has it goes before a plan that has the model without it.
  const chosen = choice === 'auto' ? [] : named(CHOSEN[choice]).sort((a, b) => Number(b.fast ?? false) - Number(a.fast ?? false));
  const press = [...chosen, ...named(HAIKU), ...named(LUNA), ...others(({ tier }) => SLOWNESS[tier])];
  if (role !== 'help') return { seats: press, locked: models.some((model) => access.lockedFor(model).length > 0), chosen };
  const worker = press[0]?.model;
  const stronger = ({ model }: MoonSeat): boolean => !worker || tierRank(model.tier) > tierRank(worker.tier);
  // Of the stronger ones first what costs nothing extra: help is rare, and its few seconds matter less than its price.
  const rising = others(({ tier }) => tierRank(tier)).sort((a, b) => Number(a.pays) - Number(b.pays));
  return { seats: [...named(SONNET), ...rising].filter(stronger), locked: false, chosen: [] };
}

/** Ultrafast is offered at OpenAI's own address only. */
function atOpenAi(account: Account): boolean {
  if (account.provider !== 'openai') return false;
  try { return new URL(endpointFor(account)).hostname === 'api.openai.com'; } catch { return false; }
}

/** What costs nothing extra first, a plan's own program before a key, then the lower price. */
const cheaper = (a: MoonSeat, b: MoonSeat): number => Number(a.pays) - Number(b.pays) || Number(a.way === 'key') - Number(b.way === 'key')
  || (a.model.relCost ?? 1) - (b.model.relCost ?? 1) || a.model.id.localeCompare(b.model.id);

/** The version of a GPT model, so that of two Lunas the later one answers; 0 for any other. */
const gpt = ({ model }: MoonSeat): number => Number(/^(?:openai\/)?gpt-(\d+(?:\.\d+)?)/i.exec(model.model)?.[1] ?? 0);

/** Why nobody can answer, in one sentence an agent can pass on. */
function noSeat(role: MoonRole, locked: boolean): WorkforceError {
  const who = role === 'help' ? 'No connected AI account has a stronger model to help' : 'No connected AI account can run Moonwalk';
  const lock = locked ? '; the account that could costs extra, and paid use is off in Settings' : '';
  return new WorkforceError('unavailable', `${who} right now${lock}, so this step pressed nothing.`,
    { details: { moonwalk: 'no_account', ...(locked ? { reason: PAID_FALLBACK_OFF } : {}) } });
}
