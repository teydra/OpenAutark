// Sign-in and sign-out through the official CLIs, under each account's own home (homeEnv):
// Codex and Claude Code log in headless – the CLI opens the browser itself, stopped after 5 min;
// Kimi Code's `kimi login` (an OAuth device code the person reads there, B-044) runs in a visible
// terminal window (terminal-login.ts), and so does Copilot CLI itself, where the person types /login
// (no sign-out Workforce could start for either; Gemini CLI signs in through ACP, accounts/acp-plans.ts). Grok Build's
// `grok login` (#28: xAI's sign-in page, or a device code where no browser opens) runs in such a window too. A
// finished sign-in process triggers an account check. Terminal windows may
// stay open (and on macOS the launcher returns at once), so their accounts are also checked on
// recheck() – the account service calls it on detection, which Settings asks for when the person
// comes back to the window – until the sign-in or sign-out shows, at most 30 min after it opened.
// dispose() (shutdown) closes them all; from then on no check starts and no account is read.
// Every sign-in process starts in `cwd` (the empty engine folder, else temp), never in the process cwd
// or the workspace – except a CLI that is itself an agent (Copilot CLI): it can run commands and write
// files, so each of its windows starts in a new empty folder below `agentRoot`, and nothing it leaves
// becomes project config for the processes that start in `cwd`.
// B-051 L4: the headless sign-ins (Codex, Claude Code) pipe stdout and stderr (stdin stays closed, except B-091's away Claude Code); the
// sign-in page URL they print (sign-in-url.ts: the first https URL on a known sign-in host) is kept in
// memory with the running process – gone when it exits – and login() waits up to URL_WAIT_MS for it, so
// the person can open the page when the CLI could not open a browser. Every other byte is dropped unread.
// B-091: an "away" sign-in (the person is on their phone, not at this PC) of Codex or Claude Code finishes on the
// phone: Codex runs `login --device-auth` and hands back the page and its one-time code; Claude Code runs as usual
// with stdin piped and BROWSER set to a harmless no-op (nothing opens on the PC) and hands back the page with
// `paste` – the code the page shows the person comes back through code(), written to the CLI's stdin. Away
// sign-ins live up to AWAY_MS (device codes expire after 15 min), the others LOGIN_MS – counted from the person's last
// call for the page (Sara's student test 08.12.2026: reopened 39 s before the end, the sign-in still stopped).
// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben"): with `returns` – the phone app can listen where the
// page returns to – an away sign-in needs no code at all: the CLI is asked for the page that returns to its own listener
// (sign-in-return.ts), the app takes the page's answer on the phone and returned() replays it here. A CLI that does not
// know that way gets the code one at once. An away sign-in that still runs is handed back with its page also on a new click
// (the phone opens the page itself), and pending() names it to the phone that started it, so a reloaded page shows it again.
// Owns: running sign-in processes, their sign-in page while they run, and the open terminal sign-ins.
// Never: reads tokens, files in the account home or what the person types in the terminal; never logs or
// stores the sign-in URL, the one-time code, a pasted code or the page's answer (they only go back to the caller / into the CLI).

import os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { SIGN_IN_ENDED, signInStopped, type Account, type ProviderId } from '../../shared/model/providers.ts';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import type { Logger } from '../contracts.ts';
import type { CliId, Executable, ExecutableFinder } from './executables.ts';
import { openTerminal, type TerminalDeps } from './terminal-login.ts';
import { watchSignInUrl } from './sign-in-url.ts';
import { replay, RETURN_FLOWS, type ReturnFlow } from './sign-in-return.ts';
import { returnPoint, returnsTo, type ReturnPoint } from '../../shared/model/sign-in-return.ts';
import { letGo } from '../engines/shared.ts';
import { checkReason } from './check-result.ts';
import { childEnv } from '../engines/codex/server.ts';
import { acpHomeEnv, acpProvider } from '../engines/acp/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';

/**
 * `agent`: the CLI is itself an agent, so each window starts in a new empty folder (SignIns.agentFolder).
 * `away` (B-091): the sign-in finished on another device – its args, and `paste` when the page's code comes back by code().
 */
interface Flow { login: string[]; logout?: string[]; terminal?: true; agent?: true; away?: { args: string[]; paste?: true } }
type Action = 'login' | 'logout';
/** Where the person finishes a sign-in: at this PC, on another device with a code (B-091), or there by confirming alone (2.1.110). */
type Way = 'here' | 'code' | 'returns';
/** `returns`: the asking device can take the page's answer itself; `device`: who asks, for pending(). */
export interface AwayAsk { returns?: boolean; device?: string }

const FLOWS: Partial<Record<ProviderId, Flow>> = {
  codex: { login: ['login'], logout: ['logout'], away: { args: ['login', '--device-auth'] } },
  claude: { login: ['auth', 'login', '--claudeai'], logout: ['auth', 'logout'], away: { args: ['auth', 'login', '--claudeai'], paste: true } },
  copilot: { login: [], terminal: true, agent: true },
  'kimi-cli': { login: ['login'], terminal: true },
  'grok-cli': { login: ['login'], terminal: true }, // #28 (Autark-Plus)
};
/** The executable of a provider's CLI (Kimi Code's is `kimi`, Grok Build's `grok`). */
const cliOf = (provider: ProviderId): CliId => acpProvider(provider)?.cli ?? provider as CliId;
export const LOGIN_MS = 5 * 60_000;
export const AWAY_MS = 15 * 60_000;
/** How long code() waits for the CLI to take the pasted code and end. */
export const CODE_WAIT_MS = 60_000;
/** How long a CLI that was told to end after its sign-in may take (it may still save it). */
const END_MS = 10_000;
const LOGOUT_MS = 15_000;
export const RECHECK_MS = 30 * 60_000;
/** How long login() waits for the sign-in page URL a headless sign-in prints (B-051 L4). */
export const URL_WAIT_MS = 4_000;
/** The same for an away sign-in: without its page the phone has nothing to open, and a cold CLI start on a loaded PC takes up to 30 s (engines/claude/status.ts). */
export const AWAY_URL_WAIT_MS = 45_000;
const NO_PAGE = 'no sign-in page came';
const ENDED = 'The sign-in ended – start it again.';
/** BROWSER for an away sign-in: a program that opens nothing (where.exe without arguments only prints an error). */
const noBrowser = (env: NodeJS.ProcessEnv): string => process.platform === 'win32' ? path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe') : '/usr/bin/true';

/**
 * A running sign-in or sign-out process; `url`/`printed`: a headless sign-in's page and when it printed it (or ended);
 * `way`: how it runs, `asked`: how it was asked for (a CLI without `returns` runs with a code); `device`: who asked last;
 * `code`/`paste` (B-091): an away sign-in's one-time code, its page's code goes to stdin; `point` (2.1.110): where its page
 * returns to, `handed`: the page's answer went to the CLI – once –, `taken`: the CLI said whether it is signed in;
 * `ended`: the process ended and its account check is done; `wait`: starts a headless sign-in's stop timer over;
 * `stopped`: why this app ended it ('cancelled', or the stop timer's words).
 */
interface Running { lease: Lease; action: Action; url?: string; printed?: Promise<void>; way: Way; asked?: Way; device?: string; code?: string; paste?: true; point?: ReturnPoint; handed?: Promise<void>; taken?: boolean; ended?: Promise<Account['state'] | undefined>; wait?: () => void; stopped?: string }
export type SignInStart = { started: boolean; url?: string; code?: string; paste?: true; returns?: true };
type Shown = Omit<SignInStart, 'started' | 'url'> & { url: string };
/** The running sign-in as its caller sees it (nothing before its page came). */
const shownOf = ({ url, code, paste, way }: Running): Shown | undefined =>
  (url ? { url, ...(code ? { code } : {}), ...(paste ? { paste } : {}), ...(way === 'returns' ? { returns: true as const } : {}) } : undefined);

/** The variables that point a CLI at the account's own home (none for the default CLI home; Kimi Code's KIMI_CODE_HOME from the ACP table). */
export function homeEnv(account: Pick<Account, 'provider' | 'home'>): Record<string, string> {
  if (!account.home) return {};
  if (account.provider === 'codex') return { CODEX_HOME: account.home };
  return account.provider === 'claude' ? { CLAUDE_CONFIG_DIR: account.home } : acpHomeEnv(account);
}

export interface SignInDeps {
  finder: ExecutableFinder;
  supervisor: Supervisor;
  env?: NodeJS.ProcessEnv;
  now: () => number;
  label(provider: ProviderId): string;
  /** The account check after a sign-in (resolves when it is done). */
  check(id: string): Promise<void>;
  /** A headless sign-in ended without the account working: account.sign_in_failed with its reason (service.ts). */
  failed?(id: string, message: string): void;
  /** One line per sign-in start and end: account id, provider and the outcome – never the page, a code or who signs in. */
  log?: Logger;
  state(id: string): Account['state'] | undefined;
  /** Platform and PATH lookup for the terminal window (tests). */
  terminal?: Partial<Omit<TerminalDeps, 'supervisor'>>;
  /**
   * Folder the sign-in CLIs start in (default the OS temp folder), never the process cwd: Claude Code's
   * `auth` commands take no --setting-sources, so a `.claude/settings.json` there would hand them its env.
   */
  cwd?: string;
  /** Below this folder (default the OS temp folder) each agent sign-in gets a new empty one; never `cwd`. */
  agentRoot?: string;
  mkdir?: (dir: string) => Promise<void>;
  /** How long login() waits for a headless sign-in's page URL (default URL_WAIT_MS, away AWAY_URL_WAIT_MS; tests 0). */
  urlWaitMs?: number;
  /** This app's version, for the CLI that asks who signs in (Codex's app server). */
  version?: string;
}

/** Waits for `done`, at most `ms`; the timer never keeps the process alive. */
async function atMost(done: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([done, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); timer.unref?.(); })]);
  } finally { clearTimeout(timer); }
}

export class SignIns {
  private readonly deps: SignInDeps;
  private readonly running = new Map<string, Running>();
  /** Terminal sign-ins/-outs still to confirm: account id → when the window opened and what it should end in. */
  private readonly open = new Map<string, { since: number; action: Action }>();
  /** Set by dispose(): the monitor is stopped and the database closes next, so nothing is checked or read. */
  private disposed = false;
  /** An away sign-in whose page is still awaited: a second tap gets the same one. */
  private readonly opening = new Map<string, { way: Way; start: Promise<SignInStart> }>();
  /** The last sign-in per account that got its page's answer: a phone that lost the connection meanwhile asks again. */
  private readonly answered = new Map<string, { point: ReturnPoint; ok: boolean }>();

  constructor(deps: SignInDeps) { this.deps = deps; }

  /**
   * `url` (with `page`): the sign-in page a headless sign-in printed within URL_WAIT_MS (also for one that already runs).
   * `away` (B-091, Codex and Claude Code): the person finishes it on another device – with `code` or `paste`, or with `ask.returns`
   * by confirming alone (see the header); a running sign-in of another kind is replaced – only by the person's own call
   * (`page`): an agent's never ends theirs. The person's call for a running sign-in's page starts its stop timer over; an
   * agent's call leaves it.
   * `fresh` (with `page`, Stanislaus 20.12.2026 "wenn ich auf den Button klicke einfach ein neuer Browser aufgeht"): the
   * person clicked a plan's sign-in button again – a sign-in running at this PC ends and a new one starts, whose CLI opens a
   * new browser window (the old one may have been closed). An away one goes on: its device opens the page itself.
   */
  async login(account: Account, page = true, away = false, fresh = false, ask: AwayAsk = {}): Promise<SignInStart> {
    const flow = FLOWS[account.provider];
    if (!flow) return { started: false };
    const way: Way = !away || !flow.away ? 'here' : ask.returns && RETURN_FLOWS[account.provider] ? 'returns' : 'code';
    const opening = this.opening.get(account.id);
    if (opening && !page) return { started: true };
    if (opening?.way === way) return opening.start;
    const running = this.running.get(account.id);
    if (running?.action === 'login' && (!page || (running.asked === way && !(fresh && way === 'here')))) {
      if (!page) return { started: true };
      running.wait?.();
      running.device = ask.device ?? running.device;
      return this.started(account);
    }
    const start = this.begin(account, flow, way, page, ask.device);
    if (way === 'here') return start;
    this.opening.set(account.id, { way, start });
    try { return await start; } finally { if (this.opening.get(account.id)?.start === start) this.opening.delete(account.id); }
  }

  /** Starts a sign-in – with `returns` first the one without a code, and the one with a code when its CLI does not know that way. */
  private async begin(account: Account, flow: Flow, asked: Way, page: boolean, device?: string): Promise<SignInStart> {
    const exe = await this.deps.finder.find(cliOf(account.provider));
    if (!exe) {
      this.note(account, 'failed', 'the program is not installed');
      throw new WorkforceError('unavailable', `${this.deps.label(account.provider)} is not installed.`);
    }
    this.answered.delete(account.id);
    for (let way = asked; ; way = 'code') {
      const lease = await this.start(account, flow, 'login', exe, way).catch((error: unknown) => {
        this.note(account, 'failed', checkReason(String(error)));
        throw error;
      });
      const entry = this.running.get(account.id);
      if (entry?.lease === lease) {
        Object.assign(entry, { asked, device });
        if (!flow.terminal) this.clock(account, entry, way === 'here' ? LOGIN_MS : AWAY_MS);
      }
      if (!page) return { started: true };
      const started = await this.started(account, way !== 'returns');
      if (started.url || way !== 'returns') return started;
      if (this.disposed || entry?.stopped === 'cancelled') throw new WorkforceError('not_found', ENDED); // removed, or another way was asked for meanwhile
    }
  }

  /** The stop timer of a headless sign-in, and why it ended when it did without the account working. */
  private clock(account: Account, entry: Running, stop: number): void {
    const { lease } = entry;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let clocked = false;
    entry.wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { clocked = true; entry.stopped = signInStopped(stop); void lease.release(); }, stop);
      timer.unref?.();
    };
    entry.wait();
    void lease.exited.then(() => clearTimeout(timer));
    // The one clock (Vera 08.12.2026): a sign-in that ended without the account working says why – the card waits for it.
    void entry.ended?.then((state) => {
      // shut down, ended by this app (a fresh sign-in or the account's removal), its own call said why, or a newer sign-in or sign-out took its place
      if (this.disposed || entry.stopped === 'cancelled' || entry.stopped === NO_PAGE || this.running.has(account.id)) return;
      if (state !== 'needs_login') return; // never finished = still signed out; Free, off or a check error did finish (Vera)
      this.deps.failed?.(account.id, clocked ? signInStopped(stop) : SIGN_IN_ENDED);
    });
  }

  /**
   * B-091: the code the sign-in page showed the person, written to the running away Claude Code sign-in; resolves once
   * it ended and its account was checked (at most CODE_WAIT_MS) – ok: the account works now. The code is never kept.
   */
  async code(id: string, code: string): Promise<{ ok: boolean }> {
    const entry = this.running.get(id);
    const stdin = entry?.paste ? entry.lease.child.stdin : null;
    if (!entry?.ended || !stdin) throw new WorkforceError('not_found', ENDED);
    stdin.write(`${code.trim()}\n`);
    await atMost(entry.ended, CODE_WAIT_MS);
    return { ok: this.works(id) };
  }

  /**
   * 2.1.110: the answer the sign-in page sent the phone's browser back with (its query), replayed to the CLI's own listener;
   * resolves like code(). Only the running sign-in's own answer goes on, and only once: asked again (the phone lost
   * the connection meanwhile), it waits for the same end, or says how that sign-in ended. The query is never kept.
   */
  async returned(id: string, query: string): Promise<{ ok: boolean }> {
    const entry = this.running.get(id);
    const last = this.answered.get(id);
    if (!entry?.point && last && returnsTo(last.point, query)) return { ok: last.ok || this.works(id) };
    if (!entry?.ended || !entry.point) throw new WorkforceError('not_found', ENDED);
    if (!returnsTo(entry.point, query)) throw new WorkforceError('bad_request', 'This answer belongs to another sign-in.');
    entry.handed ??= this.hand(entry, entry.point, query);
    await Promise.all([entry.handed, atMost(entry.ended, CODE_WAIT_MS)]);
    return { ok: this.works(id) || entry.taken === true }; // taken: signed in, its account check may still run
  }

  /** The CLI took the page's answer or it did not: a code works once, so a sign-in that did not take it ends. */
  private async hand(entry: Running, point: ReturnPoint, query: string): Promise<void> {
    const given = await replay(point, query, CODE_WAIT_MS).then(() => !new URLSearchParams(query).has('error'), () => false);
    if (given && entry.ended) await atMost(entry.ended, CODE_WAIT_MS);
    if (entry.taken !== true) await entry.lease.release();
  }

  /** The away sign-in this device started that still waits for the person, for its page after a reload (2.1.110). */
  pending(device: string): (Shown & { id: string }) | undefined {
    for (const [id, entry] of this.running) {
      const shown = entry.device === device && entry.way !== 'here' && !entry.handed ? shownOf(entry) : undefined;
      if (shown) return { id, ...shown };
    }
    return undefined;
  }

  private works(id: string): boolean {
    const state = this.deps.state(id);
    return state === 'ok' || state === 'cooling';
  }

  /** The running sign-in's page, waiting at most urlWaitMs for it to be printed (none once the process ended). `last`: an away one without it ends, and says so. */
  private async started({ id, provider }: Account, last = true): Promise<SignInStart> {
    const entry = this.running.get(id);
    const far = entry !== undefined && entry.way !== 'here';
    const wait = this.deps.urlWaitMs ?? (far ? AWAY_URL_WAIT_MS : URL_WAIT_MS);
    const missing = () => entry?.url === undefined || (entry.way === 'code' && !entry.paste && entry.code === undefined);
    if (entry?.printed && missing() && wait > 0) await atMost(entry.printed, wait);
    const shown = entry && this.running.get(id) === entry ? shownOf(entry) : undefined;
    if (shown || !far || !last || wait <= 0) return { started: true, ...shown };
    if (entry.stopped) throw new WorkforceError('not_found', ENDED); // replaced or removed meanwhile
    entry.stopped = NO_PAGE;
    await entry.lease.release();
    throw new WorkforceError('unavailable', `${this.deps.label(provider)} did not open its sign-in page. Try again.`);
  }

  /** 'window': a sign-out that continues in a terminal (checked like a sign-in); 'done': signed out or no CLI. */
  async logout(account: Account): Promise<'window' | 'done'> {
    const flow = FLOWS[account.provider];
    const exe = flow?.logout ? await this.deps.finder.find(cliOf(account.provider)) : null;
    if (!flow?.logout || !exe) return 'done';
    const lease = await this.start(account, flow, 'logout', exe);
    if (flow.terminal) return 'window';
    await atMost(lease.exited, LOGOUT_MS);
    await lease.release();
    return 'done';
  }

  /** The person came back: checks every terminal sign-in opened in the last 30 min; resolves when the checks are done. */
  async recheck(): Promise<void> {
    const now = this.deps.now();
    for (const [id, entry] of [...this.open]) if (now - entry.since >= RECHECK_MS) this.open.delete(id);
    await Promise.all([...this.open.keys()].map((id) => this.settle(id)));
  }

  /** The account is being removed: closes its sign-in window or process. */
  async cancel(id: string): Promise<void> {
    this.open.delete(id);
    const running = this.running.get(id);
    this.running.delete(id);
    if (running) running.stopped = 'cancelled';
    await running?.lease.release();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const leases = [...this.running.values()].map((entry) => entry.lease);
    this.running.clear();
    this.open.clear();
    this.answered.clear();
    await Promise.all(leases.map((lease) => lease.release()));
  }

  private async start(account: Account, flow: Flow, action: Action, exe: Executable, way: Way = 'here'): Promise<Lease> {
    const earlier = this.running.get(account.id);
    if (earlier) earlier.stopped = 'cancelled';
    await earlier?.lease.release(); // a sign-in replaces an open sign-out window and vice versa
    const extra = homeEnv(account);
    const back = way === 'returns' ? RETURN_FLOWS[account.provider] : undefined;
    const far = way === 'code' ? flow.away : undefined;
    const paste = far?.paste;
    const base = this.deps.env ?? process.env;
    const env = childEnv(base, paste || back ? { ...extra, ...back?.env, BROWSER: noBrowser(base) } : extra);
    const owner = `${action}:${account.id}`;
    const title = `${this.deps.label(account.provider)} ${action === 'login' ? 'sign-in' : 'sign-out'}`;
    const cwd = flow.agent ? await this.agentFolder() : this.deps.cwd ?? os.tmpdir();
    const args = back?.args ?? far?.args ?? flow[action] ?? [];
    const page = action === 'login' && !flow.terminal; // B-051 L4: a headless sign-in prints its page
    const lease = flow.terminal
      ? await openTerminal({ supervisor: this.deps.supervisor, ...this.deps.terminal }, { exe, args, env, extra, title, cwd }, owner)
      : this.deps.supervisor.spawn({ command: exe.command, args: [...exe.prefixArgs, ...args], owner, kind: 'light', cwd, env, stdio: page ? [paste || back ? 'pipe' : 'ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'ignore'] });
    lease.mayOpenBrowser(); // cancel, timeout and quit end the CLI and its window, never a browser it started
    if (paste || back) lease.child.stdin?.on('error', () => undefined); // a code written after the CLI closed its stdin (EPIPE)
    const entry: Running = { lease, action, way, ...(paste ? { paste } : {}) };
    if (page) {
      let printed: () => void = () => {};
      entry.printed = new Promise<void>((resolve) => { printed = resolve; });
      const wantCode = way === 'code' && !paste; // Codex device sign-in: the page and its one-time code
      const shown = () => { if (entry.url && (!wantCode || entry.code)) printed(); };
      if (back) this.ask(entry, back, printed);
      else watchSignInUrl([lease.child.stdout, lease.child.stderr], (url) => { entry.url = url; shown(); }, wantCode ? (code) => { entry.code = code; shown(); } : undefined);
      void lease.exited.then(() => { entry.url = undefined; entry.code = undefined; printed(); }); // gone with the process
    }
    this.running.set(account.id, entry);
    if (action === 'login') this.deps.log?.info('sign-in started', { account: account.id, provider: account.provider, ...(way === 'here' ? {} : { away: way }) });
    if (flow.terminal) this.open.set(account.id, { since: this.deps.now(), action });
    entry.ended = lease.exited.then(async (exit) => {
      if (this.running.get(account.id)?.lease === lease) {
        this.running.delete(account.id);
        if (entry.point && entry.handed) this.answered.set(account.id, { point: entry.point, ok: entry.taken === true });
      }
      const state = !this.disposed && (action === 'login' || flow.terminal) ? await this.settle(account.id) : undefined;
      if (action === 'login' && !this.disposed) {
        if (state === 'ok' || state === 'cooling') this.note(account, 'ok');
        else if (entry.stopped === 'cancelled') this.note(account, 'cancelled');
        // a terminal sign-in's process is the window's launcher; on macOS it ends while the window is still open
        else this.note(account, 'failed', entry.stopped ?? `${flow.terminal ? 'terminal launcher' : 'program'} ended (exit ${exit}), account ${state ?? 'gone'}`);
      }
      return state;
    });
    return lease;
  }

  /** 2.1.110: asks the started CLI for the page that returns to it, and ends it once it says how the sign-in went. */
  private ask(entry: Running, flow: ReturnFlow, printed: () => void): void {
    const { lease } = entry;
    lease.child.stderr?.resume(); // drained, never read
    void flow.open(lease.child, this.deps.version ?? '0').then(({ url, done }) => {
      entry.point = returnPoint(url);
      if (entry.point) entry.url = url; // a page that returns nowhere here is none: the way with a code follows
      void done.then((ok) => { entry.taken = ok; void letGo(lease, END_MS); });
    }).catch(() => undefined).then(printed); // refused: the CLI does not know this way, or it ended
  }

  private note(account: Account, result: 'ok' | 'cancelled' | 'failed', reason?: string): void {
    this.deps.log?.info('sign-in ended', { account: account.id, provider: account.provider, result, ...(reason ? { reason } : {}) });
  }

  /** A new empty folder for one agent sign-in (<agentRoot>/agent-sign-in/<random>): what the agent writes or trusts there is never reused. */
  private async agentFolder(): Promise<string> {
    const dir = path.join(this.deps.agentRoot ?? os.tmpdir(), 'agent-sign-in', randomUUID());
    await (this.deps.mkdir ?? ((folder: string) => fsp.mkdir(folder, { recursive: true, mode: 0o700 }).then(() => undefined)))(dir);
    return dir;
  }

  /** Checks the account and hands back its state then; an open terminal sign-in is confirmed once it shows (or the account is gone or off). */
  private async settle(id: string): Promise<Account['state'] | undefined> {
    const entry = this.open.get(id);
    await this.deps.check(id).catch(() => undefined);
    if (this.disposed) return undefined; // shut down meanwhile
    const state = this.deps.state(id);
    const reached = entry?.action === 'logout' ? state === 'needs_login' : state === 'ok' || state === 'cooling';
    if (entry && this.open.get(id) === entry && (reached || state === undefined || state === 'disabled')) this.open.delete(id);
    return state;
  }
}
