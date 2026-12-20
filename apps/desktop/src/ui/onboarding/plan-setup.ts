// The model setup's three plan buttons (plan-actions.tsx) each add an account and start its official sign-in.
// accounts.add installs a missing CLI first (the one install path) and creates a separate sign-in profile – or signs in to the one of this plan
// that never signed in, so "Start again" leaves no second entry (runtime/accounts/cli-homes.ts). Accounts that signed in
// stay as they are. Wait for this account's sign-in through events and a re-check on window focus (no timer of its own, no
// polling), then report that it signed in; a re-check that finds it still signed out never lets the line claim the browser
// finishes it (it may be closed): it offers the page again or "Start again" (notFinishedText). No model turn is sent,
// even when another account already works.
// "Google plan" is Google Antigravity (personal Google accounts), which keeps one sign-in per PC: a second click names
// the one that works. AF-024 (Autark-Plus #24): a refused sign-in ends the flow with the agent's reason, and the install
// and the sign-in start share one deadline, so a runtime call that never answers never leaves "Installing…" standing.
// A newer flow cancels the running one: it stops at its next step and shows nothing. A sign-in started from the phone
// opens its sheet (settings/away-sign-in.ts). The runtime is the sign-in's only clock (Vera 08.12.2026): it stops a
// sign-in after 5 minutes (15 from the phone) and says so through account.sign_in_failed, which ends this wait with its
// reason and "Start again" (`retry`); opening the sign-in page again (again()) asks the runtime, which starts its wait over.
// Owns: this flow, its steps and texts. Never: renders, writes settings, reads or logs a token or the sign-in address.

import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import type { Account, DetectionReport } from '../../shared/model/providers.ts';
import { openAwaySignIn } from '../settings/away-sign-in.ts';

export type PlanProvider = 'codex' | 'claude' | 'antigravity';

/** The three buttons, in this order. */
export const PLAN_PROVIDERS: readonly PlanProvider[] = ['claude', 'codex', 'antigravity'];
export const PLAN_LABELS: Record<PlanProvider, string> = { claude: 'Claude plan', codex: 'ChatGPT plan', antigravity: 'Google plan' };
/** The program that is installed. */
const CLI: Record<PlanProvider, string> = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Google Antigravity' };
const SIGNED_IN: Record<PlanProvider, string> = { codex: 'ChatGPT account signed in', claude: 'Claude account signed in', antigravity: 'Google account signed in' };
export const GOOGLE_ALREADY = 'Already signed in – Antigravity keeps one Google account per PC.';

export const SIGN_IN_TEXT = 'Finish signing in in your browser…';
/** Sara's first-setup test 07.12.2026: Anthropic's page asks to "Authorize" Claude Code, a name the person never chose. */
export const signInText = (provider: PlanProvider): string => provider === 'claude' ? `${SIGN_IN_TEXT} Claude asks you to "Authorize" – click it, then come back here.` : SIGN_IN_TEXT;
/**
 * Stanislaus 20.12.2026: he closed the browser mid sign-in and the card still said the browser would finish it. The app
 * cannot see the browser, only the person coming back to it: back here, not signed in, the line says so and offers the page
 * again (it continues the same sign-in) – or, with no page printed, "Start again".
 */
export const notFinishedText = (page: boolean): string => `Not signed in yet. Closed the browser? ${page ? 'Click "Open sign-in page" to continue.' : 'Press Start again.'}`;
/** AF-024 (Autark-Plus #24): the install's share of add's deadline – the runtime's 5-minute install stop (install.ts) plus a margin. */
export const INSTALL_WAIT_MS = 6 * 60_000;
/** … and the sign-in start's, above the runtime's own start budget (a slow CLI: 30 s `--help` + 90 s initialize). */
export const START_WAIT_MS = 3 * 60_000;
export const installTooLong = (provider: PlanProvider) => `Connecting your ${PLAN_LABELS[provider]} took too long. Check your connection and try again.`;
export const startTooLong = (provider: PlanProvider) => `${CLI[provider]} did not start its sign-in in time – try again.`;

/** 09.12.2026 (Sara): what the 1–2 minutes are – "Installing the ChatGPT connection… (1–2 min)". */
export const installText = (provider: PlanProvider): string => `Installing the ${PLAN_LABELS[provider].replace(/ plan$/, '')} connection… (1–2 min)`;

export type PlanStep = 'install' | 'sign-in' | 'done';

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
}

export type PlanResult =
  | { ok: true; accountId: string }
  | { ok: false; reason: 'install' | 'sign-in' | 'cancelled'; message: string };

/** The runtime calls the flow makes (plan-actions.tsx wires them to rpc.call). */
export interface PlanRpc {
  /** Installs a missing program first (runtime/accounts/service.ts add), then starts the sign-in. */
  add(provider: PlanProvider): Promise<Account & { signInUrl?: string } & AwaySignIn>;
  /** accounts.detect: the runtime checks the open sign-ins again (events bring the change). */
  recheck(): Promise<unknown>;
  /** accounts.login for a running sign-in: the person asked for its page again – the runtime starts its stop over and hands back the page. */
  login(id: string): Promise<{ url?: string }>;
}

export interface PlanEnv {
  rpc: PlanRpc;
  /** The accounts as the runtime's events keep them (lib/store.ts accounts). */
  accounts: { peek(): readonly Account[]; subscribe(fn: (value: readonly Account[]) => void): () => void };
  /** The latest PC scan: a missing program makes the line say "Installing…" while add installs it (null: none yet). */
  report: () => DetectionReport | null;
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
 * (undefined while no wait runs or none came back).
 */
export interface PlanFlow { done: Promise<PlanResult>; cancel(): void; again(): Promise<string | undefined> }

const WORKS: ReadonlySet<Account['state']> = new Set(['ok', 'cooling']);
const CANCELLED: PlanResult = { ok: false, reason: 'cancelled', message: '' };

/** Authentication finished, including Claude Free (signed in even though its plan cannot run agents). */
export const isPlanSignedIn = (account: Account) => WORKS.has(account.state) || (account.state === 'error' && account.plan?.trim().toLowerCase() === 'free');

/** The scan lists this CLI and found no program: it is missing (no entry: not known – demo, an old report). */
export function cliMissing(report: DetectionReport | null, provider: PlanProvider): boolean {
  const cli = report?.clis.find((entry) => entry.provider === provider);
  return cli !== undefined && !cli.path;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** Starts the flow for `provider`; `cancel()` stops it at its next step (the card starts another or closes). */
export function startPlanSetup(provider: PlanProvider, env: PlanEnv): PlanFlow {
  let cancelled = false;
  let abortWait: (() => void) | undefined;
  /** Set while the browser wait runs: the account whose page the person may ask for again. */
  let waitingFor: string | undefined;
  /** The sign-in page the card holds while it waits. */
  let shownPage: string | undefined;
  const show = (view: Omit<PlanView, 'provider'>) => { if (!cancelled) env.show({ provider, ...view }); };
  const fail = (step: PlanStep, reason: Exclude<PlanResult, { ok: true }>['reason'], message: string, extra: Pick<PlanView, 'url' | 'retry' | 'accountId'> = {}): PlanResult => {
    show({ step, text: message, tone: 'error', ...extra });
    return { ok: false, reason, message };
  };

  /** A runtime call with a deadline: rejects with `message` when it has not answered after `ms`. */
  const within = <T>(work: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
    const stop = env.deadline?.(ms, () => reject(new Error(message)));
    work.then((value) => { stop?.(); resolve(value); }, (error: unknown) => { stop?.(); reject(error); });
  });

  /**
   * Step 3: resolves with the account once it is settled (works, or the Free plan), its refusal or the runtime's stop, 'gone' when it was removed, else 'cancelled'.
   * `back`: the person came back to the window and the re-check found it still not signed in (the browser may be closed).
   */
  const waitSignedIn = (id: string, known: Failures, back: () => void) => new Promise<Waited>((resolve) => {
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
    stops.push(env.focus(() => {
      void env.rpc.recheck().catch(() => undefined).then(() => {
        const account = env.accounts.peek().find((entry) => entry.id === id);
        if (!done && !cancelled && !(account && isPlanSignedIn(account))) back();
      });
    }));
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
      const { signInUrl, code, paste, ...rest } = await within(env.rpc.add(provider), missing ? INSTALL_WAIT_MS + START_WAIT_MS : START_WAIT_MS, missing ? installTooLong(provider) : startTooLong(provider));
      account = rest;
      url = signInUrl;
      away = { code, paste };
    } catch (error) { return cancelled ? CANCELLED : fail(step, missing ? 'install' : 'sign-in', messageOf(error, missing ? `Could not install ${CLI[provider]}.` : 'Could not start the sign-in – try again.')); }
    if (cancelled) return CANCELLED;
    // the same entry as a stopped attempt: its old reason goes (a new one that already arrived stays)
    if (known[account.id] && env.failures?.peek()[account.id] === known[account.id]) env.forget?.(account.id);
    // the account as the signal holds it now (an event may have brought its sign-in already)
    const fresh = env.accounts.peek().find((entry) => entry.id === account.id) ?? account;
    if (isPlanSignedIn(fresh)) return fresh;
    // started from the phone: its sheet opens (the runtime gives an away sign-in 15 minutes, its device code's life)
    openAwaySignIn(fresh.id, { signInUrl: url, ...away });
    shownPage = url;
    show({ step: 'sign-in', text: signInText(provider), url });
    // 3. the browser
    const waited = await waitSignedIn(fresh.id, known, () => show({ step: 'sign-in', text: notFinishedText(Boolean(shownPage)), url: shownPage, ...(shownPage ? {} : { retry: true as const }) }));
    if (waited === 'cancelled' || cancelled) return CANCELLED;
    if (waited === 'gone') return fail('sign-in', 'sign-in', 'The sign-in was removed – try again.');
    if ('refused' in waited) return fail('sign-in', 'sign-in', waited.refused, { accountId: fresh.id, retry: true });
    return waited;
  };

  const isEnd = (value: Account | PlanResult): value is PlanResult => 'ok' in value;

  const run = async (): Promise<PlanResult> => {
    // the Google plan that already works on this PC: the add answers with it again
    const had = provider === 'antigravity' ? env.accounts.peek().find((entry) => entry.provider === provider && isPlanSignedIn(entry))?.id : undefined;
    const account = await signIn(cliMissing(env.report(), provider));
    if (cancelled) return CANCELLED;
    if (isEnd(account)) return account;
    show({ step: 'done', text: account.id === had ? GOOGLE_ALREADY : SIGNED_IN[provider], tone: 'ok' });
    return { ok: true, accountId: account.id };
  };

  return {
    done: run(),
    cancel() { cancelled = true; abortWait?.(); },
    async again() {
      const id = cancelled ? undefined : waitingFor;
      if (!id) return undefined;
      const started = await env.rpc.login(id).catch(() => undefined);
      const page = typeof started?.url === 'string' ? started.url : undefined;
      // the page opens again: the line goes back to the browser (a "Not signed in yet" from the return goes)
      if (waitingFor === id) { shownPage = page ?? shownPage; show({ step: 'sign-in', text: signInText(provider), url: shownPage }); }
      return page;
    },
  };
}
