// Which model answers which question of a Moonwalk job, and on which account of the company.
// Claude Haiku 5.5 works, because every press of a job is a question and a plan has to last for all of them (Stanislaus,
// 29.12.2026: Sonnet for every press costs too much). Claude Sonnet 5.6 is asked only where the worker is stuck. Without Haiku the
// small GPT model of a ChatGPT plan works, else the cheapest model that can decide; the bill line names the one that answered.
// A plan goes before a key, because it is paid already. The lock on paid use and a model the company avoids hold as everywhere.
// Owns: role -> model, effort and account, and the sentence when there is none. Never: sends anything.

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

const ROLES: Record<MoonRole, { model: { name: string; is: RegExp }; effort: Effort }> = {
  work: { model: HAIKU, effort: 'low' },
  help: { model: SONNET, effort: 'low' },
  'pick-login': { model: HAIKU, effort: 'none' },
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
    && want.model.is.test(model.model));
  const seat = (model: ModelInfo, account: Account): MoonSeat => ({
    account, model, effort: model.provider === 'codex' ? 'low' : want.effort,
    way: model.provider === 'anthropic' ? 'key' : 'plan', pays: access.pays(model, account),
  });

  // Help from another small model would be no help, so that role has no stand-in.
  const small = () => (role === 'help' ? [] : models.filter((model) => model.provider === 'codex'));
  const any = () => (role === 'help' ? [] : models.filter((model) => /^(?:claude|anthropic|codex)$/.test(model.provider)));
  if (last && !last.pays) {
    const model = [...tested, ...any()].find((one) => one.id === last.model.id);
    const account = model && access.autoFor(model).find((one) => one.id === last.account.id);
    if (model && account && !access.pays(model, account)) return seat(model, account);
  }

  const seats = tested.flatMap((model) => access.autoFor(model).map((account) => seat(model, account)))
    .sort((a, b) => Number(a.pays) - Number(b.pays) || Number(a.way === 'key') - Number(b.way === 'key'));
  if (seats[0]?.way === 'plan' && !seats[0].pays) return seats[0];
  const entry = smallModel(s, runnableEntries(small(), access.autoFor));
  if (entry?.accounts[0]) {
    const plan = seat(entry.model, entry.accounts[0]);
    if (!plan.pays || !seats[0]) return plan;
  }
  if (seats[0]) return seats[0];
  const other = smallModel(s, runnableEntries(any(), access.autoFor));
  if (other?.accounts[0]) return seat(other.model, other.accounts[0]);
  const locked = [...tested, ...any()].some((model) => access.lockedFor(model).length > 0);
  throw noSeat(role, locked);
}

/** Why nobody can answer, in one sentence an agent can pass on. */
function noSeat(role: MoonRole, locked: boolean): WorkforceError {
  const lock = locked ? '; the account that could costs extra, and paid use is off in Settings' : '';
  return new WorkforceError('unavailable', `No account of this company can run ${ROLES[role].model.name}${role === 'help' ? '' : ' or a small GPT model on a ChatGPT plan'} right now${lock}, so this step pressed nothing.`,
    { details: { moonwalk: 'no_account', ...(locked ? { reason: PAID_FALLBACK_OFF } : {}) } });
}
