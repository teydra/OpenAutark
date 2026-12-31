// The cost lock of settings.json routing.allowPaidFallback. False (the default) means: no plan runs on into paid extra usage
// (Claude Code, Codex past a used-up window – whatever Autark's own switch says, the provider's may be on), no command line
// signed in with an API key works (Autark finds such a login on the PC by itself, nobody handed it over), and no account
// nobody can classify. Before 30.11.2026 (feedback 3EF84743) `false` was only a preference and a plan at its limit spent.
// 31.12.2026 (2.1.381: a key is connected to be used, so connecting it is the yes): an API
// or environment key connected here is never held back, for agents' work, media, speech and hearing alike, whoever connected
// it. "Not this one" is said at the key: its account switched off, or its connection kept to other uses. Plans still go first
// (routing/router.ts). Before, a key waited for a second yes at the key, so a free credit lay unused without a word.
// Two questions, two functions. paidCause: does the lock hold this call back? costCause: would it cost beyond a plan? The second
// ranks plans before keys, and keeps a call that may never pay (`allowPaid: false`, PaidCheck.free) off keys too.
// Consulted twice: where accounts are chosen (routing/pool.ts and the pickers of media, speech, embeddings and listening –
// withinPlan) and again right before every external call or job start (assertChargeAllowed), which reads the setting that
// holds now – a route, a stored session or a choice from before it was switched off is no way around it.
// Owns: this rule, its error (code 'unavailable', details.reason paid_fallback_off) and its words. Never: I/O, picks an
// account, reads a key, or changes the setting.

import type { Account, AccountLimits } from '../../shared/model/providers.ts';
import { accountCharge, extraUsageOf, onKey, PROVIDER_EXTRA_USAGE_GUIDE } from '../../shared/model/charge.ts';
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
export function costCause(account: Account | undefined, now: number, model?: string): PaidCause | undefined {
  if (!account || !KNOWN_AUTH.has(account.auth)) return 'unclassified';
  const charge = accountCharge(account);
  if (charge === 'paid') return 'pay_per_use';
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

/** Why the lock holds a call on `account` back while paid use is off; undefined = it may run. A connected key always may. */
export function paidCause(account: Account | undefined, now: number, model?: string): PaidCause | undefined {
  return account && onKey(account) ? undefined : costCause(account, now, model);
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

/** The moment of a check, the provider's model id and what the refusal's details carry besides; `free`: a call that may never cost anything, on a connected key neither (costCause). */
export interface PaidCheck { now: number; model?: string; details?: Pick<PaidDetails, 'fallback'>; free?: true }

const causeAt = (account: Account | undefined, at: PaidCheck): PaidCause | undefined => (at.free ? costCause : paidCause)(account, at.now, at.model);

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
