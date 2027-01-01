// The model setup's three plan buttons (plan-actions.tsx) each add an account and start its official sign-in.
// accounts.add installs a missing CLI first (the one install path) and creates a separate sign-in profile – or signs in to the one of this plan
// that never signed in, so "Start again" leaves no second entry (runtime/accounts/cli-homes.ts). Accounts that signed in
// stay as they are. Wait for this account's sign-in through events and a re-check on window focus (no timer of its own, no
// polling), then ask it one tiny question, once (accounts.try; texts: plan-answer.ts): a sign-in alone does not tell whether the plan
// includes the agents. A Claude Free plan is told by its check, a Google plan that worked before was asked then. While it waits
// for the browser (`browser`) the plan's button works again: a click starts over and the runtime opens a fresh sign-in.
// "Google plan" is Google Antigravity (personal Google accounts), which keeps one sign-in per PC: a second click names
// the one that works. AF-024 (Autark-Plus #24): a refused sign-in ends the flow with the agent's reason, and the install
// and the sign-in start share one deadline, so a runtime call that never answers never leaves "Installing…" standing.
// A cancelled flow stops at its next step and shows nothing; several picked plans take turns (plan-queue.ts). A sign-in started from the phone
// opens its sheet (settings/away-sign-in.ts). The runtime is the sign-in's only clock (Vera 08.12.2026): it stops a
// sign-in after 5 minutes (15 from the phone) and says so through account.sign_in_failed, which ends this wait with its
// reason and "Start again" (`retry`); opening the sign-in page again (again()) asks the runtime, which starts its wait over.
// On a phone (task 2.1.101) a missing program is about 160 MB on the person's data plan: `fetch` asks them with the size and
// installs it before the add, with no deadline here – the runtime ends a download that stands still.
// Owns: this flow, its steps and texts. Never: renders, writes settings, reads or logs a token or the sign-in address.

import type { AccountTry, AwaySignIn } from '../../shared/api/methods-providers.ts';
import type { Account, CliDownload, DetectionReport } from '../../shared/model/providers.ts';
import { quotaLabel } from '../lib/limits.ts';
import { appOpens, cancelledMeanwhile, onAwayCancel, openAwaySignIn } from '../settings/away-sign-in.ts';
import { checkingText, CLAUDE_FREE_TEXT, noAnswerText, PLAN_CLI as CLI, planAnswer } from './plan-answer.ts';

export type PlanProvider = 'codex' | 'claude' | 'antigravity';

/** The three buttons, in this order. */
export const PLAN_PROVIDERS: readonly PlanProvider[] = ['claude', 'codex', 'antigravity'];
export const PLAN_LABELS: Record<PlanProvider, string> = { claude: 'Claude plan', codex: 'ChatGPT plan', antigravity: 'Google plan' };
export const GOOGLE_ALREADY = 'Already signed in – Antigravity keeps one Google account per PC.';

/** Stanislaus 20.12.2026: no waiting text – the button opens a new browser each time. */
export const SIGN_IN_TEXT = '';
/** Sara's first-setup test 07.12.2026: Anthropic's page asks to "Authorize" Claude Code, a name the person never chose. */
export const signInText = (provider: PlanProvider): string => provider === 'claude' ? 'Claude asks you to "Authorize" – click it.' : SIGN_IN_TEXT;
/** AF-024 (Autark-Plus #24): the install's share of add's deadline – the runtime's 5-minute install stop (install.ts) plus a margin. */
export const INSTALL_WAIT_MS = 6 * 60_000;
/** … and the sign-in start's, above the runtime's own start budget (a slow CLI: 30 s `--help` + 90 s initialize). */
export const START_WAIT_MS = 3 * 60_000;
/** The test question's: above the runtime's own 60 s (accounts/test-turn.ts). */
export const TRY_WAIT_MS = 75_000;
export const installTooLong = (provider: PlanProvider) => `Connecting your ${PLAN_LABELS[provider]} took too long. Check your connection and try again.`;
export const startTooLong = (provider: PlanProvider) => `${CLI[provider]} did not start its sign-in in time – try again.`;

/** 09.12.2026 (Sara): what the 1–2 minutes are – "Installing the ChatGPT connection… (1–2 min)". */
export const installText = (provider: PlanProvider): string => `Installing the ${PLAN_LABELS[provider].replace(/ plan$/, '')} connection… (1–2 min)`;

export type PlanStep = 'install' | 'sign-in' | 'check' | 'done';

/** What the card shows now: the status line (with its tone), the link cell's address, `retry`: "Start again" under it. */
export interface PlanView {
  provider: PlanProvider;
  step: PlanStep;
  text: string;
  tone?: 'ok' | 'error';
  url?: string;
  /** A sign-in error belongs to this account, not to all plans of its provider. */
  accountId?: string;
  retry?: true;
  /**
   * The sign-in started and waits for the browser: the plan's button works again (Stanislaus 20.12.2026: he closed the
   * browser – a click on the button opens a new one; the runtime ends the old sign-in and starts a new one, sign-in.ts `fresh`).
   */
  browser?: true;
  /** The plan cannot run the agents: known from its check (Claude Free) or from the test question, which the provider refused. */
  refused?: 'check' | 'turn';
}

export type PlanResult =
  | { ok: true; accountId: string }
  | { ok: false; reason: 'install' | 'sign-in' | 'plan' | 'cancelled'; message: string };

/** The runtime calls the flow makes (plan-actions.tsx wires them to rpc.call). */
export interface PlanRpc {
  /** Installs a missing program first (runtime/accounts/service.ts add), then starts the sign-in. */
  add(provider: PlanProvider): Promise<Account & { signInUrl?: string } & AwaySignIn>;
  /** accounts.detect: the runtime checks the open sign-ins again (events bring the change). */
  recheck(): Promise<unknown>;
  /** accounts.login for a running sign-in: the person asked for its page again – the runtime starts its stop over and hands back the page. */
  login(id: string): Promise<{ url?: string } & AwaySignIn>;
  /** accounts.try: one tiny real question on this account. */
  try(id: string): Promise<AccountTry>;
}

export interface PlanEnv {
  rpc: PlanRpc;
  /** The accounts as the runtime's events keep them (lib/store.ts accounts). */
  accounts: { peek(): readonly Account[]; subscribe(fn: (value: readonly Account[]) => void): () => void };
  /** The latest PC scan: a missing program makes the line say "Installing…" while add installs it (null: none yet). */
  report: () => DetectionReport | null;
  /** On a phone: asks with the size, then fetches the program and tells each new line (settings/phone-clis.ts getCli); false when the person said no. */
  fetch?: (provider: 'claude' | 'codex', size: CliDownload, tell: (line: string) => void) => Promise<boolean>;
  /** Calls `fire` whenever the window gets focus again; returns the stop. */
  focus: (fire: () => void) => () => void;
  /** Every step as it starts, and the end (never after a cancel). */
  show: (view: PlanView) => void;
  /** Refused or stopped sign-ins by account id (lib/store.ts signInFailures): a new one ends the flow with its reason. */
  failures?: { peek(): Failures; subscribe(fn: (value: Failures) => void): () => void };
  /** A new attempt on an account replaces what its last one said (lib/store.ts forgetSignInFailure). */
  forget?: (id: string) => void;
  /** The timer of the install's and the sign-in start's deadlines (the browser wait has none: the runtime's clock ends it). */
  deadline?: (ms: number, fire: () => void) => () => void;
}

type Failures = Readonly<Record<string, { message: string; at: number }>>;
/** How step 3 ends. */
type Waited = Account | 'gone' | 'cancelled' | { refused: string };

/**
 * `again()`: the person opened the sign-in page again – the runtime starts its wait over and hands back the page to open
 * (undefined while no wait runs or none came back; null when the phone's app opened it, 2.1.110).
 */
export interface PlanFlow { done: Promise<PlanResult>; cancel(): void; again(): Promise<string | null | undefined> }

const WORKS: ReadonlySet<Account['state']> = new Set(['ok', 'cooling']);
const CANCELLED: PlanResult = { ok: false, reason: 'cancelled', message: '' };

/** Authentication finished, including Claude Free (signed in even though its plan cannot run agents). */
export const isPlanSignedIn = (account: Account) => WORKS.has(account.state) || (account.state === 'error' && account.plan?.trim().toLowerCase() === 'free');

/** The scan lists this CLI and found no program: it is missing (no entry: not known – demo, an old report). */
export function cliMissing(report: DetectionReport | null, provider: PlanProvider): boolean {
  const cli = report?.clis.find((entry) => entry.provider === provider);
  return cli !== undefined && !cli.path;
}

/** What a missing program costs on a phone (undefined: it is there, or this is a PC). */
const downloadOf = (report: DetectionReport | null, provider: PlanProvider) => report?.clis.find((entry) => entry.provider === provider && !entry.path)?.download;

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** Starts the flow for `provider`; `cancel()` stops it at its next step (the card starts another or closes). */
export function startPlanSetup(provider: PlanProvider, env: PlanEnv): PlanFlow {
  let cancelled = false;
  let abortWait: (() => void) | undefined;
  /** Set while the browser wait runs: the account whose page the person may ask for again. */
  let waitingFor: string | undefined;
  /** 2.1.110: the page the phone's app opened, for a second tap the PC does not answer. */
  let returning: { url: string } & AwaySignIn | undefined;
  const show = (view: Omit<PlanView, 'provider'>) => { if (!cancelled) env.show({ provider, ...view }); };
  const fail = (step: PlanStep, reason: Exclude<PlanResult, { ok: true }>['reason'], message: string, extra: Pick<PlanView, 'url' | 'retry' | 'accountId' | 'refused'> = {}): PlanResult => {
    show({ step, text: message, tone: 'error', ...extra });
    return { ok: false, reason, message };
  };

  /** A runtime call with a deadline: rejects with `message` when it has not answered after `ms`. */
  const within = <T>(work: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
    const stop = env.deadline?.(ms, () => reject(new Error(message)));
    work.then((value) => { stop?.(); resolve(value); }, (error: unknown) => { stop?.(); reject(error); });
  });

  /** Step 3: resolves with the account once it is settled (works, or the Free plan), its refusal or the runtime's stop, 'gone' when it was removed, else 'cancelled'. */
  const waitSignedIn = (id: string, known: Failures) => new Promise<Waited>((resolve) => {
    let done = false;
    let seen = false;
    const stops: Array<() => void> = [];
    const finish = (value: Waited) => {
      if (done) return;
      done = true;
      abortWait = undefined;
      waitingFor = undefined;
      for (const stop of stops.splice(0)) stop();
      resolve(value);
    };
    abortWait = () => finish('cancelled');
    waitingFor = id;
    // 3.1.93: the X on the phone's sheet cancels the sign-in: the line under the tile goes with it
    stops.push(onAwayCancel((gone) => { if (gone !== id) return; show({ step: 'sign-in', text: '' }); cancelled = true; finish('cancelled'); }));
    stops.push(env.focus(() => { void env.rpc.recheck().catch(() => undefined); }));
    const off = env.accounts.subscribe((list) => {
      const account = list.find((entry) => entry.id === id);
      if (!account) { if (seen) finish('gone'); return; }
      seen = true;
      if (isPlanSignedIn(account)) finish(account);
    });
    if (done) off(); else stops.push(off);
    if (done || !env.failures) return;
    const unheard = env.failures.subscribe((all) => {
      const failure = all[id];
      if (failure && failure !== known[id]) finish({ refused: failure.message });
    });
    if (done) unheard(); else stops.push(unheard);
  });

  /**
   * Add an account and wait only for its sign-in, regardless of any existing accounts. `missing`: the scan found no program –
   * add installs it first (runtime/accounts/service.ts), so the line says so and the deadline covers both.
   */
  const signIn = async (missing: boolean): Promise<Account | PlanResult> => {
    let account: Account;
    let url: string | undefined;
    let away: AwaySignIn = {};
    const step: PlanStep = missing ? 'install' : 'sign-in';
    show({ step, text: missing ? installText(provider) : signInText(provider) });
    const known = env.failures?.peek() ?? {}; // a refusal may arrive before add answers
    try {
      const { signInUrl, code, paste, confirm, returns, ...rest } = await within(env.rpc.add(provider), missing ? INSTALL_WAIT_MS + START_WAIT_MS : START_WAIT_MS, missing ? installTooLong(provider) : startTooLong(provider));
      account = rest;
      url = signInUrl;
      away = { code, paste, confirm, returns };
      returning = url && appOpens(away) ? { url, ...away } : undefined;
    } catch (error) { return cancelled ? CANCELLED : fail(step, missing ? 'install' : 'sign-in', messageOf(error, missing ? `Could not install ${CLI[provider]}.` : 'Could not start the sign-in – try again.')); }
    if (cancelled) return CANCELLED;
    // the same entry as a stopped attempt: its old reason goes (a new one that already arrived stays)
    if (known[account.id] && env.failures?.peek()[account.id] === known[account.id]) env.forget?.(account.id);
    // the account as the signal holds it now (an event may have brought its sign-in already)
    const fresh = env.accounts.peek().find((entry) => entry.id === account.id) ?? account;
    if (isPlanSignedIn(fresh)) return fresh;
    // started from the phone: its sheet opens (the runtime gives an away sign-in 15 minutes, its device code's life)
    openAwaySignIn(fresh.id, { signInUrl: url, ...away });
    show({ step: 'sign-in', text: signInText(provider), url, browser: true });
    // 3. the browser
    const waited = await waitSignedIn(fresh.id, known);
    if (waited === 'cancelled' || cancelled) return CANCELLED;
    if (waited === 'gone') return fail('sign-in', 'sign-in', 'The sign-in was removed – try again.');
    if ('refused' in waited) return fail('sign-in', 'sign-in', waited.refused, { accountId: fresh.id, retry: true });
    return waited;
  };

  /** Step 4: does the plan answer? */
  const check = async (account: Account): Promise<PlanResult> => {
    const signedIn: PlanResult = { ok: true, accountId: account.id };
    if (!WORKS.has(account.state)) return fail('check', 'plan', CLAUDE_FREE_TEXT, { accountId: account.id, refused: 'check' });
    show({ step: 'check', text: checkingText(provider) });
    const ask = () => within(env.rpc.try(account.id), TRY_WAIT_MS, `nothing came back within ${TRY_WAIT_MS / 1000} s.`);
    let answer: AccountTry;
    try {
      answer = await ask();
      if (!answer.ok && answer.reason === 'paid') { // a fresh plan's quota is often not read yet: the scan reads it
        await within(env.rpc.recheck(), TRY_WAIT_MS, '').catch(() => undefined);
        if (!cancelled) answer = await ask();
      }
    } catch (error) {
      show({ step: 'done', text: noAnswerText(messageOf(error, 'the connection to your company closed.')) });
      return cancelled ? CANCELLED : signedIn;
    }
    if (cancelled) return CANCELLED;
    const now = env.accounts.peek().find((entry) => entry.id === account.id) ?? account;
    const { text, tone, refused, retry } = planAnswer(provider, answer, quotaLabel(now.limits, Date.now()));
    if (tone === 'error') return fail('check', refused ? 'plan' : retry ? 'sign-in' : 'install', text, { accountId: account.id, ...(refused ? { refused } : {}), ...(retry ? { retry } : {}) });
    show({ step: 'done', text, ...(tone ? { tone } : {}) });
    return signedIn;
  };

  const isEnd = (value: Account | PlanResult): value is PlanResult => 'ok' in value;

  const run = async (): Promise<PlanResult> => {
    // the Google plan that already works on this PC: the add answers with it again
    const had = provider === 'antigravity' ? env.accounts.peek().find((entry) => entry.provider === provider && isPlanSignedIn(entry))?.id : undefined;
    const size = downloadOf(env.report(), provider);
    if (size && env.fetch && provider !== 'antigravity') {
      show({ step: 'install', text: '' }); // the question stands over it
      try {
        if (!(await env.fetch(provider, size, (text) => show({ step: 'install', text }))) || cancelled) return CANCELLED;
      } catch (error) { return cancelled ? CANCELLED : fail('install', 'install', messageOf(error, `Could not install ${CLI[provider]}.`)); }
    }
    const account = await signIn(!size && cliMissing(env.report(), provider));
    if (cancelled) return CANCELLED;
    if (isEnd(account)) return account;
    if (account.id !== had) return check(account);
    show({ step: 'done', text: GOOGLE_ALREADY, tone: 'ok' });
    return { ok: true, accountId: account.id };
  };

  return {
    done: run(),
    cancel() { cancelled = true; abortWait?.(); },
    async again() {
      const id = cancelled ? undefined : waitingFor;
      if (!id) return undefined;
      const started = await env.rpc.login(id).catch(() => undefined);
      if (cancelledMeanwhile(id) || cancelled) return null; // the X, or the card let go, while this call was out
      const shown = started?.url ? started : returning;
      if (shown && appOpens(shown) && openAwaySignIn(id, shown)) return null;
      return typeof started?.url === 'string' ? started.url : undefined;
    },
  };
}
