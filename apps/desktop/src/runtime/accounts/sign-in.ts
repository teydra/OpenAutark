// Sign-in and sign-out through the official CLIs, under each account's own home (the table of ways: sign-in-flows.ts):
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
// B-091, 2.1.110 (every plan CLI, also those that use a window here): an "away" sign-in (the person is on their phone, not at
// this PC) runs without a window, opens nothing on the PC (BROWSER is a harmless no-op) and hands back its page – with a one-time
// code to type there, with nothing more when the page holds that code (`confirm`), or with `paste`: the code the page shows the
// person comes back through code(), written to the CLI's stdin. Away sign-ins live up to AWAY_MS (most device codes expire after
// 15 min), the others LOGIN_MS – counted from the person's last call for the page (Sara's student test 08.12.2026: reopened 39 s
// before the end, the sign-in still stopped).
// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben"): with `returns` – the phone app can listen where the
// page returns to – an away sign-in needs no code at all: the CLI is asked for the page that returns to its own listener
// (sign-in-return.ts), the app takes the page's answer on the phone and returned() replays it here. A CLI that does not
// know that way gets the code one at once. An away sign-in that still runs is handed back with its page also on a new click
// (the phone opens the page itself), and pending() names it to the phone that started it, so a reloaded page shows it again.
// Owns: running sign-in processes, their sign-in page while they run, and the open terminal sign-ins.
// Never: reads tokens, files in the account home (a sign-out without the CLI only deletes the login there) or what the person types in the terminal; never logs or
// stores the sign-in URL, the one-time code, a pasted code or the page's answer (they only go back to the caller / into the CLI).

import os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { SIGN_IN_ENDED, signInStopped, type Account, type ProviderId } from '../../shared/model/providers.ts';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import type { Logger } from '../contracts.ts';
import type { Executable, ExecutableFinder } from './executables.ts';
import { openTerminal, type TerminalDeps } from './terminal-login.ts';
import { holdsCode, watchSignInUrl } from './sign-in-url.ts';
import { replay, type ReturnFlow } from './sign-in-return.ts';
import { awayEnv, awayFlow, cliOf, FLOWS, homeEnv, wayOf, type AwayAsk, type Flow, type SignInStart, type Way } from './sign-in-flows.ts';
import { returnPoint, returnsTo, type ReturnPoint } from '../../shared/model/sign-in-return.ts';
import { letGo } from '../engines/shared.ts';
import { checkReason } from './check-result.ts';
import { childEnv } from '../engines/codex/server.ts';
import { endLogin } from '../devices/sync/login-cleanup.ts';
import { WorkforceError } from '../../shared/errors.ts';

type Action = 'login' | 'logout';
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
/**
 * A running sign-in or sign-out process; `url`/`printed`: a headless sign-in's page and when it printed it (or ended);
 * `way`: how it runs, `asked`: how it was asked for (a CLI without `returns` runs with a code); `device`: who asked last;
 * `inside`: that is the phone this runtime runs in – its browser reaches the CLI's own listener, so the app must not listen there;
 * `code`/`paste` (B-091): an away sign-in's one-time code, its page's code goes to stdin; `point` (2.1.110): where its page
 * returns to, `handed`: the page's answer went to the CLI – once –, `taken`: the CLI said whether it is signed in, `refusal`: why not;
 * `ended`: the process ended and its account check is done; `wait`: starts a headless sign-in's stop timer over;
 * `device`: who asked for it last; `devices`: every one that took part (undefined: this PC);
 * `stopped`: why this app ended it ('cancelled', or the stop timer's words).
 */
interface Running { lease: Lease; action: Action; url?: string; printed?: Promise<void>; way: Way; asked?: Way; device?: string; devices: Set<string | undefined>; inside?: boolean; code?: string; paste?: true; point?: ReturnPoint; handed?: Promise<void>; taken?: boolean; refusal?(): string | undefined; ended?: Promise<Account['state'] | undefined>; wait?: () => void; stopped?: string }
type Shown = Omit<SignInStart, 'started' | 'url'> & { url: string };
/** Whether all the person needs is there: the page, and its code unless the page holds that or hands one out. */
const complete = ({ url, code, paste, way }: Running): boolean => url !== undefined && (way !== 'code' || paste === true || code !== undefined || holdsCode(url));
/** The running sign-in as its caller sees it (nothing before its page came). */
const shownOf = ({ url, code, paste, way, inside }: Running): Shown | undefined => {
  if (!url) return undefined;
  if (way === 'returns') return { url, ...(inside ? { confirm: true } : { returns: true }) };
  if (way === 'code' && holdsCode(url)) return { url, confirm: true };
  return { url, ...(code ? { code } : {}), ...(paste ? { paste } : {}) };
};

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
  /** Who signs in to this account's home (signer.ts): a sign-in starts; its CLI ended; it is over, `done` once the person is through (`devices`: every one that took part, undefined for this PC; `told`: the CLI's own end says so, not a window's) – not while a newer one runs. */
  signing?(account: Account): void;
  exited?(account: Account): void;
  signed?(account: Account, done: boolean, devices: ReadonlyArray<string | undefined>, told?: boolean): void;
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
  /** How many sign-ins an account had: only the end of its newest one says who signed in. */
  private readonly turns = new Map<string, number>();
  /** Terminal sign-ins/-outs still to confirm: account id → when the window opened and what it should end in. */
  private readonly open = new Map<string, { since: number; action: Action }>();
  /** Set by dispose(): the monitor is stopped and the database closes next, so nothing is checked or read. */
  private disposed = false;
  /** An away sign-in whose page is still awaited: a second tap gets the same one. */
  private readonly opening = new Map<string, { way: Way; start: Promise<SignInStart> }>();
  /** The last sign-in per account that got its page's answer: a phone that lost the connection meanwhile asks again. */
  private readonly answered = new Map<string, Running>();

  constructor(deps: SignInDeps) { this.deps = deps; }

  /**
   * `url` (with `page`): the sign-in page a headless sign-in printed within URL_WAIT_MS (also for one that already runs).
   * `away` (B-091): the person finishes it on another device – with `code` or `paste`, or where the CLI has a page for it
   * (`confirm`, with `ask.returns` also `returns`) by confirming alone; a running sign-in of another kind is replaced – only by
   * the person's own call (`page`): an agent's never ends theirs. The person's call for a running sign-in's page starts its stop
   * timer over; an agent's call leaves it.
   * `fresh` (with `page`, Stanislaus 20.12.2026 "wenn ich auf den Button klicke einfach ein neuer Browser aufgeht"): the
   * person clicked a plan's sign-in button again – a sign-in running at this PC ends and a new one starts, whose CLI opens a
   * new browser window (the old one may have been closed). An away one goes on: its device opens the page itself.
   */
  async login(account: Account, page = true, away = false, fresh = false, ask: AwayAsk = {}): Promise<SignInStart> {
    const flow = FLOWS[account.provider];
    const way = wayOf(account.provider, away, ask);
    if (!flow || (way === 'here' && !flow.login)) return { started: false };
    const opening = this.opening.get(account.id);
    if (opening && !page) return { started: true };
    if (opening?.way === way) return opening.start;
    const running = this.running.get(account.id);
    if (running?.action === 'login' && (!page || (running.asked === way && !(fresh && way === 'here')))) {
      if (!page) return { started: true };
      running.wait?.();
      if (ask.device) Object.assign(running, { device: ask.device, inside: ask.inside });
      running.devices.add(ask.device);
      this.last(account.id, running);
      return this.started(account);
    }
    const start = this.begin(account, flow, way, page, ask);
    if (way === 'here') return start;
    this.opening.set(account.id, { way, start });
    try { return await start; } finally { if (this.opening.get(account.id)?.start === start) this.opening.delete(account.id); }
  }

  /** Starts a sign-in – with `returns` first the one without a code, and the one with a code when its CLI does not know that way. */
  private async begin(account: Account, flow: Flow, asked: Way, page: boolean, { device, inside }: AwayAsk): Promise<SignInStart> {
    const exe = await this.deps.finder.find(cliOf(account.provider));
    if (!exe) {
      this.note(account, 'failed', 'the program is not installed');
      throw new WorkforceError('unavailable', `${this.deps.label(account.provider)} is not installed.`);
    }
    this.answered.delete(account.id);
    for (let way = asked; ; way = 'code') {
      const lease = await this.start(account, flow, 'login', exe, way).catch((error: unknown) => {
        this.note(account, 'failed', checkReason(String(error)));
        if (!this.running.has(account.id)) this.deps.signed?.(account, false, []);
        throw error;
      });
      const entry = this.running.get(account.id);
      if (entry?.lease === lease) {
        Object.assign(entry, { asked, device, inside });
        entry.devices.add(device);
        if (way !== 'here' || !flow.terminal) this.clock(account, entry, way === 'here' ? LOGIN_MS : AWAY_MS);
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
      this.deps.failed?.(account.id, clocked ? signInStopped(stop) : entry.refusal?.() ?? SIGN_IN_ENDED);
    });
  }

  /**
   * B-091: the code the sign-in page showed the person, written to the running away sign-in's CLI; resolves once
   * it ended and its account was checked (at most CODE_WAIT_MS) – ok: the account works now. The code is never kept.
   */
  async code(id: string, code: string, device?: string): Promise<{ ok: boolean }> {
    const entry = this.running.get(id);
    const stdin = entry?.paste ? entry.lease.child.stdin : null;
    if (!entry?.ended || !stdin) throw new WorkforceError('not_found', ENDED);
    entry.devices.add(device);
    stdin.write(`${code.trim()}\n`);
    await atMost(entry.ended, CODE_WAIT_MS);
    return { ok: this.works(id) };
  }

  /**
   * 2.1.110: the answer the sign-in page sent the phone's browser back with (its query), replayed to the CLI's own listener;
   * resolves like code(). Only the running sign-in's own answer goes on, and only once: asked again (the phone lost
   * the connection meanwhile), it waits for the same end, or says how that sign-in ended. The query is never kept.
   */
  async returned(id: string, query: string, device?: string): Promise<{ ok: boolean }> {
    const entry = this.running.get(id);
    const last = this.answered.get(id);
    if (!entry?.point && last?.point && returnsTo(last.point, query)) return { ok: last.taken === true || this.works(id) };
    if (!entry?.ended || !entry.point) throw new WorkforceError('not_found', ENDED);
    if (!returnsTo(entry.point, query)) throw new WorkforceError('bad_request', 'This answer belongs to another sign-in.');
    entry.devices.add(device);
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

  /** The away sign-in this device asked for last that still waits for the person, for its page after a reload (2.1.110). */
  pending(device: string): (Shown & { id: string }) | undefined {
    let last: (Shown & { id: string }) | undefined;
    for (const [id, entry] of this.running) {
      const shown = entry.device === device && entry.way !== 'here' && !entry.handed ? shownOf(entry) : undefined;
      if (shown) last = { id, ...shown };
    }
    return last;
  }

  /** Puts it at the end of the map, whose order is the order they were asked for. */
  private last(id: string, entry: Running): void {
    this.running.delete(id);
    this.running.set(id, entry);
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
    if (entry?.printed && !complete(entry) && wait > 0) await atMost(entry.printed, wait);
    const shown = entry && this.running.get(id) === entry ? shownOf(entry) : undefined;
    if (shown || !far || !last || wait <= 0) return { started: true, ...shown };
    if (entry.stopped) throw new WorkforceError('not_found', ENDED); // replaced or removed meanwhile
    entry.stopped = NO_PAGE;
    await entry.lease.release();
    throw new WorkforceError('unavailable', `${this.deps.label(provider)} did not open its sign-in page. Try again.`);
  }

  /** 'window': a sign-out that continues in a terminal (checked like a sign-in); 'done': signed out – without its CLI on this device by removing the login itself – or a plan with no sign-out. */
  async logout(account: Account): Promise<'window' | 'done'> {
    const flow = FLOWS[account.provider];
    if (!flow?.logout) return 'done';
    const exe = await this.deps.finder.find(cliOf(account.provider));
    if (!exe) {
      if (await endLogin(account)) return 'done';
      throw new WorkforceError('unavailable', `${this.deps.label(account.provider)} could not be signed out: its login file on this device cannot be deleted.`);
    }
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

  /** Whether a sign-in runs for it (its window or process). */
  busy(id: string): boolean { return this.running.get(id)?.action === 'login'; }

  /** The account is being removed, or signs in another way: closes its sign-in window or process. */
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
    const far = awayFlow(account.provider, way);
    const windowed = flow.terminal && !far;
    const { paste, open } = far ?? {};
    const base = this.deps.env ?? process.env;
    const env = childEnv(base, far ? awayEnv(account, far, base) : extra);
    const owner = `${action}:${account.id}`;
    const title = `${this.deps.label(account.provider)} ${action === 'login' ? 'sign-in' : 'sign-out'}`;
    const cwd = flow.agent ? await this.agentFolder() : this.deps.cwd ?? os.tmpdir();
    const args = far?.args ?? flow[action] ?? [];
    const turn = (this.turns.get(account.id) ?? 0) + (action === 'login' ? 1 : 0);
    this.turns.set(account.id, turn);
    if (action === 'login') this.deps.signing?.(account); // before the CLI can write its login
    const page = action === 'login' && !windowed; // B-051 L4: a headless sign-in prints its page
    const lease = windowed
      ? await openTerminal({ supervisor: this.deps.supervisor, ...this.deps.terminal }, { exe, args, env, extra, title, cwd }, owner)
      : this.deps.supervisor.spawn({ command: exe.command, args: [...exe.prefixArgs, ...args], owner, kind: 'light', cwd, env, stdio: page ? [paste || open ? 'pipe' : 'ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'ignore'] });
    lease.mayOpenBrowser(); // cancel, timeout and quit end the CLI and its window, never a browser it started
    if (paste || open) lease.child.stdin?.on('error', () => undefined); // a code written after the CLI closed its stdin (EPIPE)
    const entry: Running = { lease, action, way, devices: new Set(), ...(paste ? { paste } : {}) };
    if (page) {
      let printed: () => void = () => {};
      entry.printed = new Promise<void>((resolve) => { printed = resolve; });
      const wantCode = way === 'code' && !paste; // a device sign-in: the page and its one-time code
      const shown = () => { if (complete(entry)) printed(); };
      if (open) this.ask(entry, open, printed);
      else watchSignInUrl([lease.child.stdout, lease.child.stderr], (url) => { entry.url = url; shown(); }, wantCode ? (code) => { entry.code = code; shown(); } : undefined);
      void lease.exited.then(() => { entry.url = undefined; entry.code = undefined; printed(); }); // gone with the process
    }
    this.last(account.id, entry);
    if (action === 'login') this.deps.log?.info('sign-in started', { account: account.id, provider: account.provider, ...(way === 'here' ? {} : { away: way }) });
    if (windowed) this.open.set(account.id, { since: this.deps.now(), action });
    entry.ended = lease.exited.then(async (exit) => {
      if (this.running.get(account.id)?.lease === lease) {
        this.running.delete(account.id);
        if (action === 'login') this.deps.exited?.(account); // before anything else can write that file
        if (entry.handed) this.answered.set(account.id, entry);
      }
      const state = !this.disposed && (action === 'login' || windowed) ? await this.settle(account.id) : undefined;
      if (action === 'login' && this.turns.get(account.id) === turn) this.deps.signed?.(account, (exit === 0 || entry.taken === true) && !entry.stopped && (state === 'ok' || state === 'cooling'), [...entry.devices], !windowed);
      if (action === 'login' && !this.disposed) {
        if (state === 'ok' || state === 'cooling') this.note(account, 'ok');
        else if (entry.stopped === 'cancelled') this.note(account, 'cancelled');
        // a terminal sign-in's process is the window's launcher; on macOS it ends while the window is still open
        else this.note(account, 'failed', entry.stopped ?? `${windowed ? 'terminal launcher' : 'program'} ended (exit ${exit}), account ${state ?? 'gone'}`);
      }
      return state;
    });
    return lease;
  }

  /** 2.1.110: asks the started CLI for its page – one that returns to it, or with `paste` one that shows a code – and ends it once it says how the sign-in went. */
  private ask(entry: Running, open: ReturnFlow['open'], printed: () => void): void {
    const { lease } = entry;
    lease.child.stderr?.resume(); // drained, never read by this app unless `open` looks for the page there
    void open(lease.child, this.deps.version ?? '0').then(({ url, done, refusal }) => {
      if (!entry.paste) entry.point = returnPoint(url);
      if (entry.point || entry.paste) entry.url = url; // a page that returns nowhere here is none: the way with a code follows
      entry.refusal = refusal;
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
