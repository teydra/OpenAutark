// Wires UpdateService (src/main/updates) to the desktop: restart-gate facts, the drain before
// quitAndInstall and its undo, the auto-download preference, the browser opener for the manual
// download (macOS) and state publication. macOS wraps the updater with mac-self-update.ts where that can work; Windows
// and Linux install through their own relaunch helper (updates/install-helper.ts); settleAfterStart tidies up after a Mac self-update.
// Drain order: renderer saves drafts (prepareRestart ack) → runtime pauses wakes and checkpoints (system.prepareRestart,
// with the version it installs) → runtime exits ('update'). installFile (app.install / system.install) installs a build
// from a file the same way. The companies on this PC share one update service (`share`, updates/update-share.ts): one of them
// checks, downloads and installs, an install drains all of them, and the helper opens the company whose click it was.
// siblingVersion / installFailed pass a linked PC's version and a not-landed install on to the service. An Update pressed
// on another own PC (updateNow) answers first, and only ANSWER_FIRST_MS later downloads and installs.
// Owns: that order and the one update phase (active → paused → drained → committed; a rollback only before the commit), binding
// electron to the updater wrapper. Never: talks to electron-updater's download or install directly (the Updater is
// injected) or relaunches without the drain.

import { spawn } from '../host/child-process.ts';
import { installedFromDeb } from '../host/package-format.ts';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device, UpdateAnswer } from '../shared/model/devices.ts';
import type { SystemInfo, UpdateState } from '../shared/model/system.ts';
import { WorkforceError } from '../shared/errors.ts';
import { timersOf, type TimerHooks } from './timers.ts';
import { runCommand, type LauncherDeps } from './launcher-tasks.ts';
import { useDebSelfUpdate } from './updates/deb-self-update.ts';
import { DEB_BY_HAND } from '../shared/model/autark-releases.ts';
import { appBundleOf, macSelfUpdater, settleMacUpdate, type FeedFile } from './updates/mac-self-update.ts';
import { withResume, type Cancellation, type Fetch, type ResumableUpdater } from './updates/resume-download.ts';
import { UpdateService } from './updates/update-service.ts';
import { UpdateShare, type HostFacts, type ShareHost } from './updates/update-share.ts';
import type { Updater } from './updates/updater.ts';
import { allowInstallerRetry } from './updates/install-retry.ts';
import { HELPER_LOG, installWithHelper, linuxHelper, spawnHelper, windowsHelper, type HelperLaunch } from './updates/install-helper.ts';

export interface DesktopUpdatesDeps extends TimerHooks {
  updater: Updater;
  packaged: boolean;
  enabled: boolean; // false in test mode: never contacts GitHub
  platform: string;
  arch: string;
  version: string;
  /** A Linux .deb install: updates go through the updater's authorizeInstall or are a download; no install from a file. Default: this install's own marker. */
  deb?: boolean;
  autoDownload(): boolean;
  beta(): boolean; // preferences.betaVersions: the person gets beta versions on this PC
  renderer: { readonly rendererReady: boolean; prepareRestart(timeoutMs: number): Promise<boolean> };
  idleSeconds(): number;
  runtime: {
    readiness(): Promise<{ ready: boolean; personBusy: boolean }>;
    /** system.prepareRestart; B-080: `to` – the version being installed. */
    prepareRestart(cancel: boolean, to?: string): Promise<void>;
    stop(reason: 'update'): Promise<void>;
    start(): void;
    /** 19.11.2026: devices.bye {reason: 'update'} – my other PCs show "Updating…" instead of "Not reachable". */
    bye?(reason: 'update'): Promise<unknown>;
  };
  /** B-080 (installFile): this app's process, executable, AppImage (Linux) and logs folder, and its quit; absent: no install from a file. */
  install?: { pid: number; exe: string; appImage?: string; logs: string; quit(launch: HelperLaunch): void; spawn?: typeof spawnHelper; exists?(file: string): boolean; args?: readonly string[] }; // F25: args – this company's start arguments
  /** One update service with the person's other companies on this PC; absent (macOS, development, tests): this company updates by itself. */
  share?: Pick<ShareHost, 'address' | 'companyId' | 'company' | 'installing' | 'quit'>;
  publish(state: UpdateState): void;
  /** The system browser for the manual download (desktop.ts passes electron's shell; default: loaded on first use). Only https reaches it. */
  openExternal?(url: string): Promise<void>;
  log?(line: string): void;
  now?(): number;
}

export const DRAFT_FLUSH_TIMEOUT_MS = 8000;
/** installFile: how long after its quit request a still-running app waits before it takes its work back: after the install helper's own wait (install-helper.ts WAIT_SECONDS, 45 s), under the 60 s asked for on 18.11.2026. */
export const INSTALL_FILE_WATCHDOG_MS = 50_000;
/** updateNow: the longest the caller waits for the check's verdict (under the host bridge's 15 s), and the pause after it before an install drains this app. */
export const ANSWER_WAIT_MS = 10_000;
export const ANSWER_FIRST_MS = 3_000;

/**
 * electron-updater's autoUpdater (loaded only for packaged builds). Its export is a getter that
 * Node's CJS export detection misses, so read it from the namespace or the default export. `args`: the start arguments of
 * the company to open after the install, read when it starts.
 */
export async function loadUpdater(quit: (launch?: HelperLaunch) => void, log?: (line: string) => void, args: () => readonly string[] = () => []): Promise<Updater> {
  type Library = { autoUpdater?: Updater; CancellationToken?: Cancellation };
  const loaded = await import('electron-updater') as unknown as Library & { default?: Library };
  const updater = loaded.autoUpdater ?? loaded.default?.autoUpdater;
  const token = loaded.CancellationToken ?? loaded.default?.CancellationToken;
  if (!updater || !token) throw new Error('The updater is not available.');
  if (process.platform === 'win32') allowInstallerRetry(updater);
  if (process.platform === 'darwin') return selfUpdatingMac(updater, quit, log, args());
  const { app, net } = await electronMain();
  withResume(updater as unknown as ResumableUpdater, (url, init) => net.fetch(url, init), token);
  if (process.platform === 'linux' && installedFromDeb()) useDebSelfUpdate(updater, { logs: path.join(app.getPath('userData'), 'logs'), get args() { return args(); }, quit, log }); // pkexec installs it
  else if (process.platform === 'win32' || process.platform === 'linux') await relaunchingHelper(updater, quit, log, args);
  return updater;
}

/** Windows and Linux: quitAndInstall starts the relaunch helper and quits; without it the library's own way runs. */
async function relaunchingHelper(updater: Updater, quit: (launch: HelperLaunch) => void, log: ((line: string) => void) | undefined, args: () => readonly string[]): Promise<void> {
  const { app } = await electronMain();
  const logs = path.join(app.getPath('userData'), 'logs');
  installWithHelper(updater, {
    platform: process.platform,
    pid: process.pid,
    get args() { return args(); },
    exe: process.execPath,
    appImage: process.env.APPIMAGE,
    logFile: path.join(logs, HELPER_LOG),
    spawn: (launch, events) => spawnHelper(launch, logs, events),
    quit,
    log,
  });
}

/** What this needs of electron's main module (its exports sit on the namespace or the default export, as for shell below). */
interface ElectronMain {
  app: { getVersion(): string; getPath(name: 'userData'): string };
  net: { fetch(url: string, init?: Parameters<Fetch>[1]): Promise<Response> };
  shell: { trashItem(target: string): Promise<void> };
}

async function electronMain(): Promise<ElectronMain> {
  const loaded = await import('electron') as unknown as Partial<ElectronMain> & { default?: Partial<ElectronMain> };
  return (loaded.app ? loaded : loaded.default) as ElectronMain;
}

/** The feed's file as a full address, as MacUpdater gets it: the library's provider knows the repository and the tag. */
export function feedFileUrl(updater: Updater, file: FeedFile, info: unknown): string {
  const { provider } = (updater as unknown as { updateInfoAndProvider?: { provider?: { resolveFiles(info: unknown): Array<{ url: URL; info: FeedFile }> } } }).updateInfoAndProvider ?? {};
  const match = provider?.resolveFiles(info).find(item => item.info.url === file.url);
  if (!match) throw new Error('The update address is not known.');
  return match.url.href;
}

const macCacheDir = () => path.join(os.homedir(), 'Library', 'Caches', 'workforce-self-update');

/** macOS: the zip swap of mac-self-update.ts. F25: `args` – this company's (the swap starts it again). */
async function selfUpdatingMac(updater: Updater, quit: () => void, log: ((line: string) => void) | undefined, args: readonly string[]): Promise<Updater> {
  const bundle = appBundleOf(process.execPath);
  if (!bundle) return updater;
  const { app, net } = await electronMain();
  return macSelfUpdater(updater, {
    bundle,
    version: app.getVersion(),
    pid: process.pid,
    arch: process.arch,
    cacheDir: macCacheDir(),
    resolveUrl: (file, info) => feedFileUrl(updater, file, info),
    fetch: url => net.fetch(url),
    run: runCommand,
    spawnHelper: (args, onError) => {
      const child = spawn('/bin/sh', args, { detached: true, stdio: 'ignore', cwd: path.dirname(bundle) });
      child.on('error', onError);
      child.unref();
    },
    quit,
    log,
    args,
  }) ?? updater;
}

export const SETTLE_AFTER_START_MS = 90_000; // after the runtime's STABLE_MS (repair/journal.ts) and the installer's own end

/** macOS: tidies up what a self-update left behind (the previous bundle), once this start proved itself. */
export function settleAfterStart(deps: { dataDir: string; version: string; launcher: LauncherDeps; log(line: string): void }): void {
  const { platform, packaged, testMode } = deps.launcher;
  if (!packaged || testMode || platform !== 'darwin') return;
  setTimeout(() => {
    const settle = async () => {
      const { shell } = await electronMain();
      await settleMacUpdate({
        bundle: appBundleOf(process.execPath),
        version: deps.version,
        dataDir: deps.dataDir,
        cacheDir: macCacheDir(),
        trash: target => shell.trashItem(target),
        log: deps.log,
      });
    };
    void settle().catch((error: unknown) => deps.log(`settling after start failed: ${(error as Error)?.message ?? 'error'}`));
  }, SETTLE_AFTER_START_MS).unref();
}

/** Opens an https address with `open` – the manual download is never anything else, whatever opener is injected. */
export async function openHttps(url: string, open: (url: string) => Promise<void> = shellOpenExternal): Promise<void> {
  if (!/^https:\/\//i.test(url)) throw new Error('Only https download links are opened.');
  await open(url);
}

/** Opens an address in the system browser through electron's shell (loaded on first use; openHttps checks it). */
async function shellOpenExternal(url: string): Promise<void> {
  const loaded = await import('electron') as unknown as { shell?: { openExternal(url: string): Promise<void> }; default?: { shell?: { openExternal(url: string): Promise<void> } } };
  const shell = loaded.shell ?? loaded.default?.shell;
  if (!shell) throw new Error('The browser could not be opened.');
  await shell.openExternal(url);
}

/** What siblingUpdates reads from the runtime over main's own link. */
export interface SiblingRpc {
  on(event: 'device.upserted', listener: (device: Device) => void): () => void;
  subscribe(topic: 'system'): Promise<() => void>;
  call(method: 'system.info'): Promise<SystemInfo>;
}

/**
 * F25 (16.11.2026): a linked own PC's version (device.upserted carries its caps; my own PCs only – no employee's PC,
 * none this PC joined as an employee) reaches the updater, and at each runtime start this start's notice – an install
 * that did not land names its version (SystemInfo.notice `to`). Returns what to call when the runtime is up.
 */
export function siblingUpdates(rpc: SiblingRpc, updates: Pick<DesktopUpdates, 'siblingVersion' | 'installFailed'>): () => void {
  rpc.on('device.upserted', (device) => {
    const own = device.kind === 'pc' && !device.self && !device.personId && device.joinedAs !== 'employee' && device.status === 'online';
    if (own && typeof device.caps?.version === 'string') updates.siblingVersion(device.caps.version);
  });
  void rpc.subscribe('system');
  return () => {
    void rpc.call('system.info').then((info) => { if (info.notice?.failed && info.notice.to) updates.installFailed(info.notice.to); }, () => {});
  };
}

/** A stand-in for electron-updater in development and test mode (UpdateService never calls it). */
export function inactiveUpdater(): Updater {
  return {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: false,
    logger: null,
    on: () => undefined,
    checkForUpdates: () => Promise.resolve(null),
    downloadUpdate: () => Promise.resolve(null),
    quitAndInstall: () => undefined,
  };
}

/** paused: system.prepareRestart held agent work; drained: the runtime stopped for the installer (a quit does not drain again);
 *  committed: the app quits – no install, no rollback. A rollback goes from paused or drained back to active. */
export type UpdatePhase = 'active' | 'paused' | 'drained' | 'committed';

export class DesktopUpdates {
  readonly service: UpdateService;
  private readonly deps: DesktopUpdatesDeps;
  private readonly deb: boolean;
  private readonly share: UpdateShare | undefined;
  /** Where every question and click goes: the PC's one update service, or this company's own. */
  private readonly way: UpdateShare | UpdateService;
  private current: UpdatePhase = 'active';
  private readonly watchers = new Set<(state: UpdateState) => void>(); // updateNow waits on the states it needs

  constructor(deps: DesktopUpdatesDeps) {
    this.deps = deps;
    this.deb = deps.deb ?? installedFromDeb(deps.platform);
    this.service = new UpdateService(deps.updater, {
      packaged: deps.packaged,
      enabled: deps.enabled,
      platform: deps.platform,
      arch: deps.arch,
      version: deps.version,
      deb: this.deb,
      autoDownload: deps.autoDownload,
      beta: () => (this.share ? this.share.betas() : deps.beta()), // one install for all: the PC's channel, not this company's alone
      facts: () => (this.share ? this.share.facts() : this.facts()),
      prepareInstall: (to) => this.drainAll(to),
      cancelInstall: () => { this.resumeAll(); },
      openExternal: url => openHttps(url, deps.openExternal),
      changed: state => { if (this.share) this.share.changed(state); else this.show(state); },
      log: deps.log,
      now: deps.now,
      setTimer: deps.setTimer,
      clearTimer: deps.clearTimer,
    });
    this.share = deps.share && new UpdateShare({
      ...deps.share,
      beta: deps.beta,
      service: this.service,
      facts: () => this.facts(),
      drain: (to) => this.prepareInstall(to),
      resume: () => this.rollback(),
      show: (state) => this.show(state),
      log: (line) => deps.log?.(line),
      setTimer: deps.setTimer,
      clearTimer: deps.clearTimer,
    });
    this.way = this.share ?? this.service;
  }

  private show(state: UpdateState): void { for (const watch of [...this.watchers]) watch(state); this.deps.publish(state); }
  private drainAll(to?: string): Promise<void> { return this.share ? this.share.drainAll(to) : this.prepareInstall(to); }
  private resumeAll(): boolean { return this.share ? this.share.resumeAll() : this.rollback(); }
  /** The company the helper opens after the install (null: the first one); undefined: this one. */
  get reopens(): string | null | undefined { return this.share?.reopens; }

  get phase(): UpdatePhase { return this.current; }

  /**
   * The app quits (shutdown.ts, right after its mark): from here nothing installs or resumes. `forInstall`: the drained
   * install's own quit – then, or while an install runs on this PC, the other companies close with it. A quit of the
   * person's that comes while they all stop for an install gives the others their work back.
   */
  commitQuit(forInstall: boolean): void {
    const held = this.current;
    this.current = 'committed';
    this.service.dispose(); // ends a download before another company takes it over
    this.share?.leave(held === 'drained' && (forInstall || !!this.deps.share?.installing()));
  }

  state(): UpdateState { return this.way.state; }
  apply(): Promise<UpdateState> { return this.way.apply(); }
  check(): Promise<UpdateState> { return this.way.check(); }
  channelChanged(): void { void this.way.channelChanged(); } // the beta switch changed
  /**
   * 19.11.2026 (host op app.update): the Update button pressed from another own PC. Answers with the first state after a fresh
   * check that says what happens (at most ANSWER_WAIT_MS); after the check, and ANSWER_FIRST_MS later, it downloads and
   * installs what it found (a manual-only update stays offered here).
   */
  async updateNow(): Promise<UpdateState> {
    const checked = this.way.check();
    const verdict = this.until((state) => state.status !== 'idle' && state.status !== 'checking');
    const late = new Promise<UpdateState>((resolve) => this.timer(() => resolve(this.way.state), ANSWER_WAIT_MS));
    const answer = await Promise.race([verdict.state, checked, late]).finally(verdict.stop);
    void checked.then(() => new Promise((resolve) => this.timer(() => resolve(undefined), ANSWER_FIRST_MS)))
      .then(() => this.until((state) => state.status !== 'checking' && state.status !== 'downloading').state)
      .then((state) => {
        // A .deb's password is typed at this PC: asked from elsewhere, it only downloads and waits for the click here.
        if (state.needsPassword) return state.status === 'available' ? this.way.download() : state;
        return state.status === 'downloaded' || (state.status === 'available' && state.automaticInstall) ? this.way.apply() : state;
      })
      .catch((error: unknown) => this.deps.log?.(`update from another PC did not go on: ${(error as Error)?.message ?? 'error'}`));
    return answer;
  }

  /** The current state when it is `done`, else the next published one that is (`stop` gives up the wait). */
  private until(done: (state: UpdateState) => boolean): { state: Promise<UpdateState>; stop(): void } {
    let watch: ((state: UpdateState) => void) | undefined;
    const now = this.way.state;
    const state = done(now) ? Promise.resolve(now) : new Promise<UpdateState>((resolve) => {
      watch = (next) => { if (done(next)) { this.watchers.delete(watch!); resolve(next); } };
      this.watchers.add(watch);
    });
    return { state, stop: () => { if (watch) this.watchers.delete(watch); } };
  }

  private timer(fn: () => void, ms: number): void { timersOf(this.deps).set(fn, ms); }
  defer(): UpdateState { return this.way.defer(); }
  start(): void { this.way.start(); }
  dispose(): void { this.service.dispose(); this.share?.leave(false); }
  /** The window gained focus: a check when the last one is old enough (update-service.ts FOCUS_GAP_MS). */
  focused(): void { void this.way.focused()?.catch(() => {}); }
  /** The system woke: a check shortly after (the network first). */
  resumed(): void { this.way.resumed(); }
  /** F25: a linked own PC runs `version` (a newer one asks for one check now). */
  siblingVersion(version: string): void { this.way.siblingVersion(version); }
  /** F25: this start's notice says the install of `version` did not land here. */
  installFailed(version: string): void { this.way.installFailed(version); }

  /** The UI readiness changed. */
  reevaluate(): void { void this.way.evaluateRestart()?.catch(() => {}); }

  private async facts(): Promise<HostFacts> {
    const base = {
      rendererReady: this.deps.renderer.rendererReady,
      idleSeconds: this.deps.idleSeconds(),
    };
    // After the drain the runtime is intentionally gone: its work is checkpointed, so it is ready.
    if (this.current === 'drained') return { ...base, runtimeReady: true, personBusy: false };
    return { ...base, ...(await this.deps.runtime.readiness().then(({ ready, personBusy }) => ({ runtimeReady: ready, personBusy }))) };
  }

  /**
   * B-080 (host op app.install – app.install / system.install): a build from a file installs the way an update does – the
   * file must exist, then the same drain, then the relaunch helper with this installer (Windows: its Setup .exe; Linux:
   * the AppImage moved over $APPIMAGE) and quit. macOS refuses. A helper that cannot start resumes the app; any refusal
   * before it tells the runtime (system.prepareRestart {cancel}), which answers the install record it kept (system/install-record.ts).
   */
  async installFile(installer: string): Promise<void> {
    const own = this.deps.install;
    try {
      if (!own || this.deps.platform === 'darwin') throw new WorkforceError('unavailable', 'This app cannot install a build from a file here.');
      if (this.deb) throw new WorkforceError('unavailable', `This app was installed from a .deb package, so a build from a file is not installed from here. In a terminal, as in: ${DEB_BY_HAND}`);
      if (!(own.exists ?? existsSync)(installer)) throw new WorkforceError('not_found', 'The installer file does not exist.');
      const logFile = path.join(own.logs, HELPER_LOG);
      const launch = this.deps.platform === 'win32' ? windowsHelper({ pid: own.pid, installer, exe: own.exe, logFile, args: own.args })
        : own.appImage ? linuxHelper({ pid: own.pid, downloaded: installer, appImage: own.appImage, logFile, args: own.args }) : undefined;
      if (!launch) throw new WorkforceError('unavailable', 'This app was not started from an AppImage, so it cannot replace itself.');
      await this.drainAll();
      this.deps.log?.('installing a build from a file');
      (own.spawn ?? spawnHelper)(launch, own.logs, {
        // Recover if the quit request never reaches before-quit.
        // 18.11.2026: an exception in the quit left the app up with the runtime stopped from 13:06 to 22:35. An app still running
        // after the helper's own wait takes its work back and says so; a quit that works ends this process before the timer.
        started: () => {
          this.timer(() => { if (this.resumeAll()) this.deps.log?.(`INSTALL FAILED: the app did not end within ${INSTALL_FILE_WATCHDOG_MS / 1000} s; the runtime resumes`); }, INSTALL_FILE_WATCHDOG_MS);
          own.quit(launch);
        },
        failed: () => { this.deps.log?.('install helper did not start; resuming'); this.resumeAll(); },
        ended: () => {},
      });
    } catch (error) {
      // Nothing held yet: the runtime still hears the cancel – it answers the install record it kept (B-080).
      if (this.current === 'active') void this.deps.runtime.prepareRestart(true).catch(() => {});
      this.resumeAll();
      throw error;
    }
  }

  private async prepareInstall(to?: string): Promise<void> {
    const check = () => { if (this.current === 'committed') throw new Error('The app is already quitting.'); };
    check();
    if (!(await this.deps.renderer.prepareRestart(DRAFT_FLUSH_TIMEOUT_MS))) {
      throw new Error('The window did not confirm that its drafts are saved.');
    }
    try {
      check();
      await this.deps.runtime.prepareRestart(false, to);
      this.current = 'paused';
    } catch (error) {
      // A runtime that is not running has nothing to pause; anything else aborts the update.
      if (!(error instanceof WorkforceError && error.code === 'unavailable')) throw error;
    }
    check();
    await this.deps.runtime.bye?.('update').catch(() => undefined);
    check();
    await this.deps.runtime.stop('update');
    check();
    this.current = 'drained';
    this.deps.log?.('drained for update install');
  }

  /**
   * The restart did not happen after all: bring everything back – only before the commit, and once. B-080: a paused runtime
   * hears the cancel and answers the install record it kept; a drained one starts again and answers it at its start.
   */
  private rollback(): boolean {
    const held = this.current;
    if (held !== 'paused' && held !== 'drained') return false;
    this.current = 'active';
    if (held === 'drained') this.deps.runtime.start();
    else void this.deps.runtime.prepareRestart(true).catch(() => {});
    this.deps.log?.('update install cancelled; resumed');
    return true;
  }
}

/** 19.11.2026 (host op app.update – system.update {device}): this PC's Update button, pressed from another of the owner's PCs; E4: what its updater said. */
export async function updateFromElsewhere(updates: DesktopUpdates | null | undefined, log: (line: string) => void): Promise<UpdateAnswer> {
  if (!updates) throw new WorkforceError('unavailable', 'The updater on this PC is not ready yet.');
  const { status, version, availableVersion, message, automaticInstall, needsPassword } = await updates.updateNow();
  log(`update from another PC: ${status}${availableVersion ? ` ${availableVersion}` : ''}`);
  // A .deb waits for its password at this PC: the other one hears "installs it by hand there".
  const waits = needsPassword && (status === 'available' || status === 'downloading' || status === 'downloaded');
  return { ok: true, status: waits ? 'available' : status, version, automaticInstall: waits ? false : automaticInstall, ...(availableVersion ? { availableVersion } : {}), ...(message ? { message } : {}) };
}
