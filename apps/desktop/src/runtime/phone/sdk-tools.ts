// Fixed Android SDK helpers on this PC. Owns: SDK discovery, APK manifest metadata,
// and emulator leases. Never: runs caller-provided flags or stops an outside emulator.
import { accessSync, constants, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { AdbExec } from './adb-exec.ts';
import { decode, parseApkInfo } from './maintenance.ts';
import type { PhoneDevice } from './uiautomator.ts';

export const EMULATOR_ACTIONS = ['list', 'boot', 'stop', 'status'] as const;
export type EmulatorArgs = { action: typeof EMULATOR_ACTIONS[number]; avd?: string; headless?: boolean };
export type ManageEmulator = (args: EmulatorArgs, signal: AbortSignal) => Promise<unknown>;
const AVD = /^[\w][\w.-]{0,119}$/;

export function sdkRoots(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const roots = [env.ANDROID_SDK_ROOT, env.ANDROID_HOME];
  if (platform === 'win32' && env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, 'Android', 'Sdk'));
  if (platform === 'darwin') roots.push(join(home, 'Library', 'Android', 'sdk'));
  if (platform === 'linux') roots.push(join(home, 'Android', 'Sdk'), join(home, 'Android', 'sdk'), '/opt/android-sdk', '/usr/lib/android-sdk');
  // Never resolve an SDK from a relative, process working-directory-dependent path.
  const absolute = (platform === 'win32' ? path.win32 : path.posix).isAbsolute;
  return [...new Set(roots.filter((root): root is string => Boolean(root && absolute(root))))];
}

interface SdkDeps {
  exec: AdbExec;
  supervisor?: Pick<Supervisor, 'spawn'>;
  devices: () => Promise<PhoneDevice[]>;
  adbAvailable: () => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  exists?: (file: string) => boolean;
}

export class SdkTools {
  private readonly owned = new Map<string, Lease>();
  private readonly deps: SdkDeps;
  constructor(deps: SdkDeps) { this.deps = deps; }
  private get platform() { return this.deps.platform ?? process.platform; }
  private get join() { return this.platform === 'win32' ? path.win32.join : path.posix.join; }
  private get suffix() { return this.platform === 'win32' ? '.exe' : ''; }
  private get roots() { return sdkRoots(this.deps.env ?? process.env, this.platform, this.deps.home ?? os.homedir()); }

  private executable(file: string): boolean {
    if (this.deps.exists) return this.deps.exists(file);
    try { accessSync(file, constants.X_OK); return true; } catch { return false; }
  }

  async apkInfo(file: string) {
    for (const root of this.roots) {
      const tools = this.join(root, 'build-tools');
      let versions: string[];
      try { versions = readdirSync(tools); } catch { continue; }
      versions = versions
        .filter((name) => /^[\w.-]+$/.test(name) && name !== '.' && name !== '..')
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) {
        const aapt = this.join(tools, version, 'aapt2' + this.suffix);
        if (!this.executable(aapt)) continue;
        const result = await this.deps.exec(aapt, ['dump', 'badging', file], { timeoutMs: 20_000, maxBytes: 512 * 1024 });
        if (result.code !== 0) throw new WorkforceError('bad_request', 'Android SDK build tools could not inspect this APK. Nothing was installed.');
        return parseApkInfo(decode(result.stdout));
      }
    }
    throw new WorkforceError('unavailable', 'Install Android SDK Build-Tools (aapt2) to read the APK package and version before installing.');
  }

  private async list(command: string): Promise<string[]> {
    const result = await this.deps.exec(command, ['-list-avds'], { timeoutMs: 15_000, maxBytes: 64 * 1024 });
    if (result.code !== 0) throw new WorkforceError('unavailable', 'The SDK emulator could not list AVDs.');
    return decode(result.stdout).split(/\r?\n/).map((name) => name.trim()).filter((name) => AVD.test(name)).slice(0, 256);
  }

  async emulator(args: EmulatorArgs, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    if (!EMULATOR_ACTIONS.includes(args.action) || (args.avd !== undefined && !AVD.test(args.avd))
      || ((args.action === 'boot' || args.action === 'stop') !== (args.avd !== undefined))
      || (args.headless !== undefined && args.action !== 'boot')) {
      throw new WorkforceError('bad_request', 'Pass avd with boot or stop, and headless only with boot.');
    }
    const command = this.roots.map((root) => this.join(root, 'emulator', 'emulator' + this.suffix)).find((file) => this.executable(file));
    if (!command) throw new WorkforceError('unavailable', 'No emulator on this PC. Install the Android SDK Emulator or select the PC with it.');
    if (args.action === 'list') return { avds: await this.list(command) };
    if (args.action === 'status') {
      const adbAvailable = await this.deps.adbAvailable();
      const transports = adbAvailable ? (await this.deps.devices()).filter(({ serial }) => /^emulator-\d+$/.test(serial)) : [];
      return { managed: [...this.owned.keys()], adbAvailable, transports: transports.slice(0, 64).map(({ serial, state }) => ({ serial, state, online: state === 'device' })) };
    }
    const avd = args.avd!;
    if (args.action === 'stop') {
      const lease = this.owned.get(avd);
      if (!lease) throw new WorkforceError('not_found', 'Autark did not start that emulator in this session. Nothing was stopped.');
      signal.throwIfAborted();
      await lease.release();
      if (this.owned.has(avd)) throw new WorkforceError('timeout', 'The emulator has not exited yet. Check phone.emulator status.');
      return { avd, stopped: true };
    }

    if (!(await this.list(command)).includes(avd)) throw new WorkforceError('not_found', 'That AVD does not exist. See phone.emulator list.');
    signal.throwIfAborted();
    if (this.owned.has(avd)) throw new WorkforceError('conflict', 'Autark already started that AVD. See phone.emulator status.');
    if (!this.deps.supervisor) throw new WorkforceError('unavailable', 'Emulator control is not set up in this runtime.');
    const argv = ['-avd', avd, '-no-snapshot-save', ...(args.headless === false ? [] : ['-no-window', '-no-audio'])];
    const lease = this.deps.supervisor.spawn({ command, args: argv, owner: 'phone emulator', kind: 'heavy', stdio: ['ignore', 'ignore', 'ignore'] });
    this.owned.set(avd, lease);
    void lease.exited.then(() => { if (this.owned.get(avd) === lease) this.owned.delete(avd); });
    if (!lease.pid) {
      await lease.exited;
      throw new WorkforceError('unavailable', 'The SDK emulator could not be started.');
    }
    return { avd, starting: true, headless: args.headless !== false, note: 'Use phone.emulator status to see ADB transports; online means ADB is ready, not that Android has finished booting.' };
  }
}
