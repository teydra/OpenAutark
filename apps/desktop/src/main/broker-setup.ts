// Owns: the desktop broker's setup on Windows in the installed app – the read-only `install.ps1 -Check`, the person's
// consent in Autark's own dialog, the one run of install.ps1 that has Windows ask, how it ended (logged, reported to the
// runtime as 'broker.setup', shown in Settings) and the answer kept per broker build.
// 01.12.2026: a start used to run install.ps1 hidden, which asked Windows at once from a process without a window: the
// prompt named Windows PowerShell, nothing said what it was for, and it waited minimized in the taskbar. Now a start
// with a window only checks; with the broker missing or outdated Autark explains it and asks first, hands the script the
// window the person just clicked (-OwnerWindow) and Autark.exe as the program to elevate (-PromptApp). After Later, a
// No, a timeout or a failure no start asks again for that broker build; Settings › General offers it. A prompt still
// unanswered after PROMPT_LIMIT_MS ends with the script: one left in the taskbar waited 03:22–07:59 on teydra-server.
// 0.3.19 (23.11.2026): Windows PowerShell 5.1 started without a console (spawn's detached: true, DETACHED_PROCESS) exits 0
// at once without running the script, so 0.3.9–0.3.18 reported "installed" while the old broker kept running. The script
// starts hidden but attached (windowsHide alone gives it a console without a window), and an exit 0 only counts once a
// read-only `install.ps1 -Check` confirms the broker afterwards. PowerShell 5.1 gets no inherited PSModulePath: one from a
// PowerShell 7 parent can hide its own Microsoft.PowerShell.Utility (Get-FileHash), and without it 5.1 takes its default.
// 02.12.2026 (0.3.28, task_ny1zxv2y): merged with task_gvdwtm49 (#99), which had every start – also --background – run the
// setup and so ask Windows without Autark's dialog. Kept from it: one setup at a time for all companies of this PC (the
// lock, taken before the dialog, so two companies never show two dialogs or two prompts) and 'unanswered' for a prompt
// nobody answered. A background start still asks nothing: the first start with a window, or Settings, offers it.
// `install.ps1 -Check` exit 3: an older broker is installed and running – Settings says "Broker update available".
// Never: has Windows ask without "Set up now", leaves its script waiting at an unanswered prompt, asks again by itself
// after an answer, treats key existence or an unconfirmed exit 0 as proof of installation, changes the service itself,
// starts PowerShell detached, or asks in background/test mode.

import { spawn, type SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrokerStatus } from '../shared/api/desktop.ts';
import type { EventMap } from '../shared/api/events.ts';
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
  return { state: 'failed', ...(code !== null ? { code } : {}), script };
}

const SETUP_LOG: Record<BrokerSetup['state'], string> = {
  installed: 'desktop broker setup: installed and running',
  later: 'desktop broker setup: not set up, the person chose Later – Settings › General offers it; Windows is not asked',
  declined: 'desktop broker setup: the Windows prompt got no Yes – Settings › General offers it; Windows is not asked again by itself',
  unanswered: 'desktop broker setup: the Windows prompt got no answer in time, the request was ended – Settings › General offers it; Windows is not asked again by itself',
  failed: 'desktop broker setup failed',
};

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
  /** "Set up" in Settings: ask, whatever was answered before. */
  private wanted = false;
  /** The last check found an older broker installed and running (CHECK_OLDER_EXIT). */
  private older = false;
  private defaultLock: { take(): boolean; release(): void } | undefined;

  constructor(deps: BrokerSetupDeps) {
    this.deps = deps;
    this.script = brokerScript(deps.root);
    this.supported = deps.platform === 'win32' && deps.packaged && !deps.testMode && (deps.exists ?? existsSync)(this.script);
    this.current = { state: this.supported ? 'checking' : 'unavailable' };
  }

  /** At the app's start. A start with a window checks and, with this broker build still unanswered, asks. */
  start(): Promise<void> {
    if (!this.supported || this.deps.background) return Promise.resolve();
    this.atStart = true;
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
    if (!this.supported || this.current.state === 'installed' || this.current.state === 'waiting') return this.current;
    this.wanted = true;
    if (this.current.state === 'missing') this.show(this.state('asking')); // the button rests at once
    void this.flow();
    return this.current;
  }

  /** One check-and-maybe-ask at a time; a call while it runs joins it. */
  private flow(): Promise<void> {
    this.running ??= this.steps()
      .catch((error: unknown) => {
        this.show(this.state('missing', 'failed'));
        this.deps.log?.(`desktop broker setup failed: ${error instanceof Error ? error.message : 'error'}`);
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
      if (check.code === 0) {
        if (this.current.state !== 'installed') this.end({ state: 'installed', script });
        return;
      }
      if (check.error !== undefined) { this.end({ state: 'failed', script }, `install.ps1 -Check did not run: ${check.error}`); return; }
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
    if (!this.wanted && !(this.atStart && !answered)) {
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
      : run.code === STOP_STUCK_EXIT ? 'the running broker service did not stop; a restart of Windows ends it, then Settings › General sets it up' : run.error;
    // An exit 0 is only believed once the read-only check finds the broker current and running.
    if (result.state === 'installed') {
      const confirm = await this.run(['-Check']);
      if (confirm.code !== 0) {
        result = { state: 'failed', ...(confirm.code !== null ? { code: confirm.code } : {}), script };
        detail = `install.ps1 ended with 0, but its -Check does not find the current broker running${confirm.error ? `: ${confirm.error}` : ''}`;
      }
    }
    if (result.state !== 'installed') this.deps.memory.write({ build, answer: result.state });
    this.end(result, detail);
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

  private tell(setup: BrokerSetup, detail?: string): void {
    this.deps.log?.(`${SETUP_LOG[setup.state]}${setup.code !== undefined ? ` (exit ${setup.code})` : ''}${detail ? `: ${detail}` : ''}`);
    this.deps.report?.(setup);
  }

  private end(setup: BrokerSetup, detail?: string): void {
    if (setup.state === 'installed') this.older = false;
    this.show(setup.state === 'installed' ? { state: 'installed' } : this.state('missing', setup.state));
    this.tell(setup, detail);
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
