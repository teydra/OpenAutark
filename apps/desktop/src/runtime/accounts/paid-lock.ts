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
// 09.12.2026 (task 3.4.47, Konrad; Stanislaus wants the API credits of his Claude plans to carry the work once the plans
// run out): a key with plan credits whose organisation has no payment method (Account.prepaidOnly – the person's or an
// agent's mark after checking the Console) cannot spend beyond what it holds, so with paid use off it is no paid key – but
// only when the catalog and a current quota reading prove all enabled plans eligible for the request are exhausted.
// Otherwise it waits ('plan_first'), including when there are no applicable plans, or applicability/quota is unknown.
// Callers without this evidence (including no-paid helpers) always keep the exception closed.
// A used-up balance cools it like every credits key (engines/http/common.ts creditError, a day). Paid use on: unchanged.
// Owns: this rule, its error (code 'unavailable', details.reason paid_fallback_off) and its words. Never: I/O, picks an
// account, reads a key, or changes the setting.

import type { Account, AccountLimits, ModelInfo } from '../../shared/model/providers.ts';
import { accountCharge, extraUsageOf, PROVIDER_EXTRA_USAGE_GUIDE } from '../../shared/model/charge.ts';
import { windowApplies, windowScope } from '../../shared/model/plan-quota.ts';
import { WorkforceError, type WorkforceErrorData } from '../../shared/errors.ts';
import { cleanLabel } from './plan-hold.ts';
import { mergeLimits } from './limits.ts';

/** details.reason of every error of this lock. */
export const PAID_FALLBACK_OFF = 'paid_fallback_off';
/** Where the person changes it, as every message of the lock says. */
export const PAID_SETTING = 'settings.json routing.allowPaidFallback';

/** What a call would cost beyond a plan: billed per use, a used-up plan's paid extra usage, or an account of unknown billing. */
export type PaidCause = 'pay_per_use' | 'extra_usage' | 'extra_usage_unverified' | 'unclassified' | 'plan_first';

/** The settings service (or any reader of the current settings). */
export interface PaidSettings { get(): { routing?: { allowPaidFallback?: boolean } } }

const CAUSE_TEXT: Record<PaidCause, string> = {
  pay_per_use: 'is billed per use',
  extra_usage: 'has used up its included quota and could run on paid extra usage',
  extra_usage_unverified: 'has no current reading with included quota left, so paid extra usage cannot be ruled out',
  unclassified: 'has no known billing and counts as paid',
  plan_first: 'holds prepaid credits that serve only once every plan is out of quota',
};
/** The sign-in kinds whose billing accountCharge knows; any other counts as paid. */
const KNOWN_AUTH: ReadonlySet<string> = new Set(['cli', 'api_key', 'env', 'local', 'none']);

/** The setting as it stands now. Only an explicit true allows paid use; settings that cannot be read allow nothing. */
export function paidAllowed(settings: PaidSettings | undefined): boolean {
  try { return settings?.get().routing?.allowPaidFallback === true; } catch { return false; }
}

/** A window at 100 % that has not reset (an unknown reset counts as not reset), or a provider that reports calls on extra usage. */
function includedGone(account: Pick<Account, 'limits'>, now: number, model?: string): boolean {
  if ((account.limits?.overageUntil ?? 0) > now) return true;
  return (account.limits?.windows ?? []).some((window) => window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now) && windowApplies(window.name, model));
}

/**
 * What a call on `account` running `model` (the provider's model id) would cost beyond a plan now; undefined = a plan's
 * included quota, or free. For the prepaid exception `plansLeft` must stay true unless allApplicablePlansExhausted proved otherwise.
 */
export function paidCause(account: Account | undefined, now: number, model?: string, plansLeft = true): PaidCause | undefined {
  if (!account || !KNOWN_AUTH.has(account.auth)) return 'unclassified';
  const charge = accountCharge(account);
  if (charge === 'paid') return 'pay_per_use';
  // 3.4.47: credits whose organisation cannot pay more stop at their balance – after every plan, never before one
  if (account.credits && account.prepaidOnly && charge === 'plan') return plansLeft ? 'plan_first' : undefined;
  // A credits label is not a provider-enforced stop. A key may continue on purchased credits once included credits run out.
  // Likewise a CLI quota snapshot cannot bound the cost of the next native turn, which can do multiple provider requests.
  if (account.credits && charge === 'plan') return 'extra_usage_unverified';
  if (charge === 'plan') {
    if (includedGone(account, now, model)) return 'extra_usage';
    // 08.12.2026: a plan whose provider bills no extra usage (charge.ts extraUsageOf – Gemini, Grok, Kimi …) stops at its limit
    // instead of charging, so a missing reading cannot hide a cost. Before, such ACP plans report no windows and never ran a turn.
    if (account.auth === 'cli' && !extraUsageOf(account).ok) return undefined;
    const windows = account.limits?.windows.filter((reading) => windowApplies(reading.name, model));
    if (!windows?.length || windows.some((reading) => !Number.isFinite(reading.usedPercent) || (reading.resetsAt !== undefined && reading.resetsAt <= now))) return 'extra_usage_unverified';
  }
  return undefined;
}

// Match the monitor's 5-minute reserve cadence plus its 2-minute stale allowance; old quiet-period snapshots are not proof.
export const PREPAID_QUOTA_MAX_AGE_MS = 7 * 60_000;

function explicitExhaustion(account: Account, now: number): boolean {
  const limits = account.limits;
  if ((account.state !== 'ok' && account.state !== 'cooling') || account.hold || !limits || limits.stale) return false;
  return limits.windows.some((window) => {
    const at = limits.accountWideReadAt?.[window.name];
    return window.usedPercent === 100 && !windowScope(window.name)
      && at !== undefined && Number.isFinite(at) && at <= now && now - at <= PREPAID_QUOTA_MAX_AGE_MS
      && window.resetsAt !== undefined && Number.isFinite(window.resetsAt) && window.resetsAt > now;
  });
}

/**
 * Positive proof only: at least one enabled plan is applicable, and every applicable plan is explicitly out of
 * account-wide quota. Use the complete catalog (including unavailable models) and the account's own model associations.
 * A missing catalog entry for an enabled plan is unknown; health, transient excludes and ranking never prove ineligibility.
 */
export function allApplicablePlansExhausted(
  accounts: readonly Account[], models: readonly ModelInfo[], now: number,
  eligible: (model: ModelInfo) => boolean | undefined,
): boolean {
  let applicable = false;
  for (const account of accounts) {
    if (!account.enabled || account.credits || accountCharge(account) !== 'plan') continue;
    const listed = models.filter((model) => model.provider === account.provider && model.accounts.includes(account.id));
    if (!listed.length || models.some((model) => model.provider === account.provider && !model.accounts.length && eligible(model) !== false)) return false;
    const matches = listed.map(eligible);
    if (matches.includes(undefined)) return false;
    if (!matches.includes(true)) continue;
    applicable = true;
    if (!explicitExhaustion(account, now)) return false;
  }
  return applicable;
}

/** The accounts a call on `model` may use under the setting as it stands now; `plans`: lack of positive exhaustion proof (unknown: true). */
export function withinPlan<T extends Account>(settings: PaidSettings | undefined, accounts: readonly T[], now: number, model?: string, plans = true): T[] {
  return paidAllowed(settings) ? [...accounts] : accounts.filter((account) => paidCause(account, now, model, plans) === undefined);
}

/** When a plan whose included quota is gone has it again; undefined when no reset is known (or nothing holds it). */
export function includedAgainAt(account: Pick<Account, 'limits'>, now: number, model?: string): number | undefined {
  const resets = (account.limits?.windows ?? [])
    .filter((window) => window.usedPercent >= 100 && window.resetsAt !== undefined && window.resetsAt > now && windowApplies(window.name, model))
    .map((window) => window.resetsAt!);
  const overage = account.limits?.overageUntil;
  if (overage !== undefined && overage > now) resets.push(overage);
  return resets.length ? Math.max(...resets) : undefined;
}

/** Why only paid use could run a model now, from what holds its accounts – for a route's reason (no " · " inside). */
export function lockedWhy(causes: readonly PaidCause[]): string {
  if (causes.every((cause) => cause === 'pay_per_use')) return 'only a pay-per-use key runs it';
  if (causes.every((cause) => cause === 'extra_usage')) return 'only paid extra usage would run it';
  if (causes.every((cause) => cause === 'plan_first')) return 'its prepaid credits serve only once every plan is out of quota';
  if (causes.includes('extra_usage_unverified')) return 'no eligible plan reports included quota left, or its key can also spend paid credits';
  return 'only paid use would run it';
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

/** The moment of a check, the provider's model id, what the refusal's details carry besides, and (3.4.47) lack of positive exhaustion proof – absent: true. */
export interface PaidCheck { now: number; model?: string; details?: Pick<PaidDetails, 'fallback'>; plansLeft?: boolean }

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
  const cause = paidCause(account, at.now, at.model, at.plansLeft);
  if (cause) throw accountPaidError(account, cause, purpose, at);
}

/**
 * Why a call that already runs has to stop: the provider's reading that arrived during it (`limits`) shows it on paid extra
 * usage, or about to be – while paid use is off. Undefined = it goes on.
 */
export function paidSince(settings: PaidSettings | undefined, account: Account, limits: AccountLimits, at: PaidCheck): PaidCause | undefined {
  return paidAllowed(settings) ? undefined : paidCause({ ...account, limits: mergeLimits(account.limits, limits) }, at.now, at.model, at.plansLeft);
}

/** Calls `fn` each time paid use is switched on, so what waited for it goes on at once; returns the unsubscribe. */
export function onPaidSwitchedOn(bus: { on(event: 'settings.updated', listener: () => void): () => void }, settings: PaidSettings | undefined, fn: () => void): () => void {
  let on = paidAllowed(settings);
  return bus.on('settings.updated', () => {
    const was = on;
    on = paidAllowed(settings);
    if (on && !was) fn();
  });
}

/** An error (or a turn result's error) that is this lock's refusal. */
export function isPaidLock(error: Pick<WorkforceErrorData, 'details'> | { details?: Record<string, unknown> } | undefined): boolean {
  return error?.details?.reason === PAID_FALLBACK_OFF;
}
