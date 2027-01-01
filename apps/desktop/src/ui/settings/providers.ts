// Display facts about providers for the model setup: names (the shared table, passed on), groups, state chip texts,
// how each official sign-in runs (Codex, Claude Code, Gemini CLI and Google Antigravity in the browser; Copilot CLI, Kimi Code and
// Grok Build in a terminal window) and the scan's exceptions for a plan program without a login here (detectedView).
// What a connection is added with (Provider list, addresses, key pages) is shared/model/providers-connect.ts.
// Owns: labels and these display rules. Never: model lists or account state (the runtime).

import { holdRefusal, isAcpPlan, keyRefused, planLogin, PROVIDER_NAMES, type Account, type DetectionReport, type ProviderId } from '../../shared/model/providers.ts';

import { isUsableState } from '../../shared/model/plan-roles.ts';
import { accountOrder } from '../../shared/model/account-order.ts';
import { extraUsageAllowed, monthlyPlan, quotaResetAt } from '../../shared/model/plan-quota.ts';
import { reserveOf, reserveUntil } from '../../shared/model/plan-reserve.ts';
import { quotaLabel, resetClock } from '../lib/limits.ts';
import { PLAN_LABELS, type PlanProvider } from '../onboarding/plan-setup.ts';

// Kept in step with the agent launch flags by claude-secure.test.ts.
export const CLAUDE_HOOKS_NOTICE = 'Your Claude Code hooks (like PreToolUse and Stop) do not run for Autark agents.';

export type ProviderGroup = 'plans' | 'api' | 'local';

export function providerGroup(provider: ProviderId): ProviderGroup {
  if (provider === 'codex' || provider === 'claude' || isAcpPlan(provider)) return 'plans';
  if (provider === 'ollama' || provider === 'lmstudio' || provider === 'llamacpp' || provider === 'vllm') return 'local';
  return 'api';
}

/** 'unknown': not checked yet – the runtime checks a new or switched-on account at once (accounts/service.ts), so it reads as under way. */
export const STATE_LABELS: Record<Account['state'], string> = {
  ok: 'Connected', key_refused: 'Key refused', needs_login: 'Sign-in needed', cooling: 'Limit reached', error: 'Error', disabled: 'Switched off', unknown: 'Checking…', unreachable: 'Not running',
};

/**
 * 09.12.2026 (Sara's 0.3.42 finding): a model program on this PC (Ollama …) that does not answer is not "paused" – it is not
 * running. One line for a beginner: what is wrong and the one way out; the runtime asks again by itself (monitor.ts), so the
 * row turns "Connected" without a click.
 */
export function unreachableHint(providerName: string, where?: string): string {
  return `${notRunningText(providerName, where)}, then this row turns Connected by itself.`;
}

/** The one first sentence for a local server that is down (09.12.2026); Settings and the waiting banner each add their own ending. */
export function notRunningText(providerName: string, where = 'this PC'): string {
  return `${providerName} is not running on ${where}. Start ${providerName}`;
}

/** A cooling without a used-up limit window is the short pause after an overloaded or unanswered provider. */
export const SHORT_PAUSE_LABEL = 'Paused briefly';

/** B-051 L5: the chip of a Claude Code login on the Free plan, which runs no agents. */
export const FREE_PLAN_LABEL = 'Needs Pro or Max';

/** A Claude Code login the runtime refused for its plan (accounts: state 'error', plan 'free'). */
export function claudeFreePlan(account: Pick<Account, 'provider' | 'state' | 'plan'> | undefined): boolean {
  return account?.provider === 'claude' && account.state === 'error' && account.plan?.trim().toLowerCase() === 'free';
}

/** 10.12.2026 (task 24.4.82): the chip of a connection whose key the provider refused. */
export const KEY_REFUSED_LABEL = 'Key refused';

/** The one line under a key connection that needs a new key; undefined while its key works. */
export function keyHint(account: Pick<Account, 'enabled' | 'auth' | 'state' | 'checkMessage'>): string | undefined {
  if (!account.enabled || account.auth !== 'api_key' || account.state !== 'needs_login' && account.state !== 'key_refused') return undefined;
  return keyRefused(account) ? 'The provider refused this key. Replace it to use this connection again.' : 'The saved key is gone. Replace it to use this connection again.';
}

/** The hint under a plan the provider refused (Account.hold): why, what the provider said and what brings it back. */
export function billingHint(account: Account): string | undefined {
  if (account.enabled || account.hold?.reason !== 'billing') return undefined;
  const { reason, fix } = holdRefusal(account.hold);
  const said = account.hold.message ? ` The provider said: "${account.hold.message}".` : '';
  return `Switched off by itself: the provider refused this plan for ${reason}.${said} ${fix}`;
}

/** A signed-in account can be out of included quota without changing its auth state. */
export function stateLabel(account: Account, now = Date.now()): string {
  if (!account.enabled) return account.hold?.reason === 'billing' ? `Off: ${holdRefusal(account.hold).chip}` : STATE_LABELS.disabled; // 06.12.2026: switched off reads as that, never as a quota or "Connected"
  if (claudeFreePlan(account)) return FREE_PLAN_LABEL;
  const quota = isUsableState(account) ? quotaLabel(account.limits, now, extraUsageAllowed(account)) : undefined;
  const reserve = isUsableState(account) ? reserveUntil(account, now) : undefined; // 29.12.2026: agents leave the share the person keeps
  if (reserve !== undefined && reserve > (quotaResetAt(account.limits, now) ?? 0)) return `At its reserve until ${resetClock(reserve, now)}`;
  if (quota) return quota;
  if (account.auth === 'api_key' && keyRefused(account)) return KEY_REFUSED_LABEL;
  if (account.state !== 'cooling') return STATE_LABELS[account.state];
  const usedUp = account.limits?.windows.some((window) => window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now));
  return usedUp ? STATE_LABELS.cooling : SHORT_PAUSE_LABEL;
}

/** What a reserve of `percent` does to this plan, in one line (29.12.2026, shared/model/plan-reserve.ts). */
export function reserveHint(account: Account, percent: number): string {
  const span = monthlyPlan(account.limits) ? 'month' : 'week';
  const agents = reserveOf({ ...account, reservePercent: percent });
  if (agents === undefined) return `Agents may use the whole ${span}.`;
  return agents === percent ? `Agents stop at ${percent}% of the ${span} left.` : `Agents stop at ${agents}% of the ${span} left, calls at ${percent}%. Dictation goes on.`;
}

/** The row's marker while an account carries turns (accounts-running.ts): "Running now · 1 turn"; undefined while it runs nothing. */
export function runningLabel(turns: number | undefined): string | undefined {
  if (!turns || turns < 1) return undefined;
  return `Running now · ${turns} turn${turns === 1 ? '' : 's'}`;
}

/**
 * CEO 20.12.2026 (8-L7, "die aktuell verwendeten Pläne ganz oben; besser sehen wer aktuell läuft"): the rows that carry
 * turns now (accounts-running.ts) stand first, the rest keep the router's order – a stable sort, display only.
 */
export function runningFirst<T extends { id: string }>(list: readonly T[], running: Readonly<Record<string, number | undefined>>): T[] {
  const busy = (item: T) => Number(!((running[item.id] ?? 0) > 0));
  return list.map((item, index) => ({ item, index })).sort((a, b) => busy(a.item) - busy(b.item) || a.index - b.index).map(({ item }) => item);
}

/** Groups accounts by provider, each in the router's order (account-order.ts: usable ones as routing takes them, then waiting, then off). */
export function groupAccounts(list: Account[], now = Date.now()): Array<{ provider: ProviderId; accounts: Account[] }> {
  const map = new Map<ProviderId, Account[]>();
  for (const account of accountOrder(list, now)) {
    const entry = map.get(account.provider) ?? [];
    entry.push(account);
    map.set(account.provider, entry);
  }
  return [...map.entries()].map(([provider, accounts]) => ({ provider, accounts }));
}

// ------------------------------------------------------------------ sign-in and found CLIs

/** A plan waiting for sign-in does not connect its tile; another signed-in account still can. */
export function planTileConnected(provider: ProviderId, accounts: readonly (Pick<Account, 'provider' | 'auth' | 'state'> & Partial<Pick<Account, 'plan' | 'hold'>>)[]): boolean {
  return accounts.some((account) => account.provider === provider && account.auth === 'cli' && account.state !== 'needs_login' && !claudeFreePlan(account) && account.hold?.reason !== 'billing');
}

/** Where an official sign-in runs: the browser, or a terminal window that may stay open after it finished. */
export type SignInKind = 'browser' | 'terminal';

/** Providers whose official sign-in Workforce starts (accounts.login). */
export const SIGN_IN: Partial<Record<ProviderId, SignInKind>> = {
  codex: 'browser', claude: 'browser', 'gemini-cli': 'browser', antigravity: 'browser', copilot: 'terminal', 'kimi-cli': 'terminal',
  'grok-cli': 'terminal', // #28 (Autark-Plus): `grok login`
};

/** Providers whose sign-out Workforce starts (accounts.logout); the ACP plan CLIs have none. */
export const SIGN_OUT: ReadonlySet<ProviderId> = new Set<ProviderId>(['codex', 'claude']);

/**
 * Whether the account's official sign-in is what fixes its state: 'Sign-in needed', and for an ACP
 * plan that signs in in a terminal (Copilot CLI) also 'Error' – it may answer a missing sign-in with
 * another error, so adding it opens its window then too (runtime accounts/acp-plans.ts).
 */
export function needsSignIn(account: Pick<Account, 'provider' | 'auth' | 'state'>): boolean {
  const kind = account.auth === 'cli' ? SIGN_IN[account.provider] : undefined;
  return kind !== undefined && (account.state === 'needs_login' || (account.state === 'error' && kind === 'terminal' && isAcpPlan(account.provider)));
}

/**
 * The toast text once a sign-in started; `away` (16.11.2026): started from the phone – a terminal or window it opened is on
 * the PC's own screen, and the line says so.
 */
export function signInHint(provider: ProviderId | undefined, away = false): string {
  const where = away ? ' on your PC' : '';
  if (provider === 'copilot') return `In the terminal window that opened${where}, type /login and follow the steps, then come back here.`;
  if (provider === 'grok-cli') return `In the terminal window that opened${where}, sign in with your SuperGrok or X Premium+ account, then come back here.`;
  return provider && SIGN_IN[provider] === 'terminal' ? `Finish sign-in in the terminal window that opened${where}, then come back here.` : `Finish it in the window that opened${where}.`;
}

/** 17.11.2026 (Mika): a plan's tier as the person knows it – "Ultra plan" (23.11.2026: Anthropic's name for Max 20×), "Max plan", "Pro plan"; a tier not listed stays as the provider wrote it. */
const PLAN_NAMES: Record<string, string> = { ultra: 'Ultra plan', max: 'Max plan', pro: 'Pro plan', plus: 'Plus plan', team: 'Team plan', business: 'Business plan', enterprise: 'Enterprise plan', free: 'Free plan', prolite: 'Pro plan', promax: 'Pro plan', self_serve_business_prolite: 'Business plan', api: 'API key' };
export function planLabel(plan: string | undefined): string | undefined {
  const value = plan?.trim();
  return value ? PLAN_NAMES[value.toLowerCase()] ?? value : undefined;
}

/**
 * 09.12.2026 (Sara's student run): a student knows "ChatGPT plan", not "Codex" – a plan row is titled as its button
 * (plan-setup.ts PLAN_LABELS), the program's name (PROVIDER_NAMES) goes to the grey hint. A name the person chose stays.
 */
export function planTitle(provider: ProviderId, label?: string): string | undefined {
  const plan = PLAN_LABELS[provider as PlanProvider];
  if (!plan) return undefined;
  const name = PROVIDER_NAMES[provider];
  if (label === undefined || label === name) return plan;
  const more = label.startsWith(`${name} `) ? label.slice(name.length + 1) : undefined; // "Codex 2" → "ChatGPT plan 2"
  return more !== undefined && /^\d+$/.test(more) ? `${plan} ${more}` : undefined;
}

/** The plan CLIs the PC scan looks for, in the order the model setup lists them. */
export const PC_CLIS: ReadonlyArray<DetectionReport['clis'][number]['provider']> = ['claude', 'codex', 'antigravity', 'grok-cli', 'kimi-cli', 'gemini-cli', 'copilot'];

/**
 * The scan's one exception for a plan program that has no login here (installing, signing in and another
 * profile are its tile – accounts.add): a signed-in login the person removed offers 'add-again'; an installed
 * Codex or Claude Code whose status command did not answer (runtime detect.ts loginUnknown) offers 'check' (a new scan).
 */
export function detectedView(cli: DetectionReport['clis'][number]): { name: string; hint: string; action: 'add-again' | 'check' } | undefined {
  const provider = cli.provider as ProviderId;
  if (!cli.path) return undefined;
  const action = cli.dismissed === true && planLogin(cli) && SIGN_IN[provider] ? 'add-again'
    : cli.loggedIn === undefined && (provider === 'codex' || provider === 'claude') ? 'check' : undefined;
  if (!action) return undefined;
  const state = action === 'check' ? 'Installed · sign-in unknown' : `Signed in${cli.method ? ` · ${cli.method}` : ''} · not used by Autark`;
  return { name: PROVIDER_NAMES[provider] ?? cli.provider, hint: [state, cli.version].filter(Boolean).join(' · '), action };
}
