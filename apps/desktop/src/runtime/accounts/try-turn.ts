// One tiny real turn on exactly one account (B-051 L6, `accounts.try`): "does it answer?" – the first
// run's "Works – ChatGPT answered in 2.1 s". The test turn of accounts/test-turn.ts (cwd <temp>/helper,
// every native approval denied) on the model a chat would take on that account (routing/test-model.ts),
// else – and always for a plan – the cheapest the catalog lists for it (relCost, then tier; a fresh sign-in
// the catalog has not listed yet: the models its engine lists for it), at most 60 s.
// Any non-empty answer counts. A failure says what it says about the account through accounts/failure.ts
// like an agent turn's (cooling, needs_login with the one sign-in to-do, error), so the account's state
// follows; the answer names the reason in plain words (missing, signed_out, plan, limit, error).
// 30.11.2026 (feedback 3EF84743, accounts/paid-lock.ts): a turn the lock on paid use holds back never runs (a connected API key
// is not held, 2.1.381); such an account is only checked for free – its models listed, no turn, no retry.
// Owns: the model pick for this check, the one turn and its mapping to AccountTry.
// Never: routing (no policy, setting or catalog outcome changes, no failover to another account),
// tools, sessions, or the account's e-mail or plan details in a message.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { PROVIDER_NAMES, holdRefusal, type Account, type Effort, type EngineId, type ModelInfo, type PlanRefusal } from '../../shared/model/providers.ts';
import type { AccountService, Clock, EngineRegistry, ModelCatalog, NotificationService, Paths } from '../contracts.ts';
import type { EngineEvent, EngineModel, EngineTurnResult } from '../engines/types.ts';
import type { AccountTry } from '../../shared/api/methods-providers.ts';
import { accountFailure, providerQuote, recordAccountFailure, recordAccountSuccess } from './failure.ts';
import { engineFor } from './candidates.ts';
import { CLAUDE_FREE_PLAN } from './cli.ts';
import { HELPER_DIR } from '../decision/engine-runner.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { testTurn, TRY_TIMEOUT_MS } from './test-turn.ts';
import { PAID_HINT, accountPaidError, isPaidLock, paidCause, paidOffText, paidSince, type PaidCause } from './paid-lock.ts';

export interface TryDeps {
  engines: Pick<EngineRegistry, 'get'>;
  catalog: Pick<ModelCatalog, 'list'>;
  /** markLimited/markUnavailable: the failure's consequence (failure.ts); updateLimits: limits the engine reports during the turn. */
  accounts: Pick<AccountService, 'get' | 'markLimited' | 'markUnavailable' | 'updateLimits'> & Partial<Pick<AccountService, 'setHold'>>;
  paths: Pick<Paths, 'temp'>;
  clock: Clock;
  /** The "Sign in to …" to-do when no sign-in work is attached (failure.ts). */
  notifications?: Pick<NotificationService, 'notify'>;
  timeoutMs?: number;
  /** The model a chat would take on the account (routing/test-model.ts). */
  chatModel?(account: Account): Promise<TryTarget | undefined>;
  mkdir?: (dir: string) => Promise<void>;
}

/** The model the check runs on: catalog id, provider model id, engine and a light effort. */
export interface TryTarget { id: string; model: string; engine: EngineId; effort: Effort }

const TIERS: Record<ModelInfo['tier'], number> = { local: 0, small: 1, strong: 2, frontier: 3 };
/** Lightest first ('low' before 'none': every engine that knows efforts accepts it). */
const LIGHT: readonly Effort[] = ['low', 'none', 'medium', 'high', 'xhigh', 'max'];
/** Texts of a plan that does not include this CLI or model (not a used-up limit). */
const PLAN_TEXT = /\b(?:upgrade (?:your (?:plan|subscription|account)|to (?:a )?(?:pro|max|plus|team|business|enterprise|paid))|(?:pro|max|plus|team|business|enterprise) (?:plan|subscription)|free (?:plan|tier)|subscription (?:is )?required|(?:plan|subscription) (?:does not|doesn't) (?:include|support|allow)|not (?:available|included|supported) (?:on|in|with|for) your (?:plan|subscription|account))\b/i;
/** A CLI that must be updated ("requires a newer version … upgrade to the latest app or CLI") – no plan matter (review B-051). */
const VERSION_TEXT = /\b(?:newer|latest|outdated|supported) version\b|\bversion (?:is )?(?:too old|no longer supported|out of date)\b/i;
const MESSAGE_CHARS = 200;

const fail = (reason: Extract<AccountTry, { ok: false }>['reason'], message: string, why?: PlanRefusal): AccountTry => ({ ok: false, reason, message, ...(why ? { why } : {}) });
const firstLine = (text: string | undefined): string => (text ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, MESSAGE_CHARS) ?? '';

export function lightEffort(efforts: readonly Effort[], fallback?: Effort): Effort {
  return efforts.length ? LIGHT.find((effort) => efforts.includes(effort)) ?? efforts[0] : fallback ?? 'low';
}

/** Cheapest first: relative cost (unknown last), then tier, then id. */
function cheaper(a: Pick<ModelInfo, 'relCost' | 'tier' | 'id'>, b: Pick<ModelInfo, 'relCost' | 'tier' | 'id'>): number {
  return (a.relCost ?? Number.POSITIVE_INFINITY) - (b.relCost ?? Number.POSITIVE_INFINITY) || TIERS[a.tier] - TIERS[b.tier] || a.id.localeCompare(b.id);
}

/** A general model (no media function, decision or embedding specialist). */
const chats = (model: ModelInfo) => !model.functions?.length && model.strengths['cheap-chat'] !== -1;

/** Where the chat's pick is unknown: the cheapest model the catalog lists for this account; else the cheapest its engine lists for it now. */
export async function pickTarget(deps: Pick<TryDeps, 'catalog' | 'engines'>, account: Account): Promise<TryTarget | undefined> {
  const catalog = deps.catalog.list();
  const own = catalog.filter((model) => model.provider === account.provider && model.accounts.includes(account.id) && chats(model)).sort(cheaper)[0];
  if (own) return { id: own.id, model: own.model, engine: own.engine, effort: lightEffort(own.efforts, own.defaultEffort) };
  const engine = engineFor(account.provider);
  if (!engine) return undefined;
  const listed: EngineModel[] = await deps.engines.get(engine).listModels(account).catch(() => []);
  const known = new Map(catalog.map((model) => [model.id, model]));
  const options = listed.filter((model) => !model.hidden).map((model) => ({ model, info: known.get(`${account.provider}:${model.model}`) }))
    .filter((option) => !option.info || chats(option.info));
  options.sort((a, b) => (a.info && b.info ? cheaper(a.info, b.info) : a.info ? -1 : b.info ? 1 : 0));
  const pick = options[0];
  if (!pick) return undefined;
  return { id: `${account.provider}:${pick.model.model}`, model: pick.model.model, engine, effort: lightEffort(pick.model.efforts, pick.model.defaultEffort) };
}

const signedOutText = (account: Account) => (account.auth === 'cli' ? 'Sign-in needed' : 'The API key was not accepted');

/** The check without a turn, for one that would cost money: the account's models are listed, which providers do not bill. */
async function freeCheck(deps: Pick<TryDeps, 'engines'>, account: Account, label: string, engine: EngineId): Promise<AccountTry> {
  if ((account.state === 'needs_login' || account.state === 'key_refused')) return fail('signed_out', signedOutText(account)); // 08.12.2026: signing in comes before any question of cost
  const found = await deps.engines.get(engine).listModels(account).then(
    (models) => `Checked for free: ${models.length} models listed.`,
    (error: unknown) => `The free check failed: ${firstLine(error instanceof Error ? error.message : undefined) || 'no model list'}.`);
  return fail('paid', `${paidOffText(`a test turn on ${label} costs money, so none ran`)}. ${found} ${PAID_HINT}`);
}

/** The check turns under way, per account service: whoever asks about an account meanwhile gets the same answer. */
const underWay = new WeakMap<object, Map<string, Promise<AccountTry>>>();

/** tryAccount, once at a time per account: after a sign-in the card and the proof of a plan (proof.ts) ask at the same moment. */
export function tryShared(deps: TryDeps, id: string): Promise<AccountTry> {
  const tries = underWay.get(deps.accounts) ?? new Map<string, Promise<AccountTry>>();
  underWay.set(deps.accounts, tries);
  const running = tries.get(id);
  if (running) return running;
  const turn = tryAccount(deps, id).finally(() => tries.delete(id));
  tries.set(id, turn);
  return turn;
}

/** Runs the check turn on account `id`; never throws for the account's own failures. */
export async function tryAccount(deps: TryDeps, id: string): Promise<AccountTry> {
  const account = deps.accounts.get(id);
  if (!account) return fail('error', 'This account does not exist.');
  if (!account.enabled && account.hold?.reason === 'billing') { // refused just before (an agent's turn, accounts/proof.ts): the reason, not "switched off"
    const why = account.hold.why ?? 'payment';
    return fail('plan', account.hold.message || `The provider refused this plan for ${holdRefusal(account.hold).reason}.`, why);
  }
  if (!account.enabled || account.state === 'disabled') return fail('error', 'This account is switched off.');
  // B-051 L5: the status check found a Claude Free sign-in – no turn can change that.
  if (account.provider === 'claude' && account.state === 'error' && account.plan?.trim().toLowerCase() === 'free') return fail('plan', CLAUDE_FREE_PLAN, 'plan');
  const label = PROVIDER_NAMES[account.provider] ?? account.label;
  // a key or a server: the chat's model, where a refusal hides. A plan keeps the cheapest: one that lacks only the big model
  // would be switched off whole by the plan reading below.
  const target = (account.auth === 'cli' ? undefined : await deps.chatModel?.(account)) ?? await pickTarget(deps, account);
  if (!target) return fail('error', `No model of ${label} is known yet – try again in a moment.`);
  const timeoutMs = deps.timeoutMs ?? TRY_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  // The cost lock (a connected API key is never held by it), with the setting and the account's reading as they are now; a reading during the turn that shows paid
  // extra usage cuts it.
  const now = () => deps.accounts.get(account.id) ?? account;
  const costs = () => paidCause(now(), deps.clock.now(), target.model);
  const beforeDispatch = () => {
    const cause = costs();
    if (cause) throw accountPaidError(now(), cause, 'test turn', { now: deps.clock.now(), model: target.model });
  };
  const cut = new AbortController();
  let overPaid: PaidCause | undefined;
  const signal = AbortSignal.any([timeout, cut.signal]);
  const onEvent = (event: EngineEvent) => {
    if (event.type !== 'limits') return;
    overPaid ??= paidSince(undefined, now(), event.limits, { now: deps.clock.now(), model: target.model });
    try { deps.accounts.updateLimits(account.id, event.limits, account); } catch { /* bookkeeping only */ }
    if (overPaid) cut.abort();
  };
  const started = deps.clock.now();
  let result: EngineTurnResult;
  try {
    const cwd = path.join(deps.paths.temp, HELPER_DIR);
    await (deps.mkdir ?? ((dir: string) => mkdir(dir, { recursive: true, mode: 0o700 }).then(() => undefined)))(cwd); // temp is scratch: the folder may be gone
    if (costs()) return await freeCheck(deps, now(), label, target.engine); // right before the turn
    const engine = deps.engines.get(target.engine);
    result = await engine.run(testTurn({ account, model: target.model, effort: target.effort, cwd, onEvent, beforeDispatch, signal, explain: true }, deps.clock.now(), engine.caps?.ownTools === false));
  } catch (error) {
    // An engine that throws instead of answering: its own words when they are user-safe.
    const data = error instanceof WorkforceError ? error.toData() : undefined;
    result = { text: '', stop: 'error', error: data ?? { code: 'internal', message: 'The test turn could not start.' } };
  }
  if (isPaidLock(result.error)) return freeCheck(deps, now(), label, target.engine);
  const ms = Math.max(0, deps.clock.now() - started);
  if (overPaid) return fail('paid', accountPaidError(now(), overPaid, 'test turn', { now: deps.clock.now(), model: target.model }).message);
  if (result.stop === 'done' && result.text.trim()) {
    try { recordAccountSuccess(deps, account); } catch { /* bookkeeping only */ } // 06.12.2026: a payment hold is over
    return { ok: true, ms, model: target.id };
  }
  if (timeout.aborted) return fail('error', `${label} did not answer within ${Math.max(1, Math.round(timeoutMs / 1000))} s – try again in a moment.`);
  if (result.stop === 'done') return fail('error', `${label} answered with nothing – try again in a moment.`);
  return explain(deps, account, label, target.model, result);
}

/** Why the turn failed, in plain words – after recording what it says about the account. */
function explain(deps: TryDeps, account: Account, label: string, model: string, result: EngineTurnResult): AccountTry {
  const kind = accountFailure(result);
  const message = firstLine(result.error?.message);
  const quote = providerQuote(result.error?.details);
  const quoted = quote ? ` ${quote}` : '';
  if ((kind === undefined || kind === 'overload') && PLAN_TEXT.test(message) && !/\blimit/i.test(message) && !VERSION_TEXT.test(message)) {
    try { deps.accounts.markUnavailable(account.id, 'error'); } catch { /* bookkeeping only */ }
    return fail('plan', account.provider === 'claude' ? CLAUDE_FREE_PLAN : message, 'plan');
  }
  if (kind) { try { recordAccountFailure(deps, account, model, result); } catch { /* bookkeeping only: the answer still says why */ } }
  if (kind === 'missing' || (kind === 'overload' && /\bis not installed\b/i.test(message))) return fail('missing', kind === 'missing' ? `${label} is not installed.` : message);
  if (kind === 'billing') return fail('plan', message + quoted, (result.error?.details?.why as PlanRefusal | undefined) ?? 'payment'); // 06.12.2026: the provider's words, the account now switched off
  if (kind === 'signed_out') return fail('signed_out', signedOutText(account));
  if (kind === 'limit') return fail('limit', limitMessage(deps, account.id, result, model));
  return fail('error', message ? message + quoted : `${label} did not answer – try again in a moment.`);
}

/** "Plan limit reached – free again at 14:00" when the reset is known (the provider's hint, else that of the used-up windows that bind `model`). */
export function limitMessage(deps: Pick<TryDeps, 'accounts' | 'clock'>, id: string, result: Pick<EngineTurnResult, 'error'>, model?: string): string {
  const now = deps.clock.now();
  const hint = result.error?.retryAfterMs;
  const at = hint !== undefined && hint > 0 ? now + hint : quotaResetAt(deps.accounts.get(id)?.limits, now, model);
  if (at === undefined) return 'Plan limit reached';
  const date = new Date(at);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return at - now < 24 * 3_600_000 ? `Plan limit reached – free again at ${time}` : `Plan limit reached – free again on ${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}
