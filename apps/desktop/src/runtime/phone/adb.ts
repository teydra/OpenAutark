// Phone use via ADB (USB or wireless debugging): the PhoneDriver (driver.ts) agents' phone.* tools use.
// Owns: finding adb (PATH, Android SDK and winget locations – adb-args.ts), command building with
// argument arrays, device selection (a named ready phone from an `adb devices` answer younger than
// REUSE_MS is not asked for again – no polling), the serials attached to this PC (attached(), from the
// last answer and the connects since – phone/linked.ts names them; a change is told through deps.changed),
// whether adb is installed here (installed(), from the last look on disk – the registry's phone gate),
// screenshot (exec-out screencap -p, downscaled), the uiautomator tree, tap/swipe/text/keyevent with
// bounds validation, opening URLs/apps (a step's signal ends it before the next command), and
// wireless debugging: pair/connect/disconnect, nearby phones, phone info, USB to Wi-Fi (connect.ts).
// startDisplay(): puts the second screen's helper on the phone and starts it. It is the one command that stays open, as long as
// that screen lives; what it says and when it ends is second-screen-helper.ts (docs/PHONE_SECOND_SCREEN.md).
// phone.say has no bubble here and says so (the Autark app's driver has one).
// A phone found locked is read and touched as whoever holds it can, and is locked again after the run (adb-relock.ts, 2.1.98).
// The test profile WORKFORCE_ADB=none (adbOverride) finds no adb anywhere.
// Never: runs adb through a shell on this PC, sends keys that power off the phone,
// or accepts raw commands from an agent (fixed maintenance: maintenance.ts, SDK: sdk-tools.ts).

import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { CliId, Executable } from '../accounts/executables.ts';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { NearbyPhone } from '../../shared/model/phone.ts';
import { finite } from '../computer/geometry.ts';
import { isPng, pngSize, shrinkPng } from '../computer/png.ts';
import { parseDevices, parseDump, parseWmSize, renderDump, screenOf, type PhoneDevice } from './uiautomator.ts';
import { adbServerRuns, spawnAdb, type AdbExec, type ExecResult } from './adb-exec.ts';
import { connectPhone, disconnectPhone, discoverPhones, pairPhone, type AdbRun } from './connect.ts';
import { inputText, keycode, KEYS, sdkCandidates, shQuote } from './adb-args.ts';
import { AdbRelock } from './adb-relock.ts';
import { parseAdbState, parseFrontApp } from './adb-state.ts';
import { lockLine } from './wait.ts';
import { phoneLink } from './link.ts';
import { maintain, type CheckPhone, type Maintenance } from './maintenance.ts';
import { SdkTools, type EmulatorArgs } from './sdk-tools.ts';
import type { PhoneApp, PhoneDriver, PhoneOpened,PhoneOpenTarget, PhonePressed, PhoneState, PhoneSaid, PhoneShot, PhoneStepOptions, PhoneTree, PhoneWireless } from './driver.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { realTimers } from '../flow/timers.ts';

export type { AdbExec, ExecResult } from './adb-exec.ts';

/** AdbPhone deps for a test profile with WORKFORCE_ADB=none: no adb is found anywhere. */
export function adbOverride(env: NodeJS.ProcessEnv = process.env): Partial<AdbDeps> {
  return env.WORKFORCE_ADB === 'none' ? { finder: undefined, exists: () => false } : {};
}

export interface AdbDeps {
  supervisor?: Pick<Supervisor, 'spawn'>;
  /** The CLI finder (PATH and common dirs); SDK locations are checked here as well. */
  finder?: { find(id: CliId, options?: { force?: boolean }): Promise<Executable | null> };
  log: Logger;
  exec?: AdbExec; // tests inject a fake
  serverRuns?: () => Promise<boolean>; // adbServerRuns; tests inject a fake
  /** In the runtime on a phone: what to say where adb is missing (adb-here.ts). There a list starts no server. */
  missing?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  exists?: (file: string) => boolean;
  home?: string;
  now?: () => number;
  /** The serials attached here changed (devices/connect.ts announces this PC's caps). */
  changed?: () => void;
  /** Tells when a run is over: the phones it found locked are locked then. */
  bus?: Pick<Bus, 'on'>;
  timers?: Timers;
}

const DUMP_PATH = '/data/local/tmp/workforce-ui.xml';
/** Over ADB an app opens by its package; the name under its icon works through the Autark app. */
const OPEN_BY_NAME_ADB = 'Over ADB I open an app by its package (phone.apps lists them); the name under its icon works on a phone with the Autark app.';
/** The one folder adb's own user may write and start from; no app on the phone can. */
const DISPLAY_DIR = '/data/local/tmp';
const MAX_EDGE = 1600;
const REUSE_MS = 1000;

export class AdbPhone implements PhoneDriver, PhoneWireless {
  private readonly deps: AdbDeps;
  private adbPath: Promise<string | undefined> | undefined;
  /** Screen size per device; `exact` when taken from a dump/screenshot (current orientation). */
  private readonly sizes = new Map<string, { width: number; height: number; exact: boolean }>();
  private readonly runner: AdbRun = (args, options) => this.run(args, options);
  /** The last `adb devices` answer: a named ready phone in it is used without asking again for REUSE_MS. */
  private recent: { at: number; devices: PhoneDevice[] } | undefined;
  /** The serials this PC has attached over ADB, as the last answer and the connects since showed them (attached()). */
  private serials = new Set<string>();
  /** adb was found on this PC at the last look (installed()). */
  private found = false;
  private readonly now: () => number;
  private readonly sdk: SdkTools;
  private readonly timers: Timers;
  private readonly relock: AdbRelock;
  private readonly off: (() => void) | undefined;
  private readonly exec: AdbExec = (command, args, opts) => this.deps.exec
    ? this.deps.exec(command, args, opts)
    : spawnAdb(this.deps.supervisor, command, args, opts);

  constructor(deps: AdbDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.sdk = new SdkTools({
      ...deps, exec: this.exec, devices: () => this.devices(), adbAvailable: () => this.available(),
    });
    this.timers = deps.timers ?? realTimers;
    this.relock = new AdbRelock(async (device, command) => text((await this.shell(device, [command])).stdout), this.timers);
    this.off = deps.bus?.on('run.upserted', (run) => this.relock.over(run));
  }

  stop(): void { this.off?.(); this.relock.close(); }

  /** The adb this PC's phones run on. */
  program(): Promise<string | undefined> { return this.locate(); }

  /** Is adb installed on this PC? `fresh`: also a moment after the last look found none (the finder keeps that for a minute). */
  async available(fresh = false): Promise<boolean> {
    return Boolean(await this.locate(fresh));
  }

  async devices(timeoutMs = 15_000): Promise<PhoneDevice[]> {
    // On a phone only app-shell.ts brings adb a device: no server, no device, and a server is one more program Android counts.
    if (this.deps.missing && !(await (this.deps.serverRuns ?? adbServerRuns)())) { this.recent = undefined; this.attach(new Set()); return []; }
    const result = await this.run(['devices', '-l'], { timeoutMs, maxBytes: 256 * 1024 });
    const devices = parseDevices(text(result.stdout));
    this.recent = { at: this.now(), devices };
    this.attach(new Set(devices.filter((device) => device.state === 'device').map((device) => device.serial)));
    return devices;
  }

  /** The one look at Autark's start: is adb here, and is a phone on the cable already? On a Mac only a server that runs already
   *  is asked. Starting one makes macOS ask whether Autark may find devices on the network, and that waits until a phone is used
   *  (22.12.2026, seen on a runner at the very first start). */
  async firstLook(): Promise<void> {
    if (!(await this.available())) return;
    if ((this.deps.platform ?? process.platform) === 'darwin' && !(await (this.deps.serverRuns ?? adbServerRuns)())) return;
    await this.devices();
  }

  /** The phones attached to this PC over ADB right now, as this driver last saw them (phone/linked.ts names them). */
  attached(): string[] {
    return [...this.serials];
  }

  /** Was adb found on this PC at the last look? Answers without a look (the registry's phone gate, tools/registry.ts). */
  installed(): boolean {
    return this.found;
  }

  /** The serials attached here are now `next`; a change is told (deps.changed). */
  private attach(next: Set<string>): void {
    const same = next.size === this.serials.size && [...next].every((serial) => this.serials.has(serial));
    this.serials = next;
    if (!same) this.deps.changed?.();
  }

  /** Wireless debugging (phone/connect.ts): pair with the dialog's host:port + 6-digit code, connect, disconnect. */
  pair(address: string, code: string): Promise<{ address: string; name?: string }> { return pairPhone(this.runner, address, code); }
  async connect(address: string, made?: boolean): Promise<{ address: string; already: boolean }> {
    const result = await connectPhone(this.runner, address, made);
    this.attach(new Set([...this.serials, result.address]));
    return result;
  }

  async disconnect(serial: string, made?: boolean): Promise<{ serial: string; was: boolean }> {
    this.recent = undefined;
    const result = await disconnectPhone(this.runner, serial, made);
    this.attach(new Set([...this.serials].filter((serial) => serial !== result.serial)));
    return result;
  }
  /** Phones announcing wireless debugging nearby (adb mdns services). */
  discover(): Promise<NearbyPhone[]> { return discoverPhones(this.runner); }

  async screenshot(serial?: string, step?: PhoneStepOptions, selected?: { transport: string; check(): void }): Promise<PhoneShot> {
    const device = selected && serial ? serial : await this.pick(serial);
    this.admit(step, device);
    const target = selected ? ['-t', selected.transport] : ['-s', device];
    const result = await this.run([...target, 'exec-out', 'screencap', '-p'], { timeoutMs: 30_000, maxBytes: 64 * 1024 * 1024 }, selected?.check);
    if (!isPng(result.stdout)) throw new WorkforceError('unavailable', 'The phone returned no screenshot (screen off, locked, or a protected app is open – those show black by design).');
    const size = pngSize(result.stdout)!;
    this.sizes.set(device, { ...size, exact: true });
    const small = shrinkPng(result.stdout, MAX_EDGE);
    const out = pngSize(small.data) ?? size;
    // One colour all over packs this small: a display that is off gives black, and the agent hears why.
    const black = step?.job && result.stdout.length < size.width * size.height / 100 && (await this.state(device, step).catch(() => undefined))?.interactive === false;
    return { serial: device, data: small.data, mime: 'image/png', width: out.width, height: out.height, scale: small.scale, screen: size, ...(black ? { off: true } : {}) };
  }

  async state(serial?: string, step?: PhoneStepOptions): Promise<PhoneState> {
    const device = await this.pick(serial);
    this.admit(step);
    const { stdout } = await this.run(['-s', device, 'shell', 'dumpsys -t 2 power; dumpsys -t 2 window policy; echo AutarkWindowFocus:; dumpsys -t 2 window displays'], { timeoutMs: 7_000, maxBytes: 4 * 1024 * 1024 });
    const sample = parseAdbState(device, text(stdout));
    if (!sample) throw new WorkforceError('unavailable', 'This Android version did not report its screen or keyguard state over ADB.');
    return sample;
  }

  /** ADB knows packages only: an app is named by its package, and open-by-name does not work here at all. */
  async appFor(serial?: string, open?: { app?: string; package?: string }, step?: PhoneStepOptions): Promise<PhoneApp | undefined> {
    if (open) return open.package ? { pkg: open.package.trim() } : undefined;
    const device = await this.pick(serial);
    this.admit(step);
    const { stdout } = await this.run(['-s', device, 'shell', 'dumpsys -t 2 window displays | grep -E "Display: mDisplayId=|mCurrentFocus="; cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME'], { timeoutMs: 7_000, allowFailure: true });
    return parseFrontApp(text(stdout));
  }

  async uiTree(serial?: string, step?: PhoneStepOptions): Promise<PhoneTree> {
    const device = await this.pick(serial);
    this.admit(step, device);
    const dump = await this.run(['-s', device, 'shell', 'uiautomator', 'dump', DUMP_PATH], { timeoutMs: 30_000, allowFailure: true });
    const message = `${text(dump.stdout)} ${dump.stderr}`;
    if (dump.code !== 0 || /ERROR|null root node|could not get idle state/i.test(message)) {
      throw new WorkforceError(step?.passive ? 'timeout' : 'unavailable', 'The phone could not dump its screen (it may be animating, locked or showing a protected app). Wait a moment and try again.');
    }
    this.admit(step);
    const xml = text((await this.run(['-s', device, 'exec-out', 'cat', DUMP_PATH], { timeoutMs: 15_000, maxBytes: 16 * 1024 * 1024 })).stdout);
    if (!/(<\/hierarchy>|<hierarchy[^>]*\/>)\s*$/.test(xml)) throw new WorkforceError(step?.passive ? 'timeout' : 'unavailable', 'The phone returned no UI tree.');
    const nodes = parseDump(xml);
    const screen = screenOf(nodes);
    if (screen) this.sizes.set(device, { ...screen, exact: true });
    const rendered = renderDump(nodes);
    return { serial: device, ...rendered, nodes, screen };
  }

  async tap(serial: string | undefined, x: number, y: number, step?: PhoneStepOptions): Promise<void> {
    const device = await this.pick(serial);
    const point = await this.checkPoint(device, x, y);
    await this.input(device, ['input', 'tap', String(point.x), String(point.y)], step);
  }

  async swipe(serial: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }, durationMs = 400, step?: PhoneStepOptions, via?: Array<{ x: number; y: number }>): Promise<void> {
    if (via?.length) throw new WorkforceError('bad_request', 'Over ADB a swipe has two points; via (a lock pattern) needs the phone with the Autark app.');
    const device = await this.pick(serial);
    const a = await this.checkPoint(device, from.x, from.y);
    const b = await this.checkPoint(device, to.x, to.y);
    const ms = Math.round(finite(durationMs, 'durationMs'));
    if (ms < 50 || ms > 10_000) throw new WorkforceError('bad_request', 'durationMs must be between 50 and 10000.');
    await this.input(device, ['input', 'swipe', String(a.x), String(a.y), String(b.x), String(b.y), String(ms)], step, ms);
  }

  async type(serial: string | undefined, value: string, step?: PhoneStepOptions): Promise<void> {
    if (!value) throw new WorkforceError('bad_request', 'Nothing to type.');
    if (value.length > 2000) throw new WorkforceError('bad_request', 'Type at most 2000 characters at once.');
    const device = await this.pick(serial);
    const lines = value.split(/\r?\n/);
    const texts = lines.map((line) => (line ? inputText(line) : ''));
    for (let i = 0; i < lines.length; i++) {
      if (texts[i]) await this.input(device, ['input', 'text', texts[i]], step);
      if (i < lines.length - 1) await this.input(device, ['input', 'keyevent', 'KEYCODE_ENTER'], step);
    }
  }

  async key(serial: string | undefined, name: string, step?: PhoneStepOptions): Promise<PhonePressed> {
    const device = await this.pick(serial);
    const code = keycode(name);
    const before = code === KEYS.lock ? await this.state(device, step).catch(() => undefined) : undefined;
    if (before?.locked && !before.interactive) return { key: 'lock', already: true };
    await this.input(device, ['input', 'keyevent', code], step);
    if (!before) return code;
    // Whether it really locked: a phone may turn dark at once and lock only later (its own setting).
    for (let look = 0; look < 4; look++) {
      await new Promise<void>((done) => { this.timers.set(done, 500); });
      if ((await this.state(device, step)).locked) return { key: 'lock' };
    }
    return { key: 'lock', open: true };
  }

  async open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const device = await this.pick(serial);
    if (target.app && !target.url && !target.package) throw new WorkforceError('bad_request', OPEN_BY_NAME_ADB);
    if (target.url) {
      const url = phoneLink(target.url);
      const action = url.startsWith('tel:') ? 'android.intent.action.DIAL' : 'android.intent.action.VIEW'; // never CALL
      const before = await this.beforeOpen(device, step);
      await this.input(device, ['am', 'start', '-a', action, '-d', shQuote(url)], step);
      return this.afterOpen(device, url, before, step);
    }
    const pkg = target.package?.trim() ?? '';
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) throw new WorkforceError('bad_request', 'Give a URL or an app package name like com.whatsapp.');
    const before = await this.beforeOpen(device, step);
    if (before?.front?.pkg === pkg && !before.locked) return { opened: pkg, already: true };
    this.admit(step, device);
    const result = await this.run(['-s', device, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { timeoutMs: 20_000, allowFailure: true });
    if (/No activities found|monkey aborted/i.test(`${text(result.stdout)} ${result.stderr}`)) throw new WorkforceError('not_found', `The app ${pkg} is not installed or has no launcher screen.`);
    if (result.code !== 0) throw new WorkforceError('unavailable', `The app ${pkg} could not be opened.`);
    return this.afterOpen(device, pkg, before, step);
  }

  private async beforeOpen(serial: string, step?: PhoneStepOptions): Promise<PhoneState | undefined> {
    // Older vendor builds may not expose these dump fields. Preserve their existing launch behavior.
    const before = await this.state(serial, step).catch(() => undefined);
    this.admit(step); // a cancelled preflight must not become a launch
    // On a locked phone an app starts behind the lock screen, as from a notification there.
    if (before?.biometric && !before.locked) throw new WorkforceError('conflict', `Nothing was opened. ${lockLine(before)}`);
    return before;
  }

  private async afterOpen(serial: string, opened: string, before: PhoneState | undefined, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const after = await this.state(serial, step).catch(() => undefined);
    if (after?.locked && (before?.locked || !before)) return { opened, behind: true };
    if (after?.biometric) return { opened, biometric: true };
    return before ? opened : { opened, stateUnknown: true };
  }

  /** ADB has no bubble on the phone: a line or question for the person goes only through the Autark app. */
  async say(): Promise<PhoneSaid> {
    throw new WorkforceError('unavailable', 'phone.say works only through the Autark app on the phone; over ADB the phone has no bubble. I write to the person in the chat instead.');
  }

  runMaintenance(serial: string | undefined, op: Maintenance, signal: AbortSignal, check: CheckPhone): Promise<unknown> {
    return maintain({ devices: (timeoutMs) => this.devices(timeoutMs), run: this.runner, apkInfo: (file) => this.sdk.apkInfo(file) }, check, serial, op, signal);
  }

  emulator(args: EmulatorArgs, signal: AbortSignal): Promise<unknown> { return this.sdk.emulator(args, signal); }

  /** Starts the second screen's helper on this phone (2.1.98; its lines: second-screen-helper.ts) as adb's own user, whose rights a screen
   *  of its own takes; `main` PromptInput: the one for Android's prompt (prompt-over-adb.ts). Its file stays there under its content's name and is sent once. `sdk` alone: this Android is older than `minSdk`,
   *  nothing was sent or started. The helper ends with its adb process: cable out, Autark gone, lease released. */
  async startDisplay(serial: string, jar: { file: string; name: string; bytes: number }, minSdk: number, step?: PhoneStepOptions, main: 'PhoneDisplay' | 'PromptInput' = 'PhoneDisplay'): Promise<{ sdk: number; lease?: Lease }> {
    const { supervisor } = this.deps;
    if (!supervisor) throw new WorkforceError('unavailable', 'Phone control is not set up in this runtime.');
    const device = await this.pick(serial);
    const remote = `${DISPLAY_DIR}/${jar.name}`;
    this.admit(step);
    const [sdk, bytes] = text((await this.shell(device, [`getprop ro.build.version.sdk; stat -c %s ${remote} 2>/dev/null; true`])).stdout).trim().split(/\s+/).map(Number);
    if (!(sdk >= minSdk)) return { sdk: sdk || 0 };
    if (bytes !== jar.bytes) {
      // Sent beside and then renamed: a second agent that starts meanwhile finds the whole file or none.
      const part = `${DISPLAY_DIR}/autark-display-${randomBytes(4).toString('hex')}.part`;
      await this.run(['-s', device, 'push', jar.file, part], { timeoutMs: 60_000 });
      await this.shell(device, [`rm -f ${DISPLAY_DIR}/autark-display-*.jar; chmod 444 ${part} && mv -f ${part} ${remote}`]);
    }
    const adb = await this.locate();
    if (!adb) throw new WorkforceError('unavailable', 'adb is not on this PC any more.');
    this.admit(step);
    // No terminal (-T): its lines come through unchanged. exec: the helper itself hears it when adb hangs up.
    const command = `CLASSPATH=${remote} exec app_process / com.teydra.autark.display.${main}`;
    return { sdk, lease: supervisor.spawn({ command: adb, args: ['-s', device, 'shell', '-T', command], owner: 'adb', kind: 'light', stdio: ['pipe', 'pipe', 'pipe'], leavesServer: true }) };
  }

  // ------------------------------------------------------------------ internals

  /** A stopped step sends nothing more. One that goes to `device` keeps the run's hold on it (adb-relock.ts). */
  private admit(step: PhoneStepOptions | undefined, device?: string): void {
    if (step?.signal?.aborted) throw step.signal.reason instanceof Error ? step.signal.reason : new WorkforceError('cancelled', 'The phone step was stopped.');
    if (device && step?.job) this.relock.after(device, step.job);
  }

  /** One input command (tap, swipe, text, key, link); `ms`: how long it takes. On a locked phone a run's step starts the watch first. */
  private async input(device: string, args: string[], step: PhoneStepOptions | undefined, ms = 0): Promise<ExecResult> {
    this.admit(step);
    if (!step?.job) return this.quiet(device, args.join(' '));
    const result = await this.quiet(device, this.relock.watched(args.join(' '), ms));
    this.relock.after(device, step.job, text(result.stdout));
    return result;
  }

  /** The device to use: the given serial (must be ready), or the only connected one. */
  private async pick(serial: string | undefined): Promise<string> {
    // A probe lists the phones, then describes each ready one: no second `adb devices` per phone.
    const known = serial && this.recent && this.now() - this.recent.at < REUSE_MS ? this.recent.devices.find((d) => d.serial === serial && d.state === 'device') : undefined;
    if (known) return known.serial;
    return pickAdbDevice(await this.devices(), serial).serial;
  }

  /** Bounds validation: finite whole pixels on the phone's current screen. */
  private async checkPoint(device: string, x: number, y: number): Promise<{ x: number; y: number }> {
    const point = { x: Math.round(finite(x, 'x')), y: Math.round(finite(y, 'y')) };
    if (point.x < 0 || point.y < 0) throw new WorkforceError('bad_request', 'Phone coordinates start at 0,0 (top left).');
    let size = this.sizes.get(device);
    if (!size) {
      const result = await this.shell(device, ['wm', 'size']);
      const physical = parseWmSize(text(result.stdout));
      if (physical) { size = { ...physical, exact: false }; this.sizes.set(device, size); }
    }
    if (size) {
      // Without a dump/screenshot the orientation is unknown: accept the longer edge both ways.
      const maxX = size.exact ? size.width : Math.max(size.width, size.height);
      const maxY = size.exact ? size.height : Math.max(size.width, size.height);
      if (point.x >= maxX || point.y >= maxY) throw new WorkforceError('bad_request', `(${point.x}, ${point.y}) is outside the phone screen (${size.width}×${size.height}). Use coordinates from phone.ui_tree.`);
    }
    return point;
  }

  private shell(device: string, args: string[]): Promise<ExecResult> {
    return this.run(['-s', device, 'shell', ...args], { timeoutMs: 20_000 });
  }

  /** One command the phone's shell reads from its stdin: a command line stands in the phone's log (Android 17's adbd writes each
   *  one there), and a step's holds the typed text or the places of a PIN. */
  private quiet(device: string, command: string): Promise<ExecResult> {
    return this.run(['-s', device, 'shell', 'sh'], { timeoutMs: 20_000, stdin: `{ ${command}\n} </dev/null\nexit\n` });
  }

  private async run(args: string[], options: { timeoutMs: number; maxBytes?: number; allowFailure?: boolean; stdin?: string }, check?: () => void): Promise<ExecResult> {
    const adb = await this.locate();
    if (!adb) throw new WorkforceError('unavailable', this.deps.missing ?? 'adb (Android platform tools) is not installed on this PC. Install "Android SDK Platform-Tools" (winget install Google.PlatformTools – knowledge.open devices/adb) and put adb on the PATH.');
    check?.();
    const result = await this.exec(adb, args, { timeoutMs: options.timeoutMs, maxBytes: options.maxBytes ?? 4 * 1024 * 1024, ...(options.stdin === undefined ? {} : { stdin: options.stdin }) });
    if (result.code !== 0 && !(options.allowFailure && result.code !== null)) {
      const stderr = result.stderr.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300);
      if (/unauthorized/i.test(stderr)) throw new WorkforceError('unavailable', 'The phone has not allowed this PC yet: unlock it and accept the "Allow USB debugging" prompt.');
      if (/device offline|no devices|not found/i.test(stderr)) throw new WorkforceError('unavailable', `The phone is not reachable (${stderr || 'offline'}). Reconnect wireless debugging.`);
      throw new WorkforceError('unavailable', `adb failed${stderr ? `: ${stderr}` : ''}.`);
    }
    return result;
  }

  private locate(fresh = false): Promise<string | undefined> {
    if (fresh) this.adbPath = undefined;
    this.adbPath ??= (async () => {
      try {
        const found = await this.deps.finder?.find('adb' as string as CliId, fresh ? { force: true } : undefined); // the finder's lookup is generic over the name
        if (found) { this.found = true; return found.command; }
      } catch { /* fall through to SDK paths */ }
      const exists = this.deps.exists ?? ((file: string) => { try { return existsSync(file); } catch { return false; } });
      const candidates = sdkCandidates(this.deps.env ?? process.env, this.deps.platform ?? process.platform, this.deps.home ?? os.homedir());
      const hit = candidates.find((file) => exists(file));
      this.found = Boolean(hit);
      if (!hit) this.adbPath = undefined; // look again next time (the person may install it meanwhile)
      return hit;
    })();
    return this.adbPath;
  }
}

export function pickAdbDevice(devices: PhoneDevice[], serial?: string): PhoneDevice {
  if (serial) {
    const device = devices.find((candidate) => candidate.serial === serial);
    if (!device) throw new WorkforceError('not_found', `Phone ${serial} is not connected. Connected: ${devices.map((d) => d.serial).join(', ') || 'none'}.`);
    return ready(device);
  }
  const usable = devices.filter((device) => device.state === 'device');
  if (usable.length === 1) return usable[0];
  if (usable.length > 1) throw new WorkforceError('conflict', `Several phones are connected (${usable.map((d) => `${d.serial}${d.model ? ` ${d.model}` : ''}`).join(', ')}); pass one as device.`);
  if (devices.length) return ready(devices[0]);
  throw new WorkforceError('unavailable', 'No Android phone is connected over ADB. Pair one with wireless debugging (phone.pair, knowledge.open devices/adb), or connect it by USB with USB debugging on.');
}

function ready(device: PhoneDevice): PhoneDevice {
  if (device.state === 'device') return device;
  if (device.state === 'unauthorized') throw new WorkforceError('unavailable', `Phone ${device.serial} has not allowed this PC yet: unlock it and accept the debugging prompt.`);
  throw new WorkforceError('unavailable', `Phone ${device.serial} is ${device.state}. Reconnect it (wireless debugging ports change after a restart).`);
}

function text(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}
