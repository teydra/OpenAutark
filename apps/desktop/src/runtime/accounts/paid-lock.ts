// 30.11.2026 (feedback 3EF84743, Konrad): the hard cost lock of settings.json routing.allowPaidFallback. False (the
// default) means no call that costs money beyond a plan: no API or environment key, no CLI signed in with an API key
// (shared/model/charge.ts accountCharge 'paid'), no plan's paid extra usage (Claude Code, Codex past a used-up window –
// whatever Autark's own switch says, the provider's may be on) and no account nobody can classify. Until then `false` was
// a preference: with the plan at its limit, split and task turns went to a stored OpenAI key. Nothing releases it but the
// setting: no stored key, pin, start model, Settings choice, stand-in, retry, resumed session, split or task. True keeps
// the behaviour from before. A key with monthly API credits may spend beyond them and is locked too.
// Consulted twice: where accounts are chosen (routing/pool.ts and the pickers of media, speech, embeddings and listening –
// withinPlan) and again right before every external call or job start (assertChargeAllowed), which reads the setting that
// holds now – a route, a stored session or a choice from before it was switched off is no way around it.
// 14.12.2026 (the CEO: a plan at its limit goes on with the included API credit by itself): a key with plan credits whose
// organisation has no payment method (Account.prepaidOnly – the mark somebody sets after checking the Console) cannot spend
// beyond what it holds, so it is no paid key; routing takes it after the plans (account-order.ts). Since 22.12.2026 (3.1.44)
// only the person sets that mark while paid use is off, as only their click switches paid use on: the setting is their no to
// spending, so no agent takes either way round it, in Trust AI mode too (rpc/handlers/providers.ts, security/person-click.ts).
// A used-up balance cools it like every credits key (engines/http/common.ts creditError, a day). Paid use on: unchanged.
// 22.12.2026 (2.1.112): a key a person entered here themselves pays for the agents' own work (turns, helper calls, the call
// voice) without a second yes – entering it was the yes; plans still go first (routing/router.ts). "Off" is said at the key:
// its account switched off, or its connection kept to other uses. A key an agent connected or swapped, settings.json brought
// or nobody recorded keeps the lock until the person switches it on at the key. workCause is that rule; what a plan would bill on its
// own (extra usage), a CLI signed in with a key, an account nobody can classify, media and speech keep the lock as it was.
// 30.12.2026 (18.1.15): the key of a provider that only hears (Deepgram), entered by a person, is let through the same way:
// hearing them is all it can do. One an agent connected keeps the lock until the person switches it on at the key.
// Owns: this rule, its error (code 'unavailable', details.reason paid_fallback_off) and its words. Never: I/O, picks an
// account, reads a key, or changes the setting.

import { HEARING_ONLY_PROVIDERS, type Account, type AccountLimits } from '../../shared/model/providers.ts';
import { accountCharge, enteredKey, extraUsageOf, PROVIDER_EXTRA_USAGE_GUIDE } from '../../shared/model/charge.ts';
import { hasPools, POOLS, quotaResetAt, windowApplies } from '../../shared/model/plan-quota.ts';
import { WorkforceError, type WorkforceErrorData } from '../../shared/errors.ts';
import { cleanLabel } from './plan-hold.ts';
import { mergeLimits } from './limits.ts';

/** details.reason of every error of this lock. */
export const PAID_FALLBACK_OFF = 'paid_fallback_off';
/** Where the person changes it, as every message of the lock says. */
export const PAID_SETTING = 'settings.json routing.allowPaidFallback';

/** What a call would cost beyond a plan: billed per use, a used-up plan's paid extra usage, or an account of unknown billing. */
export type PaidCause = 'pay_per_use' | 'extra_usage' | 'extra_usage_unverified' | 'unclassified';

/** The settings service (or any reader of the current settings). */
export interface PaidSettings { get(): { routing?: { allowPaidFallback?: boolean } } }

const CAUSE_TEXT: Record<PaidCause, string> = {
  pay_per_use: 'is billed per use',
  extra_usage: 'has used up its included quota and could run on paid extra usage',
  extra_usage_unverified: 'has no current reading with included quota left, so paid extra usage cannot be ruled out',
  unclassified: 'has no known billing and counts as paid',
};
/** The sign-in kinds whose billing accountCharge knows; any other counts as paid. */
const KNOWN_AUTH: ReadonlySet<string> = new Set(['cli', 'api_key', 'env', 'local', 'none']);

/** The setting as it stands now. Only an explicit true allows paid use; settings that cannot be read allow nothing. */
export function paidAllowed(settings: PaidSettings | undefined): boolean {
  try { return settings?.get().routing?.allowPaidFallback === true; } catch { return false; }
}

/** A window at 100 % that has not reset (an unknown reset counts as not reset), or a provider that reports calls on extra usage.
 *  A plan with two pools (1.9.5) is gone as a whole (no model named) only when both are. */
function includedGone(account: Pick<Account, 'limits'>, now: number, model?: string): boolean {
  if ((account.limits?.overageUntil ?? 0) > now) return true;
  if (!model && hasPools(account.limits)) return POOLS.every(([, one]) => includedGone(account, now, one));
  return (account.limits?.windows ?? []).some((window) => window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now) && windowApplies(window.name, model, account.limits));
}

/**
 * What a call on `account` running `model` (the provider's model id) would cost beyond a plan now; undefined = a plan's
 * included quota, or free.
 */
export function paidCause(account: Account | undefined, now: number, model?: string): PaidCause | undefined {
  if (!account || !KNOWN_AUTH.has(account.auth)) return 'unclassified';
  const charge = accountCharge(account);
  if (charge === 'paid') return HEARING_ONLY_PROVIDERS.includes(account.provider) && enteredKey(account) ? undefined : 'pay_per_use';
  // 3.4.47: credits whose organisation cannot pay more stop at their balance
  // A credits label is not a provider-enforced stop. A key may continue on purchased credits once included credits run out.
  // Likewise a CLI quota snapshot cannot bound the cost of the next native turn, which can do multiple provider requests.
  if (account.credits && charge === 'plan') return account.prepaidOnly ? undefined : 'extra_usage_unverified';
  if (charge === 'plan') {
    if (includedGone(account, now, model)) return 'extra_usage';
    // 08.12.2026: a plan whose provider bills no extra usage (charge.ts extraUsageOf – Gemini, Grok, Kimi …) stops at its limit
    // instead of charging, so a missing reading cannot hide a cost. Before, such ACP plans report no windows and never ran a turn.
    if (account.auth === 'cli' && !extraUsageOf(account).ok) return undefined;
    const windows = account.limits?.windows.filter((reading) => windowApplies(reading.name, model, account.limits));
    if (!windows?.length || windows.some((reading) => !Number.isFinite(reading.usedPercent) || (reading.resetsAt !== undefined && reading.resetsAt <= now))) return 'extra_usage_unverified';
  }
  return undefined;
}

/** The same for the agents' own work: a key a person entered here themselves (charge.ts enteredKey) is meant for it. */
export function workCause(account: Account | undefined, now: number, model?: string): PaidCause | undefined {
  return account && enteredKey(account) ? undefined : paidCause(account, now, model);
}

/** The accounts a call on `model` may use under the setting as it stands now. */
export function withinPlan<T extends Account>(settings: PaidSettings | undefined, accounts: readonly T[], now: number, model?: string): T[] {
  return paidAllowed(settings) ? [...accounts] : accounts.filter((account) => paidCause(account, now, model) === undefined);
}

/** When a plan whose included quota is gone has it again; undefined when no reset is known (or nothing holds it). */
export function includedAgainAt(account: Pick<Account, 'limits'>, now: number, model?: string): number | undefined {
  const back = Math.max(quotaResetAt(account.limits, now, model) ?? 0, account.limits?.overageUntil ?? 0);
  return back > now ? back : undefined;
}

/** The words every refusal of the lock starts with (the error id stands in them for logs, runs and split results). */
export const paidOffText = (what: string): string => `Paid use is off (${PAID_FALLBACK_OFF}): ${what}`;
/** How it goes on – the end of every refusal. */
export const PAID_HINT = `It goes on when a plan has quota again, or when ${PAID_SETTING} is true. ${PROVIDER_EXTRA_USAGE_GUIDE}`;

/** The refusal of a connected app's priced tool (apps/tools.ts): no plan covers it, so only the setting opens it. */
export const pricedCallText = (what: string): string => `${paidOffText(`${what}, so it cannot run under the current paid-use setting`)}. It goes on when ${PAID_SETTING} is true.`;

/** What the refusal carries besides its reason; `fallback`: nothing was sent, so a free route may serve (media/generate-http.ts mayFallBack). */
export interface PaidDetails { purpose?: string; cause?: PaidCause; accountId?: string; fallback?: true; quotaWait?: true }

/** The lock's refusal: an outage the platform's own retries wait out (never details.setup), with the reset as its retry hint when one is known. */
export function paidOffError(what: string, details: PaidDetails = {}, retryAfterMs?: number): WorkforceError {
  return new WorkforceError('unavailable', `${paidOffText(what)}. ${PAID_HINT}`, {
    details: { reason: PAID_FALLBACK_OFF, ...details },
    ...(retryAfterMs !== undefined && retryAfterMs > 0 ? { retryAfterMs } : {}),
  });
}

/** The moment of a check, the provider's model id and what the refusal's details carry besides; `work`: the agents' own work (workCause). */
export interface PaidCheck { now: number; model?: string; details?: Pick<PaidDetails, 'fallback'>; work?: true }

const causeAt = (account: Account | undefined, at: PaidCheck): PaidCause | undefined => (at.work ? workCause : paidCause)(account, at.now, at.model);

/** The refusal for one account (its label without e-mail addresses; never a key). */
export function accountPaidError(account: Account | undefined, cause: PaidCause, purpose: string, at: PaidCheck): WorkforceError {
  const label = account ? cleanLabel(account.label, account.email) : 'the account';
  const back = account && cause === 'extra_usage' ? includedAgainAt(account, at.now, at.model) : undefined;
  return paidOffError(`${label} ${CAUSE_TEXT[cause]}, so this ${purpose} cannot continue under the current paid-use setting`,
    { purpose, cause, ...(account ? { accountId: account.id } : {}), ...((cause === 'extra_usage' || cause === 'extra_usage_unverified') && !account?.credits ? { quotaWait: true as const } : {}), ...at.details }, back === undefined ? undefined : back - at.now);
}

/**
 * The check right before an external call or job start: throws the lock's refusal when the setting – read now – does not
 * allow what the call on `account` running `model` would cost. `purpose` names the call in the message ("turn", "transcription").
 */
export function assertChargeAllowed(settings: PaidSettings | undefined, account: Account | undefined, purpose: string, at: PaidCheck): void {
  if (paidAllowed(settings)) return;
  const cause = causeAt(account, at);
  if (cause) throw accountPaidError(account, cause, purpose, at);
}

/**
 * Why a call that already runs has to stop: the provider's reading that arrived during it (`limits`) shows it on paid extra
 * usage, or about to be – while paid use is off. Undefined = it goes on.
 */
export function paidSince(settings: PaidSettings | undefined, account: Account, limits: AccountLimits, at: PaidCheck): PaidCause | undefined {
  return paidAllowed(settings) ? undefined : causeAt({ ...account, limits: mergeLimits(account.limits, limits) }, at);
}

/** An error (or a turn result's error) that is this lock's refusal. */
export function isPaidLock(error: Pick<WorkforceErrorData, 'details'> | { details?: Record<string, unknown> } | undefined): boolean {
  return error?.details?.reason === PAID_FALLBACK_OFF;
}
