// Owns: the desktop broker's setup on Windows in the installed app – the read-only `install.ps1 -Check`, the person's
// consent in Autark's own dialog, the one run of install.ps1 that has Windows ask, how it ended (logged, reported to the
// runtime as 'broker.setup', shown in Settings) and the answer kept per broker build.
// Nothing starts before the first company of this PC is set up (heard).
// A start with a window only checks; with the broker missing or outdated Autark explains it and asks first, hands the
// script the window the person just clicked (-OwnerWindow) and Autark.exe as the program to elevate (-PromptApp), so
// the Windows prompt names Autark. After Later, a No, a timeout or a failure no start asks again for that broker build;
// Settings › General offers it. A prompt still unanswered after PROMPT_LIMIT_MS ends with the script ('unanswered').
// PowerShell 5.1 started without a console (DETACHED_PROCESS) exits 0 without running the script, so the script starts
// hidden but attached (windowsHide), and an exit 0 only counts once a read-only `install.ps1 -Check` confirms the
// broker. PowerShell 5.1 gets no inherited PSModulePath (a PowerShell 7 one can hide its Get-FileHash).
// One setup at a time for all companies of this PC (the lock, taken before the dialog: never two dialogs or prompts).
// A background start asks nothing: the first start with a window, or Settings, offers it.
// `install.ps1 -Check` exit 3: an older broker is installed and running – Settings says "Broker update available".
// Never: has Windows ask without "Set up now", leaves its script waiting at an unanswered prompt, asks again by itself
// after an answer, treats key existence or an unconfirmed exit 0 as proof of installation, changes the service itself,
// starts PowerShell detached, or asks in background/test mode.

import { spawn, type SpawnOptions } from '../host/child-process.ts';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrokerStatus } from '../shared/api/desktop.ts';
import type { EventMap } from '../shared/api/events.ts';
import { securityOf, type Settings } from '../shared/model/system.ts';
import { LOCK_STALE_MS, takeInstallLock } from './updates/install-helper.ts';

export type BrokerSetup = EventMap['broker.setup'];

/** install.ps1's exit code when the Windows prompt got no Yes: No, closed or timed out (ERROR_CANCELLED). */
export const DECLINED_EXIT = 1223;
/** `install.ps1 -Check`'s exit code for a missing or outdated broker (0: current and running). */
const CHECK_MISSING_EXIT = 2;
/** `install.ps1 -Check`'s exit code for an older broker that is installed and running (it serves until the update). */
export const CHECK_OLDER_EXIT = 3;
/** install.ps1's exit code when the running broker would not stop, also after its own process was ended (D3CB074E). */
export const STOP_STUCK_EXIT = 4;
/** install.ps1's exit code (-Check and the app's setup) when the broker serves another Windows user of this PC. */
export const OTHER_USER_EXIT = 5;
/** install.ps1's exit codes for a refused protected path, a service that did not start, and a failed service configuration. */
export const ACL_DENIED_EXIT = 6;
export const SERVICE_START_EXIT = 7;
export const SERVICE_CONFIG_EXIT = 8;

/** 03.12.2026 (0.3.29): the one reason a failed setup leaves in the app log – a fixed word, never a path, SID, user name,
 *  command line or the script's own message (Mika: "Setup failed" said nothing, install.ps1's line reached no one). */
export type BrokerFailure = 'acl_denied' | 'service_start_failed' | 'service_config_failed' | 'service_stop_stuck'
  | 'not_confirmed' | 'script_failed' | 'script_ended' | 'powershell_not_started' | 'internal_error';

/** The reason for a run that did not install: from its exit code, or that PowerShell did not start (`error`). */
export function failureReason(code: number | null, error?: string): BrokerFailure {
  if (error !== undefined) return 'powershell_not_started';
  if (code === null) return 'script_ended';
  return ({ [STOP_STUCK_EXIT]: 'service_stop_stuck', [ACL_DENIED_EXIT]: 'acl_denied', [SERVICE_START_EXIT]: 'service_start_failed', [SERVICE_CONFIG_EXIT]: 'service_config_failed' } as Record<number, BrokerFailure>)[code] ?? 'script_failed';
}
/** One broker setup at a time for all companies of this PC: a folder in the temp folder, taken over after 10 minutes. */
export const SETUP_LOCK = 'autark-broker-setup.lock';
/** How long Windows' prompt may stay unanswered before the script that asked is ended. */
export const PROMPT_LIMIT_MS = 3 * 60_000;
/** install.ps1's output line once the prompt got its Yes: from there on no limit (the elevated setup has its own). */
export const ELEVATED_LINE = 'AUTARK-ELEVATED';

/** The started script, as far as its output and end are concerned (a ChildProcess). */
export interface BrokerChild {
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  stdout?: { on(event: 'data', listener: (chunk: unknown) => void): unknown } | null;
  kill?(): unknown;
}

/** The person's answer in Autark's dialog; `owner`: the native handle of the window it stood on, in front at the click.
 *  `unanswered`: the dialog went away with its window – nothing is kept. */
export interface BrokerConsent { setUp: boolean; owner?: string; unanswered?: boolean }

/** What this Windows user was last asked about one broker build ('asked': Set up now, no end read yet). */
export interface BrokerAnswer { build: string; answer: 'later' | 'asked' | 'declined' | 'unanswered' | 'failed' }
export interface BrokerMemory {
  read(): BrokerAnswer | undefined;
  write(answer: BrokerAnswer): void;
}

/** How the setup ended, from the script's exit code (null: it ended without one, e.g. killed). */
export function setupResult(code: number | null, script: string): BrokerSetup {
  if (code === 0) return { state: 'installed', script };
  if (code === DECLINED_EXIT) return { state: 'declined', script };
  if (code === OTHER_USER_EXIT) return { state: 'other-user', script };
  return { state: 'failed', ...(code !== null ? { code } : {}), script };
}

const SETUP_LOG: Record<BrokerSetup['state'], string> = {
  installed: 'desktop broker setup: installed and running',
  later: 'desktop broker setup: not set up, the person chose Later – Settings › General offers it; Windows is not asked',
  declined: 'desktop broker setup: the Windows prompt got no Yes – Settings › General offers it; Windows is not asked again by itself',
  unanswered: 'desktop broker setup: the Windows prompt got no answer in time, the request was ended – Settings › General offers it; Windows is not asked again by itself',
  failed: 'desktop broker setup failed',
  'other-user': 'desktop broker: set up by another Windows user of this PC and serves only that user – nothing to set up here; Windows is not asked',
};
/** 03.12.2026 (0.3.29): with an older broker still running it is an update, not a missing broker (Mika: after Later the
 *  log said "not set up" while Settings rightly said "Broker update available"). */
const UPDATE_LOG: Partial<Record<BrokerSetup['state'], string>> = {
  later: 'desktop broker update available: the older broker keeps running, the person chose Later – Settings › General offers the update; Windows is not asked',
  declined: 'desktop broker update available: the older broker keeps running, the Windows prompt got no Yes – Settings › General offers the update; Windows is not asked again by itself',
  unanswered: 'desktop broker update available: the older broker keeps running, the Windows prompt got no answer in time – Settings › General offers the update; Windows is not asked again by itself',
  failed: 'desktop broker update failed',
};
/** 05.12.2026 (0.3.31): a check that ended with neither 0, 2, 3 nor 5 (hosted run 4: exit 1 on a Windows user whose token could
 *  not read the service) does not know that nothing is set up – after Later the log must not say so. */
const UNREADABLE_LOG: Partial<Record<BrokerSetup['state'], string>> = {
  later: 'desktop broker setup: the check could not read the broker\'s state, the person chose Later – Settings › General offers it; Windows is not asked',
};

/** The version folders under <Program Files>\AutarkDesktopBroker (read-only; names only, upper case). */
export function storedBrokerVersions(env: NodeJS.ProcessEnv): string[] {
  const store = path.win32.join(env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files', 'AutarkDesktopBroker');
  try { return readdirSync(store).filter((entry) => /^[0-9a-f]{64}$/i.test(entry)).map((entry) => entry.toUpperCase()); } catch { return []; }
}

export interface BrokerSetupDeps {
  platform: string;
  packaged: boolean;
  testMode: boolean;
  background: boolean;
  /** The app root (…\resources\app.asar when packaged); the script lives unpacked beside it. */
  root: string;
  /** Autark.exe: the program Windows asks about, and its firewall rule. */
  exe: string;
  /** Autark's own dialog: what the broker is, "Set up now" or "Later" (`older`: an older broker runs – "Update now"). */
  consent(older: boolean): Promise<BrokerConsent>;
  memory: BrokerMemory;
  /** One setup at a time on this PC: take() false while another company's dialog or prompt is open. Default: SETUP_LOCK. */
  lock?: { take(): boolean; release(): void };
  env?: NodeJS.ProcessEnv;
  exists?(file: string): boolean;
  /** The bundled broker's build (default: the SHA-256 of the broker beside the script). */
  build?(script: string): string;
  /** Starts the script hidden; the child it returns tells what it says and how it ended. */
  start?(command: string, args: string[], env: NodeJS.ProcessEnv): BrokerChild | undefined;
  /** Default PROMPT_LIMIT_MS. */
  promptLimitMs?: number;
  /** The version folders in the broker's store (storedBrokerVersions); read after a confirmed setup, which leaves only
   *  the current one. Unset: not read. */
  versions?(): string[];
  log?(line: string): void;
  /** How the setup ended (main forwards it to the runtime as 'broker.setup'). */
  report?(setup: BrokerSetup): void;
  /** What Settings shows changed. */
  changed?(status: BrokerStatus): void;
}

/** The shipped install.ps1: unpacked beside app.asar. */
export function brokerScript(root: string): string {
  return path.win32.join(root, 'resources', 'broker', 'install.ps1').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

export function powershellPath(env: NodeJS.ProcessEnv): string {
  return path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** The arguments every hidden run of the script starts with. */
export function scriptArgs(script: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script];
}

/** The environment Windows PowerShell 5.1 gets: the app's own, without PSModulePath in any spelling (5.1 then takes its default). */
export function powershellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() !== 'psmodulepath') out[key] = value;
  return out;
}

/** How the script is spawned: hidden and never detached (5.1 without a console runs nothing and exits 0). */
export function spawnOptions(env: NodeJS.ProcessEnv): SpawnOptions {
  return { stdio: 'ignore', windowsHide: true, env };
}

function brokerBuild(script: string): string {
  try { return createHash('sha256').update(readFileSync(path.join(path.dirname(script), 'AutarkDesktopBroker.exe'))).digest('hex'); } catch { return 'unreadable'; }
}

/** `expired`: ended here because the prompt stayed unanswered. */
interface ScriptEnd { code: number | null; error?: string; expired?: boolean }

export class BrokerSetupControl {
  private readonly deps: BrokerSetupDeps;
  private readonly script: string;
  private readonly supported: boolean;
  private current: BrokerStatus;
  private running: Promise<void> | undefined;
  private atStart = false;
  private started = false;
  private secure = false;
  /** "Set up" in Settings: ask, whatever was answered before. */
  private wanted = false;
  /** The last check found an older broker installed and running (CHECK_OLDER_EXIT). */
  private older = false;
  /** The last check ended with a code that says neither "missing" nor "older" nor "current" (UNREADABLE_LOG). */
  private unreadable = false;
  private defaultLock: { take(): boolean; release(): void } | undefined;

  constructor(deps: BrokerSetupDeps) {
    this.deps = deps;
    this.script = brokerScript(deps.root);
    this.supported = deps.platform === 'win32' && deps.packaged && !deps.testMode && (deps.exists ?? existsSync)(this.script);
    this.current = { state: this.supported ? 'checking' : 'unavailable' };
  }

  /** The settings as they come in: with the first that say the first run is done (terms accepted, a company here) the start
   *  goes on – before, its dialog lay over the terms of use, with words nobody could know yet. */
  heard(settings: Pick<Settings, 'onboarding' | 'security'>): void {
    if (this.started || settings.onboarding.step !== 'done') return;
    this.started = true;
    void this.start(securityOf(settings).mode === 'secure');
  }

  /** Once a company is here. A start with a window checks and, with this broker build still unanswered, asks. `secure`: only
   *  about an update, as Secure mode has no use for a first broker (Settings › General sets one up). */
  start(secure = false): Promise<void> {
    if (!this.supported || this.deps.background) return Promise.resolve();
    this.atStart = true;
    this.secure = secure;
    this.deps.log?.('desktop broker check started; Autark asks the person before Windows asks for administrator rights');
    return this.flow();
  }

  /** What Settings shows. A read while nothing is known or the broker is missing checks again (read-only, never asks). */
  status(): BrokerStatus {
    const shown = this.current;
    if (shown.state === 'checking' || shown.state === 'missing') void this.flow();
    return shown;
  }

  /** Settings' "Set up": Autark's dialog, then Windows' prompt. Nothing new while either is open. */
  setUp(): BrokerStatus {
    if (!this.supported || this.current.state === 'installed' || this.current.state === 'waiting' || this.current.state === 'other-user') return this.current;
    this.wanted = true;
    if (this.current.state === 'missing') this.show(this.state('asking')); // the button rests at once
    void this.flow();
    return this.current;
  }

  /** One check-and-maybe-ask at a time; a call while it runs joins it. */
  private flow(): Promise<void> {
    this.running ??= this.steps()
      .catch(() => { // its message may carry a path: the log gets the fixed reason
        this.show(this.state('missing', 'failed'));
        this.deps.log?.(`${SETUP_LOG.failed} (reason: internal_error)`);
      })
      .finally(() => { this.running = undefined; this.atStart = false; this.wanted = false; });
    return this.running;
  }

  private async steps(): Promise<void> {
    const script = this.script;
    // "Set up" on a broker already found missing goes straight to the dialog; the run below checks again by itself.
    if (!(this.wanted && this.current.state === 'asking')) {
      const check = await this.run(['-Check']);
      this.older = check.code === CHECK_OLDER_EXIT;
      this.unreadable = check.error === undefined && ![0, CHECK_MISSING_EXIT, CHECK_OLDER_EXIT, OTHER_USER_EXIT].includes(check.code as number);
      if (check.code === 0 || check.code === OTHER_USER_EXIT) {
        const state = check.code === 0 ? 'installed' : 'other-user';
        if (this.current.state !== state) this.end({ state, script });
        return;
      }
      if (check.error !== undefined) { this.end({ state: 'failed', script }, undefined, failureReason(null, check.error)); return; }
      if (check.code !== CHECK_MISSING_EXIT && !this.older) this.deps.log?.(`desktop broker check ended with exit ${check.code}; a new setup may repair it`);
    }
    // Taken before the answer is read: another company of this PC that is asking now answers for this one too.
    const lock = this.deps.lock ?? (this.defaultLock ??= folderLock(path.join(os.tmpdir(), SETUP_LOCK)));
    if (!lock.take()) {
      this.show(this.state('missing', this.why()));
      this.deps.log?.('desktop broker setup left to another company of this PC, which asks the person now');
      return;
    }
    try { await this.ask(); } finally { lock.release(); }
  }

  /** The answer kept for the bundled broker build (an app that ended while Windows was asking: declined). */
  private why(): BrokerStatus['why'] {
    const before = this.deps.memory.read();
    const answered = before?.build === (this.deps.build ?? brokerBuild)(this.script) ? before.answer : undefined;
    return answered === 'asked' ? 'declined' : answered;
  }

  private state(state: BrokerStatus['state'], why?: BrokerStatus['why']): BrokerStatus {
    return { state, ...(why ? { why } : {}), ...(this.older ? { older: true } : {}) };
  }

  private async ask(): Promise<void> {
    const script = this.script;
    const build = (this.deps.build ?? brokerBuild)(script);
    const answered = this.why();
    if (!this.wanted && !(this.atStart && !answered && (this.older || !this.secure))) {
      const news = this.current.state === 'checking';
      this.show(this.state('missing', answered));
      if (answered && news) this.tell({ state: answered, script }); // said once, so the computer tools know why
      return;
    }
    this.show(this.state('asking'));
    const consent = await this.deps.consent(this.older);
    if (consent.unanswered) { this.show(this.state('missing')); return; }
    if (!consent.setUp) {
      this.deps.memory.write({ build, answer: 'later' });
      this.end({ state: 'later', script });
      return;
    }
    this.deps.memory.write({ build, answer: 'asked' }); // from here on no start asks again by itself, however this ends
    this.show(this.state('waiting'));
    const limit = this.deps.promptLimitMs ?? PROMPT_LIMIT_MS;
    const run = await this.run(['-AppExe', this.deps.exe, '-PromptApp', this.deps.exe, ...(consent.owner ? ['-OwnerWindow', consent.owner] : [])], limit);
    let result: BrokerSetup = run.expired ? { state: 'unanswered', script } : run.error !== undefined ? { state: 'failed', script } : setupResult(run.code, script);
    let detail = run.expired ? `not answered within ${limit / 1000} s, the request was ended`
      : run.code === STOP_STUCK_EXIT ? 'the running broker did not stop (its service, or a process it started); a restart of Windows ends it, then Settings › General sets it up' : undefined;
    let reason = result.state === 'failed' ? failureReason(run.code, run.error) : undefined;
    // An exit 0 is only believed once the read-only check finds the broker current and running.
    if (result.state === 'installed') {
      const confirm = await this.run(['-Check']);
      if (confirm.code !== 0) {
        result = { state: 'failed', ...(confirm.code !== null ? { code: confirm.code } : {}), script };
        detail = 'install.ps1 ended with 0, but its -Check does not find the current broker running';
        reason = 'not_confirmed';
      }
    }
    if (result.state !== 'installed' && result.state !== 'other-user') this.deps.memory.write({ build, answer: result.state });
    this.end(result, detail, reason);
    if (result.state === 'installed') this.oldVersions(build);
  }

  /** After a confirmed setup only the current version stays in the store; one left beside it is logged (install.ps1
   *  removes the previous one only when it is sure: Remove-OldVersion). */
  private oldVersions(build: string): void {
    const left = (this.deps.versions?.() ?? []).filter((version) => version !== build.toUpperCase());
    if (left.length) this.deps.log?.(`desktop broker: ${left.length} previous version folder(s) left in the broker's store (old_version_kept)`);
  }

  /** One run of the script; with `promptLimit` it is ended unless it says ELEVATED_LINE or ends within that time. */
  private run(extra: string[], promptLimit?: number): Promise<ScriptEnd> {
    const env = this.deps.env ?? process.env;
    return new Promise((resolve) => {
      let limit: ReturnType<typeof setTimeout> | undefined;
      const end = (result: ScriptEnd) => { clearTimeout(limit); resolve(result); };
      try {
        const child = (this.deps.start ?? startHidden)(powershellPath(env), [...scriptArgs(this.script), ...extra], powershellEnv(env));
        if (!child) { end({ code: null, error: 'PowerShell did not start' }); return; }
        let said = '';
        child.on('exit', (code) => end({ code }));
        child.on('error', (error) => end({ code: null, error: error.message })); // also keeps a spawn error from throwing
        if (promptLimit !== undefined) limit = setTimeout(() => { end({ code: null, expired: true }); child.kill?.(); }, promptLimit);
        child.stdout?.on('data', (chunk) => { // read for every run, so the script never blocks on its output
          said = (said + String(chunk)).slice(-4096);
          if (said.includes(ELEVATED_LINE)) clearTimeout(limit);
        });
      } catch (error) { end({ code: null, error: (error as Error).message }); }
    });
  }

  private show(status: BrokerStatus): void {
    if (status.state === this.current.state && status.why === this.current.why && status.older === this.current.older) return;
    this.current = status;
    this.deps.changed?.(status);
  }

  /** One log line: what happened, the exit code and fixed reason, and a fixed detail – never a path or the script's words. */
  private tell(setup: BrokerSetup, detail?: string, reason?: BrokerFailure): void {
    const said = (this.older ? UPDATE_LOG[setup.state] : this.unreadable ? UNREADABLE_LOG[setup.state] : undefined) ?? SETUP_LOG[setup.state];
    const why = [setup.code !== undefined ? `exit ${setup.code}` : '', reason ? `reason: ${reason}` : ''].filter(Boolean).join(', ');
    this.deps.log?.(`${said}${why ? ` (${why})` : ''}${detail ? `: ${detail}` : ''}`);
    this.deps.report?.(setup);
  }

  private end(setup: BrokerSetup, detail?: string, reason?: BrokerFailure): void {
    if (setup.state === 'installed' || setup.state === 'other-user') this.older = this.unreadable = false;
    this.show(setup.state === 'installed' || setup.state === 'other-user' ? { state: setup.state } : this.state('missing', setup.state));
    this.tell(setup, detail, reason);
  }
}

/** The default one-at-a-time lock: a folder (mkdir is atomic), taken over once older than 10 minutes. */
function folderLock(folder: string): { take(): boolean; release(): void } {
  let held = false;
  return {
    take: () => (held = takeInstallLock(folder, Date.now(), LOCK_STALE_MS)),
    release: () => { if (!held) return; held = false; try { rmSync(folder, { recursive: true, force: true }); } catch { /* stale after 10 minutes */ } },
  };
}

/** Hidden and attached to a console of its own without a window; the app never blocks on it, but hears its output and
 *  exit while it runs. */
function startHidden(command: string, args: string[], env: NodeJS.ProcessEnv): BrokerChild {
  const child = spawn(command, args, { ...spawnOptions(env), stdio: ['ignore', 'pipe', 'ignore'] });
  child.unref();
  return child;
}
