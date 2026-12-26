// Which model answers which question of a Moonwalk job, and on which account of the company.
// The work runs on Claude Sonnet 5.6, a login's name is chosen by Claude Haiku 5.5. A company with a ChatGPT plan alone has
// neither, so these two may go to its small GPT model instead; the bill line names the model that really answered.
// The two checks before a risky press never get a stand-in: that no payment slipped through was measured for exactly this pair
// (Sonnet 5.6 at low, Haiku 5.5 at medium). Without an account for one of them the question fails, and the press goes back.
// A plan goes before a key, because it is paid already. The lock on paid use and a model the company avoids hold as everywhere.
// Owns: role -> model, effort and account, and the sentence when there is none. Never: sends anything, or puts another model
// quietly in a check's place.

import type { RuntimeServices } from '../contracts.ts';
import type { Account, Effort, ModelInfo } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isChatModel } from '../../shared/model/models-uses.ts';
import { PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';
import { defaultPolicy, excludes } from '../routing/policies.ts';
import { modelAccess, runnableEntries } from '../routing/pool.ts';
import { smallModel } from '../routing/helper-default.ts';
import type { MoonRole } from './types.ts';

export interface MoonSeat {
  account: Account;
  model: ModelInfo;
  effort: Effort;
  /** 'key': streamed straight from the provider. 'plan': through the plan's own program, as every engine turn. */
  way: 'plan' | 'key';
  /** A call here may cost money beyond a plan. */
  pays: boolean;
}

/** A provider lists a model with or without its release day behind the name; both are the same model. */
const SONNET = { name: 'Claude Sonnet 5.6', is: /^claude-sonnet-5-6(-\d{8})?$/ };
const HAIKU = { name: 'Claude Haiku 5.5', is: /^claude-haiku-5-5(-\d{8})?$/ };

const ROLES: Record<MoonRole, { model: { name: string; is: RegExp }; effort: Effort; standIn: boolean }> = {
  work: { model: SONNET, effort: 'low', standIn: true },
  check: { model: SONNET, effort: 'low', standIn: false },
  'second-check': { model: HAIKU, effort: 'medium', standIn: false },
  'pick-login': { model: HAIKU, effort: 'none', standIn: true },
};

/**
 * The seat for a role now. `out`: model and account ids that just failed this question. `last`: the seat of the job's question
 * before; it stays while it can still run and costs nothing extra, so the conversation kept there goes on. Throws the one
 * sentence the agent gets when no account can do it.
 */
export function pickSeat(s: RuntimeServices, role: MoonRole, out: ReadonlySet<string> = new Set(), last?: MoonSeat): MoonSeat {
  const want = ROLES[role];
  const access = modelAccess(s, out, 'decision', 'work');
  const avoided = defaultPolicy(s)?.avoid ?? [];
  const models = s.catalog.list().filter((model) => isChatModel(model) && !excludes(avoided, model));
  const tested = models.filter((model) => (model.provider === 'claude' || model.provider === 'anthropic')
    && want.model.is.test(model.model) && (want.standIn || model.efforts.includes(want.effort)));
  const seat = (model: ModelInfo, account: Account): MoonSeat => ({
    account, model, effort: model.provider === 'codex' ? 'low' : want.effort,
    way: model.provider === 'anthropic' ? 'key' : 'plan', pays: access.pays(model, account),
  });

  const small = () => models.filter((model) => model.provider === 'codex');
  if (last && !last.pays) {
    const model = [...tested, ...(want.standIn ? small() : [])].find((one) => one.id === last.model.id);
    const account = model && access.autoFor(model).find((one) => one.id === last.account.id);
    if (model && account && !access.pays(model, account)) return seat(model, account);
  }

  const seats = tested.flatMap((model) => access.autoFor(model).map((account) => seat(model, account)))
    .sort((a, b) => Number(a.pays) - Number(b.pays) || Number(a.way === 'key') - Number(b.way === 'key'));
  if (seats[0]?.way === 'plan' && !seats[0].pays) return seats[0];
  if (want.standIn) {
    const entry = smallModel(s, runnableEntries(small(), access.autoFor));
    if (entry?.accounts[0]) {
      const plan = seat(entry.model, entry.accounts[0]);
      if (!plan.pays || !seats[0]) return plan;
    }
  }
  if (seats[0]) return seats[0];
  const locked = [...tested, ...(want.standIn ? small() : [])].some((model) => access.lockedFor(model).length > 0);
  throw noSeat(role, locked);
}

/** Why nobody can answer, in one sentence an agent can pass on. */
function noSeat(role: MoonRole, locked: boolean): WorkforceError {
  const { model, standIn } = ROLES[role];
  const needs = `${model.name}${standIn ? ' or a small GPT model on a ChatGPT plan' : ''}`;
  const lock = locked ? '; the account that could costs extra, and paid use is off in Settings' : '';
  const what = standIn ? 'so this step pressed nothing' : 'so this press could not be checked and was not made';
  return new WorkforceError('unavailable', `No account of this company can run ${needs} right now${lock}, ${what}.`,
    { details: { moonwalk: 'no_account', ...(locked ? { reason: PAID_FALLBACK_OFF } : {}) } });
}
