// Main's side of the wake helper (runtime/devices/sleeper.ts) – what waits at the meeting server while the app is closed, so
// my own PCs and phones can start it again. Two ways it starts:
// 1. Main starts it after the person's own quit when the runtime said a wake is possible (devices.bye answered
//    `sleeper: true`: <data>/wake.json written), after a company ended itself to rest (company-rest.ts), and at a launcher
//    start that does not start the app while that file is there (launcher-companies.ts does the same for the other companies
//    of this PC).
// 2. Windows: while "Wake while closed" (devices.wakeHelper, absent = on) is on, the installed app keeps a registration file at
//    <Local AppData>\AutarkDesktopBroker\wakers\<key>.json (shared/model/launch.ts WakerRegistration); the desktop broker
//    service (resources/broker/Waker.cs) reads it and starts the helper whenever neither the app nor a helper runs.
// The helper is this same Autark.exe as Node (ELECTRON_RUN_AS_NODE) with app/sleeper.mjs (unpacked) – Smart App Control blocks
// new unsigned executables. On Windows the slim native AutarkWakeHelper.exe (resources/broker/WakeHelper.cs) goes first when
// it is there; the Node helper is the fallback. Linux: an app that runs as a systemd service (our launcher unit, KDE's app
// services) takes every process of that service down as it ends, so the helper gets a service of its own there (systemd-run).
// Owns: those decisions, the spawn and the registration file. Never: imports electron, starts the helper while the app runs,
// reads the key file, or writes outside the wakers folder.

import { spawn as spawnChild, spawnSync } from '../host/child-process.ts';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WAKER_DIR, type QuitBy, type WakerRegistration } from '../shared/model/launch.ts';
import type { LaunchDecision, LaunchSource } from './launcher.ts';

/** The file the runtime writes for the helper (runtime/devices/wake-sign.ts WAKE_FILE). */
export const WAKE_FILE = 'wake.json';
const unpacked = (file: string) => file.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

/**
 * After the quit: the person's own, when the runtime wrote the helper's file – and always when the company ended itself to rest:
 * nothing else would bring it back (startSleeper looks for the file itself). Never at 'system': that mark is
 * made only once the session really ends (session-end.ts), a process started then dies with it, and on Windows it can bring up an
 * error box (0xc0000142) that holds the shutdown. After the restart the sign-in task looks after the company.
 */
export function sleeperAtQuit(by: QuitBy | undefined, bye: { sleeper?: boolean } | undefined): boolean {
  return by === 'rest' || (by === 'person' && bye?.sleeper === true);
}

/** At a launcher start that leaves the app closed – the person had quit, nothing needs it, or it ended unexpectedly too often – with the helper's file there. */
export function sleeperAtLaunch(decision: Pick<LaunchDecision, 'start' | 'reason'>, source: LaunchSource, wakeFile: boolean): boolean {
  return source !== 'person' && !decision.start && ['quit', 'unneeded', 'capped'].includes(decision.reason) && wakeFile;
}

/** app/sleeper.mjs beside main.cjs (`appDir`: main's own folder), unpacked; undefined in a build without it. */
export function sleeperScript(appDir: string, exists: (file: string) => boolean = existsSync): string | undefined {
  const file = unpacked(path.join(appDir, 'sleeper.mjs'));
  return exists(file) ? file : undefined;
}

/** Windows only: the native helper unpacked beside the broker (`root`: the app's root, app.asar); undefined elsewhere or without it. */
export function wakeHelperExe(root: string, platform: string = process.platform, exists: (file: string) => boolean = existsSync): string | undefined {
  if (platform !== 'win32') return undefined;
  const file = unpacked(path.win32.join(root, 'resources', 'broker', 'AutarkWakeHelper.exe'));
  return exists(file) ? file : undefined;
}

/**
 * Whether Windows lets the native helper run: without arguments it ends at once with 0 (WakeHelper.cs Run). Smart App Control can
 * refuse it; startSleeper then takes the Node helper, which holds no PC awake during a rest (company-rest.ts). Never rejects.
 */
export function helperRuns(helper: string | undefined, spawn: typeof spawnChild = spawnChild): Promise<boolean> {
  if (!helper) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const child = spawn(helper, [], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));
    } catch { resolve(false); }
  });
}

export interface SleeperStart {
  exe: string; // process.execPath
  script: string | undefined;
  helper?: string | undefined; // wakeHelperExe
  dataDir: string;
  args: readonly string[]; // the app's own start arguments (another company's --company=<id>)
  spawn?: typeof spawnChild;
  exists?(file: string): boolean;
  service?: ServiceRun; // Linux: inServiceOfItsOwn
  log?(line: string): void;
}

/** Runs the helper outside the systemd service this app runs as; false: there is none, or it could not. */
export type ServiceRun = (exe: string, args: readonly string[]) => boolean;
/** What the app needs from its environment when the helper starts it (named one by one: a command line is readable by others). */
const SERVICE_ENV = ['PATH', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'APPIMAGE'];

/** systemd-run's arguments: the helper as a service whose end leaves the app it started alone (KillMode=process). */
export function helperServiceArgs(exe: string, args: readonly string[], env: NodeJS.ProcessEnv): string[] {
  const passed = SERVICE_ENV.filter(name => env[name]).map(name => `--setenv=${name}=${env[name]}`);
  return ['--user', '--quiet', '--collect', '--property=KillMode=process', '--setenv=ELECTRON_RUN_AS_NODE=1', ...passed, '--', exe, ...args];
}

/** Whether a process's cgroup (Linux: /proc/self/cgroup, v2) is a systemd service of its own. */
export const isServiceCgroup = (cgroup: string): boolean => /^0::.*\/(?!user@)[^/]+\.service$/m.test(cgroup);

const inServiceOfItsOwn: ServiceRun = (exe, args) => {
  if (process.platform !== 'linux') return false;
  try { if (!isServiceCgroup(readFileSync('/proc/self/cgroup', 'utf8'))) return false; } catch { return false; }
  return spawnSync('systemd-run', helperServiceArgs(exe, args, process.env), { stdio: 'ignore', timeout: 5000 }).status === 0;
};

/** Starts the helper detached; false when the build or the data folder has no helper. Never throws. */
export function startSleeper(input: SleeperStart): boolean {
  const wakeFile = path.join(input.dataDir, WAKE_FILE);
  if ((!input.script && !input.helper) || !(input.exists ?? existsSync)(wakeFile)) return false;
  const service = input.service ?? inServiceOfItsOwn;
  const node = () => (input.script ? service(input.exe, [input.script, wakeFile, '--', ...input.args]) || run('wake helper', input.exe, [input.script, wakeFile, '--', ...input.args], { ...process.env, ELECTRON_RUN_AS_NODE: '1' }) : false);
  const run = (name: string, exe: string, args: string[], env: NodeJS.ProcessEnv, onError?: () => void): boolean => {
    try {
      const child = (input.spawn ?? spawnChild)(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, env });
      child.on('error', (error) => { input.log?.(`${name} did not start: ${error.message}`); onError?.(); });
      child.unref();
      input.log?.(`${name} started`);
      return true;
    } catch (error) {
      input.log?.(`${name} did not start: ${(error as Error)?.message ?? 'error'}`);
      return false;
    }
  };
  if (input.helper) {
    // `<helper> <wake.json> --app <Autark.exe> -- <args>`: no Node mode; a plain GC and a 1 MB youngest generation (hex), about
    // 4 MB less private memory (the helper removes both again from the app it starts). Refused or damaged: the Node helper.
    const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env;
    if (run('native wake helper', input.helper, [wakeFile, '--app', input.exe, '--', ...input.args], { ...env, COMPlus_gcConcurrent: '0', COMPlus_GCgen0size: '100000' }, node)) return true;
  }
  return node();
}

export interface WakerDeps extends Omit<SleeperStart, 'spawn' | 'exists'> {
  platform: string;
  packaged: boolean;
  testMode: boolean;
  localAppData: string | undefined; // process.env.LOCALAPPDATA
}

/** The registration's file: one per data folder (its path, case-insensitive on Windows). */
export function wakerFile(localAppData: string, dataDir: string): string {
  const key = createHash('sha256').update(path.win32.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 16);
  return path.win32.join(localAppData, ...WAKER_DIR, `${key}.json`);
}

/** Writes (on) or removes (off) the broker's registration; nothing outside the installed Windows app. Never throws. */
export async function applyWaker(enabled: boolean, deps: WakerDeps): Promise<'written' | 'removed' | 'skipped'> {
  if (deps.platform !== 'win32' || !deps.packaged || deps.testMode || !deps.localAppData) return 'skipped';
  const file = wakerFile(deps.localAppData, deps.dataDir);
  try {
    if (!enabled || !deps.script) {
      await rm(file, { force: true });
      return 'removed';
    }
    const registration: WakerRegistration = { v: 1, exe: deps.exe, script: deps.script, data: deps.dataDir, args: [...deps.args], ...(deps.helper ? { helper: deps.helper } : {}) };
    await mkdir(path.win32.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(registration)}\n`, 'utf8');
    await rename(temp, file);
    return 'written';
  } catch (error) {
    deps.log?.(`waker registration not ${enabled ? 'written' : 'removed'}: ${(error as Error)?.message ?? 'error'}`);
    return 'skipped';
  }
}
