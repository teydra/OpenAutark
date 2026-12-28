// What a failed engine attempt says about its account, and the consequence for that account – one
// source for agent turns (agents/turn.ts) and helper calls (decision/engine-runner.ts; audit 23.10.2026:
// a failed helper call recorded nothing, so a signed-out, used-up or missing account stayed 'ok' for the
// router and every later helper call first spent a failing attempt on it).
//   limit → cooling with the provider's retry hint or LIMIT_COOLDOWN_MS (a model's own used-up window,
//     e.g. weekly-opus, only keeps that model away until its reset – the account stays). AF-024 (Autark-Plus): a daily
//     quota the provider named (engines/quota-wait.ts) is kept as a used-up "1d" window until its reset, "1d-<model>"
//     when it is the model's own. 1.9.5: on a plan with two pools (Google Antigravity) the limit is the pool's of the model
//     that ran: a used-up window of that pool, so the other pool's models go on;
//   10.12.2026 a refused key (HTTP 401: details.keyRefused, engines/http/common.ts) → needs_login, no cooling: trying again
//     cannot help, so routing, the waiting banner and Settings › Models say "key refused" until the key is replaced
//     (AccountService.replaceKey) or the account is switched off and on again;
//   a Codex/Claude Code plan signed out → needs_login, and once per sign-out (B-047 D10) the sign-in work
//     (accounts/relogin.ts: a task for an agent, or the person's to-do) – without that service one notification
//     when the caller can send one. The service comes from the deps or, for callers whose deps do not carry it
//     (the helper calls of decision/engine-runner.ts, which often meet a sign-out first), from the account
//     service it is attached to (attachRelogin, by Relogin.watch – keyed by that instance, so runtimes never mix);
//     B-091: the account service's own check reports a sign-out it finds the same way (reportSignedOut);
//   CLI confirmed missing ("… is not installed.") → error;
//   06.12.2026 a provider refused the plan – a payment problem, or (10.12.2026) no valid licence (engines/billing.ts,
//     details.billing and details.why) → switched off with a 'billing' hold, its why and its words (AccountService.setHold),
//     once a to-do for the person; the next turn that succeeds on it
//     clears the hold (recordAccountSuccess – the person switches it on again after paying, or an agent with accounts.update);
//   09.12.2026 a server on this PC that did not answer at all (Ollama stopped: details.unreachable, engines/http/common.ts noAnswer)
//     → state 'unreachable', no cooling – Settings says "Not running", the monitor asks again (monitor.ts); the turn still fails over once;
//   09.12.2026 (Sara 0.3.43, task 22.4.6): a cloud provider that did not answer at all (one connection that failed in 0.6 s on a loaded
//     host) cools nothing the first NO_ANSWERS_TO_COOL - 1 times in a row – one failed connection says nothing about the provider, and a
//     5-minute pause of the only account held all work; the turn still fails over once and its wake backs off (dispatch-runs.ts againAt).
//     The NO_ANSWERS_TO_COOL-th in a row without a success between (recordAccountSuccess resets it) is an outage: the short cooling, so
//     helper calls skip the account, fresh wakes wait at the gate and the banner says why (Felix's review of #500). What the provider
//     said (overloaded, a 5xx, a 429) cools at once, as before;
//   anything else unavailable (overload, a CLI that could not start, a rejected or missing
//     API key – 401/403 may concern one model only; B-059: a provider overloaded or unreachable,
//     engines/provider-outage.ts) → a short cooling; failing again after it, with no success between, is no short pause any
//     more: LIMIT_COOLDOWN_MS each time, so another model stands in (22.12.2026, 2.1.112: routing/router.ts waits out only a short one);
//   a timeout is the turn's own (B-075: a cold Codex app-server that did not open the thread in time) → nothing.
// B-080: a failure of our own engine process (the local app-server not answering in time or its connection closing while a turn
// opened or started – details.local –, a stall – details.stalled)
// changes nothing about the account: it still counts as an overload, so the turn fails over once and keeps its outage
// handling, but no account cools. Only what a provider said (a limit, signed out, overloaded) or a cloud provider unreachable
// NO_ANSWERS_TO_COOL times in a row cools one.
// B-059: whether any account that can run an agent turn is usable now (turnAccountUsable) and when the first is free again
// (turnAccountFreeAt) – Einfach-Runde 2 point 3: the dispatcher's one gate waits for it (agents/dispatch-gate.ts); a
// media-only account (B-058) never counts.
// Owns: this classification and these consequences. Never: failover or routing (the callers decide),
// a second notification for the same sign-out (markUnavailable says whether the state changed).

import { holdRefusal, MEDIA_ONLY_PROVIDERS, type Account, type AccountHold, type AccountLimits, type ModelInfo } from '../../shared/model/providers.ts';
import { isPlanProvider, isUsableState } from '../../shared/model/plan-roles.ts';
import { hasPools, modelPool, modelScope } from '../../shared/model/plan-quota.ts';
import type { AccountService, Clock, NotificationService } from '../contracts.ts';
import type { ReloginService } from '../contracts/relogin.ts';
import type { EngineTurnResult } from '../engines/types.ts';
import { quotaOf } from '../engines/quota-wait.ts';
import { localRuntime } from '../engines/provider-outage.ts';
import { blockedUntil, engineFor, isHealthy, modelOnlyLimit } from './candidates.ts';
import { movedCodexHome } from './turn-reports.ts';
import { isPaidLock } from './paid-lock.ts';

/** The hold's `why` from a billing error's details: any refusal but a payment ('licence', 'verify' – 20.12.2026). */
function holdWhy(why: unknown): { why?: NonNullable<AccountHold['why']> } {
  return why === 'licence' || why === 'verify' ? { why } : {};
}

export const LIMIT_COOLDOWN_MS = 15 * 60_000;
export const OVERLOAD_COOLDOWN_MS = 5 * 60_000;
/** Floor for provider retry hints of 0 (a reset "now"), so retries never spin on a used-up plan. */
export const MIN_COOLDOWN_MS = 60_000;
/** 06.12.2026: a payment problem where the account service keeps no hold (a test fake, an older service) – tried again in 6 h. */
export const BILLING_COOLDOWN_MS = 6 * 60 * 60_000;
const SIGNED_OUT = /not signed in|not logged in|sign in|api key/i;
/** Only the unambiguous message: "Codex is not installed or could not start." also covers a slow or crashed start. */
const NOT_INSTALLED = /\bis not installed\.?$/i;
/** The account fails here only because its program is not on this PC; that says nothing about its login. */
export const programMissing = (account: Pick<Account, 'state' | 'checkMessage'>): boolean => account.state === 'error' && NOT_INSTALLED.test(account.checkMessage ?? '');

export type AccountFailure = 'limit' | 'signed_out' | 'missing' | 'overload' | 'billing' | 'gone';
/** 11.12.2026: how long a model the provider called gone (404 "no longer available to new users") stays out for that account – then one call tries it again. */
export const GONE_MODEL_MS = 24 * 60 * 60_000;

/** B-047 D10: the sign-in work of an account service instance (see the header); returns the detach function. */
const attached = new WeakMap<object, ReloginService>();
/** 22.4.6: a cloud account's requests that got no answer at all, in a row (by account id); a success resets it. */
const noAnswers = new Map<string, number>();
/** Per account service, until when an account cooled after its last overload; a success ends it. Failing again once that is over is a lasting outage. */
const overloads = new WeakMap<object, Map<string, number>>();
const overloadsOf = (accounts: object): Map<string, number> => overloads.get(accounts) ?? overloads.set(accounts, new Map()).get(accounts)!;
/** The no-answers in a row that make an outage: then the short cooling (see the header). */
export const NO_ANSWERS_TO_COOL = 3;
export function attachRelogin(accounts: object, relogin: ReloginService): () => void {
  attached.set(accounts, relogin);
  return () => { if (attached.get(accounts) === relogin) attached.delete(accounts); };
}

/** What a failed attempt says about its account; undefined when the model or the turn failed, not the account. */
export function accountFailure(result: EngineTurnResult): AccountFailure | undefined {
  if (result.stop === 'limit' || (result.stop === 'error' && result.error?.code === 'rate_limited')) return 'limit';
  if (result.stop !== 'error' || result.error?.code !== 'unavailable') return undefined;
  if (isPaidLock(result.error)) return 'overload'; // 30.11.2026: the cost lock's refusal (its words may name an API key): another account may go on
  if (result.error.details?.modelGone === true) return 'gone'; // 11.12.2026: the provider says this model is not there for this account (engines/http/common.ts goneError)
  if (result.error.details?.billing === true) return 'billing'; // 06.12.2026: before SIGNED_OUT – the provider's words may say 'account'
  if (SIGNED_OUT.test(result.error.message)) return 'signed_out';
  return NOT_INSTALLED.test(result.error.message) ? 'missing' : 'overload';
}

/**
 * 11.12.2026 (#620 leftover): a failed attempt's words for a person – its own message, then what the provider said when it
 * refused the request (details.providerSaid: the HTTP engines, redacted and cut) – so "Could not reach the model" is never
 * all a card or a test shows when the provider had more to say. One wording for the account test (try-turn.ts) and the
 * "chosen model did not run" card (agents/turn.ts). A limit (HTTP 429) carries the provider's words too, after its own line.
 */
export function failureWhy(error: { message?: string; details?: Record<string, unknown> } | undefined): string {
  return [error?.message, providerQuote(error?.details)].filter(Boolean).join(' ');
}

/** "The provider said: “…”" – the words of a refused request (details.providerSaid), '' when it said none. */
export function providerQuote(details: Record<string, unknown> | undefined): string {
  return typeof details?.providerSaid === 'string' && details.providerSaid ? `The provider said: “${details.providerSaid}”` : '';
}

export interface FailureDeps {
  accounts: Pick<AccountService, 'get' | 'markLimited' | 'markUnavailable'> & Partial<Pick<AccountService, 'setHold' | 'updateLimits'>>;
  clock: Clock;
  /** The "Sign in to …" to-do; without it the account's state alone shows the sign-in (Settings). */
  notifications?: Pick<NotificationService, 'notify'>;
  /** B-047 D10: the sign-in work (a task or the person's to-do) instead of the notification. */
  relogin?: ReloginService;
}

/**
 * Records what a failed attempt on `account` running `model` (the provider's model id) says about the
 * account; returns the failure (undefined: nothing to record). Errors of the account service propagate.
 */
export function recordAccountFailure(deps: FailureDeps, account: Account, model: string, result: EngineTurnResult): AccountFailure | undefined {
  const failure = accountFailure(result);
  if (!failure) return undefined;
  if (isPaidLock(result.error)) return failure; // 30.11.2026 (feedback 3EF84743): the person's setting refused – nothing about the account changed
  if (account.provider === 'codex') {
    const current = deps.accounts.get(account.id);
    if (!current || movedCodexHome(account, current)) return failure; // still fail over, but do not cool or sign out the new login
  }
  if (failure === 'gone') { // that model only: a used-up window of its own (like weekly-opus) keeps routing off it for a day; the account serves the others
    const window = goneWindow(model, deps.clock.now());
    if (window && deps.accounts.updateLimits) deps.accounts.updateLimits(account.id, window);
    return failure;
  }
  // Only Codex/Claude Code plans have a sign-in to repeat (Settings › Sign in), so only they get needs_login.
  const signIn = failure === 'signed_out' && account.auth === 'cli' && isPlanProvider(account.provider);
  const refusedKey = failure === 'signed_out' && (account.auth === 'api_key' || account.auth === 'env') && result.error?.details?.keyRefused === true;
  if (signIn || refusedKey || failure === 'missing') {
    const changed = deps.accounts.markUnavailable(account.id, signIn ? 'needs_login' : refusedKey ? 'key_refused' : 'error');
    if (changed && signIn) reportSignedOut(deps, account);
    return failure;
  }
  if (failure === 'billing') {
    const message = typeof result.error?.details?.said === 'string' ? result.error.details.said : undefined;
    const hold: AccountHold = { reason: 'billing', ...holdWhy(result.error?.details?.why), since: deps.clock.now(), ...(message ? { message } : {}) };
    if (deps.accounts.setHold?.(account.id, hold)) reportBilling(deps, account, hold);
    else if (!deps.accounts.setHold) deps.accounts.markLimited(account.id, deps.clock.now() + BILLING_COOLDOWN_MS); // a service without holds: a long cooling
    return failure;
  }
  if (failure === 'overload' && result.error?.details?.unreachable === true) { // 09.12.2026: a request that got no answer at all (see the header)
    if (localRuntime(account)) { deps.accounts.markUnavailable(account.id, 'unreachable'); return failure; } // (Sara 0.3.42) a server on this PC that does not answer is not running – its own state
    const inRow = (noAnswers.get(account.id) ?? 0) + 1;
    noAnswers.set(account.id, inRow);
    if (inRow < NO_ANSWERS_TO_COOL) return failure; // still an overload for the caller: one failover; the account stays 'ok', its wake backs off (againAt)
  }
  const now = deps.clock.now();
  // A daily quota names its own scope; a pool that is also empty cannot explain it away.
  const isDaily = failure === 'limit' && quotaOf(result.error?.details)?.daily;
  if (failure === 'limit' && !isDaily) {
    const fresh = deps.accounts.get(account.id);
    if (fresh && modelOnlyLimit(fresh, now, model)) return failure;
  }
  if (result.error?.details?.local === true || result.error?.details?.stalled === true) return failure; // B-080: our own engine process
  if (result.error?.details?.switchedOff === true) return failure; // 25.11.2026: the person's own switch – the account is off, not cooling (turn-attempt.ts, stall-watch.ts cutSwitchedOff)
  const cooledUntil = failure === 'overload' ? overloadsOf(deps.accounts).get(account.id) : undefined;
  const hint = result.error?.retryAfterMs ?? (failure === 'limit' ? LIMIT_COOLDOWN_MS : OVERLOAD_COOLDOWN_MS);
  const wait = Math.max(MIN_COOLDOWN_MS, hint, cooledUntil === undefined ? 0 : cooledUntil < now ? LIMIT_COOLDOWN_MS : cooledUntil - now);
  const daily = isDaily ? dailyWindow(result, model, now) : undefined;
  if (daily && daily.windows[0].name !== '1d' && deps.accounts.updateLimits) { // the model's own: the account serves the others
    deps.accounts.updateLimits(account.id, daily);
    return failure;
  }
  // 1.9.5: the stored reading does not show the pool as used up yet – record it instead of holding the whole account
  const pool = failure === 'limit' && !isDaily ? poolWindow(deps.accounts.get(account.id)?.limits, model, now, wait) : undefined;
  if (pool && deps.accounts.updateLimits) {
    deps.accounts.updateLimits(account.id, pool);
    return failure;
  }
  // An outage is not quota evidence, even if an earlier read had shown an exhausted window. Keep those windows for
  // normal retry/display but invalidate their eligibility to open the prepaid exception until a fresh provider read.
  const prior = failure === 'overload' || failure === 'signed_out' ? deps.accounts.get(account.id)?.limits : undefined;
  const unverified = prior?.accountWideReadAt ? { ...prior, accountWideReadAt: undefined } : undefined;
  if (failure === 'overload') overloadsOf(deps.accounts).set(account.id, now + wait);
  deps.accounts.markLimited(account.id, now + wait, daily ?? unverified);
  return failure;
}

/** The "1d-<model>" window of a model that is gone for the account. */
export function goneWindow(model: string, now: number, forMs = GONE_MODEL_MS): AccountLimits | undefined {
  const scope = modelScope(model);
  return scope ? { windows: [{ name: `1d-${scope}`, windowMinutes: 1440, usedPercent: 100, resetsAt: now + forMs }], readAt: now, partial: true } : undefined;
}

/** The used-up window of `model`'s pool for `wait`; undefined for a plan that does not count two pools. */
function poolWindow(limits: AccountLimits | undefined, model: string, now: number, wait: number): AccountLimits | undefined {
  if (!hasPools(limits)) return undefined;
  const [kind, windowMinutes] = wait <= 5 * 60 * 60_000 ? ['5h', 300] as const : ['weekly', 10_080] as const;
  const name = modelPool(model) === 'gemini' ? kind : `${kind}-${modelPool(model)}`;
  return { windows: [{ name, windowMinutes, usedPercent: 100, resetsAt: now + wait }], readAt: now, partial: true };
}

/** AF-024: the used-up daily window a limit error names; `partial`, so it replaces no other reading (accounts/limits.ts). */
export function dailyWindow(result: EngineTurnResult, model: string, now: number): AccountLimits | undefined {
  const quota = quotaOf(result.error?.details);
  if (!quota?.daily || quota.resetsAt === undefined || quota.resetsAt <= now) return undefined;
  const scope = quota.perModel ? modelScope(model) : '';
  return { windows: [{ name: scope ? `1d-${scope}` : '1d', windowMinutes: 1440, usedPercent: 100, resetsAt: quota.resetsAt }], readAt: now, partial: true };
}

/**
 * A Codex/Claude Code plan just found signed out (once per sign-out): its sign-in work (accounts/relogin.ts), else one
 * notification when the caller can send one. Also the account service's own background check (B-091, service.ts check).
 */
export function reportSignedOut(deps: { accounts: Pick<AccountService, 'get'> } & Pick<FailureDeps, 'notifications' | 'relogin'>, account: Account): void {
  const relogin = deps.relogin ?? attached.get(deps.accounts);
  if (relogin) relogin.signedOut(deps.accounts.get(account.id) ?? { ...account, state: 'needs_login' });
  else deps.notifications?.notify({
    kind: 'todo', title: `Sign in to ${account.label}`,
    body: `Agents cannot use ${account.label} until you sign in again in Settings › Models.`,
  });
}

/** 06.12.2026: the person's to-do when the provider refused a plan and it switched itself off (once per hold: setHold says it changed). */
function reportBilling(deps: Pick<FailureDeps, 'notifications'>, account: Account, hold: AccountHold): void {
  const { name, reason, fix } = holdRefusal(hold);
  deps.notifications?.notify({
    kind: 'todo', title: `${name}: ${account.label} is switched off`,
    body: `The provider refused ${account.label} for ${reason}, so agents no longer use it. ${fix}`,
  });
}

/** 06.12.2026: a turn succeeded on `account` – a hold it carried (the provider's refusal) is over. Errors of the account service propagate. */
export function recordAccountSuccess(deps: { accounts: Pick<AccountService, 'get'> & Partial<Pick<AccountService, 'setHold'>> }, account: Pick<Account, 'id'> & Partial<Pick<Account, 'provider' | 'home'>>): void {
  const current = deps.accounts.get(account.id);
  if (account.provider === 'codex' && (!current || movedCodexHome(account, current))) return;
  noAnswers.delete(account.id); // 22.4.6: the no-answers in a row end
  overloadsOf(deps.accounts).delete(account.id);
  if (current?.hold) deps.accounts.setHold?.(account.id);
}

/** B-059: the enabled accounts that can run an agent turn (an engine, never a media-only one). */
export function turnAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter((account) => account.enabled && engineFor(account.provider) !== undefined && !MEDIA_ONLY_PROVIDERS.includes(account.provider));
}

/** The accounts of `accounts` that may run catalog model `model` – the pool's rule (routing/pool.ts runnableAccounts): its provider, and its own accounts when the catalog names them. */
function runsModel(account: Account, model: Pick<ModelInfo, 'provider' | 'accounts'>): boolean {
  return account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id));
}

/**
 * B-059: one of them is usable now – not cooling, used up, signed out or failing (candidates.ts isHealthy).
 * Einfach-Runde 2 point 3 (30.11.2026, the dispatcher's gate before it claims a wake, agents/dispatch-gate.ts): with the
 * catalog's `models`, exactly what routing can take – an available model (connected: HTTP keys, local engines and plans
 * alike) with an account that is healthy for that very model (a model's own used-up window such as weekly-opus counts, as
 * in accounts/candidates.ts selectCandidates). A start model the agent pins does not narrow it: a pin that cannot run gets a
 * stand-in (routing/router.ts). Without models (no catalog read): any healthy account counts.
 * `allowed` is the cost lock (accounts/paid-lock.ts, 30.11.2026): an account it refuses for that model is no way, as in the
 * pool (routing/pool.ts) – a plan past its included quota or a pay-per-use key while paid use is off.
 */
export function turnAccountUsable(accounts: readonly Account[], now: number, models?: readonly ModelInfo[], allowed: (account: Account, model?: string) => boolean = () => true): boolean {
  const turn = turnAccounts(accounts);
  if (!models) return turn.some((account) => isHealthy(account, now) && allowed(account));
  return models.some((model) => model.available && turn.some((account) => runsModel(account, model) && isHealthy(account, now, model.model) && allowed(account, model.model)));
}

/**
 * When the first of those pairs is free again by itself (its cooling ends or its used-up window resets); undefined when
 * none frees by time (signed out, failing, switched off, no model listed) – an account or model event ends that wait.
 */
export function turnAccountFreeAt(accounts: readonly Account[], now: number, models: readonly ModelInfo[]): number | undefined {
  let at: number | undefined;
  const turn = turnAccounts(accounts).filter((account) => isUsableState(account));
  for (const model of models) {
    if (!model.available) continue;
    for (const account of turn) {
      const until = runsModel(account, model) ? blockedUntil(account, now, model.model) : undefined;
      if (until !== undefined && (at === undefined || until < at)) at = until;
    }
  }
  return at;
}
