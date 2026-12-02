// Owns: start nonblocking broker reconciliation at each packaged Windows launch, how it ended, and the message with
// Try again when it did not install
// (F03, 16.11.2026: its exit code – 0 installed, 1223 the Windows prompt got no Yes, anything else failed – is logged and
// reported, so main hands it to the runtime as 'broker.setup' and the computer tools can say why the secure desktop is out of reach).
// The script verifies protected image/hash, key ACL and service state; only a mismatch requests UAC.
// 0.3.19 (23.11.2026): Windows PowerShell 5.1 started without a console (spawn's detached: true, DETACHED_PROCESS) exits 0
// at once without running the script, so 0.3.9–0.3.18 reported "installed" while the old broker kept running. The script
// now starts hidden but attached (windowsHide alone gives it a console without a window), and an exit 0 only counts once a
// read-only `install.ps1 -Check` confirms the broker afterwards. PowerShell 5.1 gets no inherited PSModulePath: one from a
// PowerShell 7 parent can hide its own Microsoft.PowerShell.Utility (Get-FileHash), and without it 5.1 takes its default.
// 02.12.2026 (task_gvdwtm49): after the 0.3.26 and 0.3.27 updates the service kept the old broker image – a start with
// --background (the launcher task, the companies an update woke) skipped the reconciliation, and at 04:30 the Windows prompt
// of the start after the update waited minimised in the taskbar of a locked PC. Now: every start reconciles, also
// --background, one company of this PC at a time (SETUP_LOCK); a start with a window passes its handle (-OwnerWindow), so
// Windows brings its prompt to the front of that window; a prompt without an answer after PROMPT_WAIT_MS ends as 'unanswered'.
// Declined, unanswered or failed: superviseBroker shows a message with Try again, which asks again from the shown window.
// Never: treats key existence or an unconfirmed exit 0 as proof of installation, changes the service itself, blocks on the
// script, starts PowerShell detached, imports electron (desktop.ts passes the dialog and the window) or asks in test mode.

import { spawn, type SpawnOptions } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EventMap } from '../shared/api/events.ts';
import { LOCK_STALE_MS, takeInstallLock } from './updates/install-helper.ts';

export type BrokerSetup = EventMap['broker.setup'];

/** install.ps1's exit code when the person answered the Windows prompt with No (ERROR_CANCELLED). */
export const DECLINED_EXIT = 1223;
/** 02.12.2026: how long the app waits for the Windows prompt's answer (a Yes and the install after it take well under a minute). */
export const PROMPT_WAIT_MS = 5 * 60_000;
/** 02.12.2026: one broker setup at a time for all companies of this PC (a folder in the temp folder, taken over after 10 minutes). */
export const SETUP_LOCK = 'autark-broker-setup.lock';

/** The started script, as far as its end is concerned (a ChildProcess). */
export interface BrokerChild {
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill?(): unknown;
}

/** How the setup ended, from the script's exit code (null: it ended without one, e.g. killed). */
export function setupResult(code: number | null, script: string): BrokerSetup {
  if (code === 0) return { state: 'installed', script };
  if (code === DECLINED_EXIT) return { state: 'declined', script };
  return { state: 'failed', ...(code !== null ? { code } : {}), script };
}

const SETUP_LOG: Record<BrokerSetup['state'], string> = {
  installed: 'desktop broker setup: installed and running',
  declined: 'desktop broker setup: the Windows prompt got no Yes – the secure desktop stays out of reach until the next start or a new run of install.ps1',
  unanswered: 'desktop broker setup: the Windows prompt got no answer in time – the secure desktop stays out of reach until Try again or the next start',
  failed: 'desktop broker setup failed',
};

export interface BrokerSetupDeps {
  platform: string;
  packaged: boolean;
  testMode: boolean;
  /** The app root (…\resources\app.asar when packaged); the script lives unpacked beside it. */
  root: string;
  /** Autark.exe (its firewall rule). */
  exe: string;
  /** 02.12.2026: the shown window's handle (decimal HWND): Windows puts its prompt in front of it. None: a start without a window. */
  ownerWindow?: string;
  env?: NodeJS.ProcessEnv;
  exists?(file: string): boolean;
  /** Starts the script hidden and unwaited; the child it returns tells how it ended. */
  start?(command: string, args: string[], env: NodeJS.ProcessEnv): BrokerChild | undefined;
  /** One setup at a time on this PC: take() false while another company's runs. Default: SETUP_LOCK in the temp folder. */
  lock?: { take(): boolean; release(): void };
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  log?(line: string): void;
  /** How the setup ended (main forwards it to the runtime as 'broker.setup'). */
  report?(setup: BrokerSetup): void;
}

/** The environment Windows PowerShell 5.1 gets: the app's own, without PSModulePath in any spelling (5.1 then takes its default). */
export function powershellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() !== 'psmodulepath') out[key] = value;
  return out;
}

/** How the script is spawned: hidden, never waited for, and never detached (5.1 without a console runs nothing and exits 0). */
export function spawnOptions(env: NodeJS.ProcessEnv): SpawnOptions {
  return { stdio: 'ignore', windowsHide: true, env };
}

/** 02.12.2026: a native window handle (electron's getNativeWindowHandle) as the decimal number install.ps1 takes; undefined without one. */
export function windowHandle(handle: Uint8Array | null | undefined): string | undefined {
  if (!handle) return undefined;
  const view = new DataView(handle.buffer, handle.byteOffset, handle.byteLength);
  const value = handle.byteLength >= 8 ? view.getBigUint64(0, true) : handle.byteLength >= 4 ? BigInt(view.getUint32(0, true)) : 0n;
  return value > 0n ? value.toString() : undefined;
}

/** The arguments that hand install.ps1 the asking window (only a plain positive number passes). */
export function ownerArgs(ownerWindow: string | undefined): string[] {
  return ownerWindow && /^[1-9][0-9]{0,19}$/.test(ownerWindow) ? ['-OwnerWindow', ownerWindow] : [];
}

/** True when the broker's setup was started now. */
export function setupBroker(deps: BrokerSetupDeps): boolean {
  if (deps.platform !== 'win32' || !deps.packaged || deps.testMode) return false;
  const exists = deps.exists ?? existsSync;
  const env = deps.env ?? process.env;
  // The script reconciles image hash, protected path and running service before deciding whether UAC is needed.
  // A key alone cannot prove migration or an executable update completed.
  const script = path.win32.join(deps.root, 'resources', 'broker', 'install.ps1').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  if (!exists(script)) return false;
  const lock = deps.lock ?? folderLock(path.join(os.tmpdir(), SETUP_LOCK));
  if (!lock.take()) { deps.log?.('desktop broker reconciliation left to another company of this PC, which runs it now'); return false; }
  const powershell = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const base = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script];
  const childEnv = powershellEnv(env);
  const start = deps.start ?? startHidden;
  let child: BrokerChild | undefined;
  try {
    child = start(powershell, [...base, '-AppExe', deps.exe, ...ownerArgs(deps.ownerWindow)], childEnv);
  } catch { lock.release(); return false; }
  deps.log?.('desktop broker reconciliation started; Windows elevation is requested if installation or repair is needed');
  if (!child) { lock.release(); return true; }
  let ended = false;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as NodeJS.Timeout));
  const end = (setup: BrokerSetup, detail?: string) => {
    if (ended) return;
    ended = true;
    clearTimer(timer);
    lock.release();
    deps.log?.(`${SETUP_LOG[setup.state]}${setup.code !== undefined ? ` (exit ${setup.code})` : ''}${detail ? `: ${detail}` : ''}`);
    deps.report?.(setup);
  };
  // 02.12.2026: a prompt nobody answers (a locked PC, a prompt in the taskbar) ends the wait; its PowerShell goes.
  const timer = setTimer(() => {
    if (ended) return;
    try { child?.kill?.(); } catch { /* already gone */ }
    end({ state: 'unanswered', script }, `no answer within ${PROMPT_WAIT_MS / 60_000} minutes`);
  }, PROMPT_WAIT_MS);
  // An exit 0 is only believed once the read-only check finds the broker current and running (exit 0); its exit 2 means
  // the reconciliation did not happen, whatever the first process said.
  const confirm = () => {
    let check: BrokerChild | undefined;
    const unconfirmed = 'install.ps1 ended with 0, but its -Check does not find the current broker running';
    try { check = start(powershell, [...base, '-Check'], childEnv); } catch (error) { end({ state: 'failed', script }, `${unconfirmed}: ${(error as Error).message}`); return; }
    if (!check) { end({ state: 'failed', script }, unconfirmed); return; }
    check.on('exit', (code) => end(code === 0 ? setupResult(0, script) : { state: 'failed', ...(code !== null ? { code } : {}), script }, code === 0 ? undefined : unconfirmed));
    check.on('error', (error) => end({ state: 'failed', script }, `${unconfirmed}: ${error.message}`));
  };
  let exited = false;
  child.on('exit', (code) => {
    if (ended || exited) return;
    exited = true;
    if (code === 0) confirm();
    else end(setupResult(code, script));
  });
  child.on('error', (error) => { if (!exited) end({ state: 'failed', script }, error.message); }); // also keeps a spawn error from throwing
  return true;
}

/** 02.12.2026: what the person reads when the setup did not install the broker; undefined when it did. */
export interface BrokerNotice { message: string; detail: string }

export function brokerNotice(setup: BrokerSetup): BrokerNotice | undefined {
  if (setup.state === 'installed') return undefined;
  const why = setup.state === 'unanswered'
    ? `Windows asked for permission to update it, and nobody answered within ${PROMPT_WAIT_MS / 60_000} minutes.`
    : setup.state === 'declined'
      ? 'Windows asked for permission to update it and got No.'
      : `Its setup failed${setup.code !== undefined ? ` (exit code ${setup.code})` : ''}.`;
  return {
    message: 'Autark\'s desktop helper is not up to date',
    detail: `${why} Until it is, agents cannot reach the lock screen or Windows prompts on this PC. Click Try again and answer Yes in the Windows prompt.`,
  };
}

/** How the message asks (desktop.ts: electron's dialog) and which window asks again (shown and focused, its handle). */
export interface BrokerPrompt {
  ask(notice: BrokerNotice): Promise<boolean>;
  owner(): string | undefined;
}

/** setupBroker, and when it did not install: the message; its Try again runs the setup again from the shown window. */
export function superviseBroker(deps: BrokerSetupDeps, prompt: BrokerPrompt): boolean {
  return setupBroker({
    ...deps,
    report: (setup) => {
      deps.report?.(setup);
      const notice = brokerNotice(setup);
      if (!notice) return;
      void prompt.ask(notice).then(
        (again) => { if (again) superviseBroker({ ...deps, ownerWindow: prompt.owner() }, prompt); },
        (error: unknown) => deps.log?.(`desktop broker message failed: ${(error as Error)?.message ?? 'error'}`),
      );
    },
  });
}

/** The default one-at-a-time lock: a folder (mkdir is atomic), taken over once older than 10 minutes. */
function folderLock(folder: string): { take(): boolean; release(): void } {
  let held = false;
  return {
    take: () => (held = takeInstallLock(folder, Date.now(), LOCK_STALE_MS)),
    release: () => { if (!held) return; held = false; try { rmSync(folder, { recursive: true, force: true }); } catch { /* stale after 10 minutes */ } },
  };
}

/** Hidden and attached to a console of its own without a window; the app never waits for it, but hears its exit while it runs. */
function startHidden(command: string, args: string[], env: NodeJS.ProcessEnv): BrokerChild {
  const child = spawn(command, args, spawnOptions(env));
  child.unref();
  return child;
}
