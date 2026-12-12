// Display facts about providers for the model setup: names (the shared table, passed on), groups, state chip texts,
// how each official sign-in runs (Codex, Claude Code, Gemini CLI and Google Antigravity in the browser; Copilot CLI, Kimi Code and
// Grok Build in a terminal window) and what a plan row says and offers for a CLI the PC scan looked for (cliRowView).
// What a connection is added with (Provider list, addresses, key pages) is shared/model/providers-connect.ts.
// Owns: labels and these display rules. Never: model lists or account state (the runtime).

import { foundHere, holdRefusal, INSTALLABLE_CLIS, isAcpPlan, keyRefused, PROVIDER_NAMES, type Account, type DetectionReport, type ProviderId } from '../../shared/model/providers.ts';

import { isUsableState } from '../../shared/model/plan-roles.ts';
import { accountOrder } from '../../shared/model/account-order.ts';
import { extraUsageAllowed } from '../../shared/model/plan-quota.ts';
import { quotaLabel } from '../lib/limits.ts';
import { PLAN_LABELS, type PlanProvider } from '../onboarding/plan-setup.ts';


export type ProviderGroup = 'plans' | 'api' | 'local';

export function providerGroup(provider: ProviderId): ProviderGroup {
  if (provider === 'codex' || provider === 'claude' || isAcpPlan(provider)) return 'plans';
  if (provider === 'ollama' || provider === 'lmstudio' || provider === 'llamacpp' || provider === 'vllm') return 'local';
  return 'api';
}

/** 'unknown': not checked yet – the runtime checks a new or switched-on account at once (accounts/service.ts), so it reads as under way. */
export const STATE_LABELS: Record<Account['state'], string> = {
  ok: 'Connected', key_refused: 'Key refused', needs_login: 'Sign-in needed', cooling: 'Limit reached', error: 'Connection error', disabled: 'Switched off', unknown: 'Checking…', unreachable: 'Not running',
};

/**
 * 09.12.2026 (Sara's 0.3.42 finding): a model program on this PC (Ollama …) that does not answer is not "paused" – it is not
 * running. One line for a beginner: what is wrong and the one way out; the runtime asks again by itself (monitor.ts), so the
 * row turns "Connected" without a click.
 */
export function unreachableHint(providerName: string): string {
  return `${notRunningText(providerName)}, then this row turns Connected by itself.`;
}

/** The one first sentence for a local server that is down (09.12.2026); Settings and the waiting banner each add their own ending. */
export function notRunningText(providerName: string): string {
  return `${providerName} is not running on this PC. Start ${providerName}`;
}

/** A cooling without a used-up limit window is the short pause after an overloaded or unanswered provider. */
export const SHORT_PAUSE_LABEL = 'Paused briefly';

/** B-051 L5: the chip and the PC row of a Claude Code login on the Free plan, which runs no agents. */
export const FREE_PLAN_LABEL = 'Needs Pro or Max';
export const FREE_PLAN_ROW = 'Free plan – needs Pro or Max';

/** A Claude Code login the runtime refused for its plan (accounts: state 'error', plan 'free'). */
export function claudeFreePlan(account: Account | undefined): boolean {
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
  if (quota) return quota;
  if (account.auth === 'api_key' && keyRefused(account)) return KEY_REFUSED_LABEL;
  if (account.state !== 'cooling') return STATE_LABELS[account.state];
  const usedUp = account.limits?.windows.some((window) => window.usedPercent >= 100 && (window.resetsAt === undefined || window.resetsAt > now));
  return usedUp ? STATE_LABELS.cooling : SHORT_PAUSE_LABEL;
}

/** The chip of an account, the one home of its words: the Settings row and a waiting row of the model picker both show it. */
export function accountChip(account: Account, now = Date.now()): string {
  return account.prepaidCreditHeld ? 'Credits paused' : stateLabel(account, now);
}

/** The row's marker while an account carries turns (accounts-running.ts): "Running now · 1 turn"; undefined while it runs nothing. */
export function runningLabel(turns: number | undefined): string | undefined {
  if (!turns || turns < 1) return undefined;
  return `Running now · ${turns} turn${turns === 1 ? '' : 's'}`;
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

/** Where an official sign-in runs: the browser, or a terminal window that may stay open after it finished. */
export type SignInKind = 'browser' | 'terminal';

/** Providers whose official sign-in Workforce starts (accounts.login). */
export const SIGN_IN: Partial<Record<ProviderId, SignInKind>> = {
  codex: 'browser', claude: 'browser', 'gemini-cli': 'browser', antigravity: 'browser', copilot: 'terminal', 'kimi-cli': 'terminal',
  'grok-cli': 'terminal', // #28 (Autark-Plus): `grok login`
};

/** Providers whose sign-out Workforce starts (accounts.logout); the ACP plan CLIs have none. */
export const SIGN_OUT: ReadonlySet<ProviderId> = new Set<ProviderId>(['codex', 'claude']);

/** CLIs Workforce can install (accounts.install). */
export const INSTALLABLE: ReadonlySet<ProviderId> = new Set<ProviderId>(INSTALLABLE_CLIS);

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
const PLAN_NAMES: Record<string, string> = { ultra: 'Ultra plan', max: 'Max plan', pro: 'Pro plan', plus: 'Plus plan', team: 'Team plan', business: 'Business plan', enterprise: 'Enterprise plan', free: 'Free plan', api: 'API key' };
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

export interface CliRowView {
  name: string;
  hint: string;
  /** 'add': accounts.add, which checks the account first and starts its sign-in only when it needs one; 'check': scan again. */
  action?: 'install' | 'sign-in' | 'add' | 'add-again' | 'check';
  /** The account of the CLI's default home, when there is one. */
  account?: Account;
}

/**
 * One "On this PC" row for a CLI the scan looked for: its name, what it says and the one action it
 * offers. The account of the CLI's default home (detected, or an ACP plan added here) wins over the
 * scan's sign-in state (a sign-in finished since the last scan). A missing CLI says 'Not installed'
 * (Install only where Workforce can install it – B-044: every CLI keeps its row, so a rescan never
 * inserts one). An installed ACP plan CLI whose sign-in the scan could not tell (a
 * slow first start, an unexpected answer) offers 'add': this row is its only way in (Add account
 * has no form for it). An installed Codex or Claude Code whose status command did not answer
 * (runtime detect.ts loginUnknown) says so and offers 'check' (a new scan).
 */
export function cliRowView(cli: DetectionReport['clis'][number], accounts: readonly Account[]): CliRowView {
  const provider = cli.provider as ProviderId;
  const name = PROVIDER_NAMES[provider] ?? cli.provider;
  const installed = Boolean(cli.path);
  const account = accounts.find((entry) => entry.provider === provider && foundHere(entry));
  const loggedIn = account?.state === 'needs_login' ? false : account?.state === 'ok' || account?.state === 'cooling' ? true : cli.loggedIn;
  const signIn = SIGN_IN[provider] !== undefined;
  const dismissed = cli.dismissed === true && !account && loggedIn === true && signIn; // removed by the person
  const unknown = installed && loggedIn === undefined && (provider === 'codex' || provider === 'claude');
  const state = !installed ? 'Not installed' : claudeFreePlan(account) ? FREE_PLAN_ROW
    : loggedIn ? `Signed in${cli.method ? ` · ${cli.method}` : ''}${dismissed ? ' · not used by Autark' : ''}`
      : loggedIn === false ? 'Not signed in' : unknown ? 'Installed · sign-in unknown' : 'Installed';
  const action = !installed ? (INSTALLABLE.has(provider) ? 'install' : undefined) : loggedIn === false && signIn ? 'sign-in' : dismissed ? 'add-again'
    : loggedIn === undefined && !account && isAcpPlan(provider) ? 'add' : unknown ? 'check' : undefined;
  return { name, hint: [state, cli.version].filter(Boolean).join(' · '), action, account };
}
