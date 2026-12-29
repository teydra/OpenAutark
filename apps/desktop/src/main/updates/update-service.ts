// Update state machine around electron-updater – event/timer driven: one re-armed check timer and one restart timer
// while a downloaded update waits for a safe point (timers.ts). Where the app cannot install by itself (macOS without
// mac-self-update.ts, a Linux .deb) apply() opens the download in the browser instead (manual-download.ts); apply() also
// retries an 'error' state. A .deb that can install itself (deb-self-update.ts) asks for the password before the drain
// and installs only on a click. A failure's text names the operation that failed (check, download, restart), and a
// failed background check while an update is offered keeps the offer; it never requests a global retry action.
// The drain names the version it installs (prepareInstall(to)), so the next start says whether it landed. A linked own
// PC on a newer version asks for one throttled check (siblingVersion); a version whose install did not land here
// (installFailed) is neither downloaded nor restarted for by itself again – a click still does.
// A check runs at start, when the window gains focus (at most once per FOCUS_GAP_MS), WAKE_DELAY_MS after a wake, when
// a linked device runs a newer version, and once every CHECK_INTERVAL_MS (with betas on BETA_INTERVAL_MS) in the background – a PC whose window nobody
// opens must still update (below the identity rebuild's version floor it stops syncing). Failed checks widen the gap on the work pace (againIn, 15 → 30 min) for the
// focus and the background retry. A failure has one path (the rejected call; the updater's 'error' event only while no
// call runs), and the log keeps only news: an update found, the first failed check of a streak and its recovery, a
// download/restart failure, the install steps, and checks a person asked for. A failed download tries again by itself with
// a growing gap, and a pressed Update (`wanted`) holds through it up to the install; on a full disk it waits for the next
// click, and only the slow background check tries again by itself. With beta() on, a check also sees GitHub prereleases
// (X.Y.Z-beta.N); turned off, a beta on its way is let go and an installed one stays until a newer official version.
// 2.1.190 (23.12.2026): checks go on while an update is ready, and one more comes right before the automatic restart: a newer
// version takes the place of the one that waits, so one restart brings the newest (auto-restart.ts).
// Owns: UpdateState, check/download/install/apply/defer, when to check.
// Never: an import of electron or electron-updater (both are injected), a relaunch before prepareInstall() drained the app.

import { PACE, againIn } from '../../shared/flow/again.ts';
import { compareAppVersions } from '../../shared/model/devices.ts';
import { isBeta } from '../../shared/model/autark-releases.ts';
import type { UpdateState } from '../../shared/model/system.ts';
import { diskFull, failureText, MESSAGES, type UpdaterCall } from './failures.ts';
import { openManualDownload } from './manual-download.ts';
import { AutoRestart } from './auto-restart.ts';
import type { GateInput } from './restart-gate.ts';
import { downloadURL } from './release.ts';
import { NamedTimers } from './timers.ts';
import type { TimerHooks } from './timers.ts';
import { InstallRefused, type AuthorizedInstall, type Updater } from './updater.ts';

type GateFacts = Omit<GateInput, 'packaged' | 'automaticInstall' | 'autoDownload' | 'deferred' | 'readyMs'>;

export interface UpdateServiceOptions extends TimerHooks {
  packaged: boolean;
  enabled: boolean; // false in test mode: never talks to GitHub
  platform: string;
  arch: string;
  version: string;
  /** A Linux .deb install (host/package-format.ts): installs only through an updater with authorizeInstall, else it is a download for the person. */
  deb?: boolean;
  autoDownload(): boolean;
  /** The person gets beta versions here (asked before every check). */
  beta(): boolean;
  /** Collects the live facts for the restart gate (renderer, idle, runtime). */
  facts(): Promise<GateFacts>;
  /** Drains the app before the installer starts; throws to abort. B-080: `to` – the version being installed (the next start answers it). */
  prepareInstall(to?: string): Promise<void>;
  /** Undoes prepareInstall when the restart does not happen after all (resume agent wakes). */
  cancelInstall?(): void;
  /** Opens the manual download in the system browser (automatic install unavailable). */
  openExternal(url: string): Promise<void> | void;
  changed(state: UpdateState): void;
  /** Operational states and safe error codes only; never updater URLs, paths or raw errors. */
  log?(line: string): void;
}

/** A linked device's newer version checks unless a check ran this recently. */
export const CHECK_THROTTLE_MS = 30_000;
/** A window that gains focus checks when the last check is this old (longer after failures: gap()). */
export const FOCUS_GAP_MS = 15 * 60_000;
/** The slow background check after a good one, window open or not. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60_000;
/** The same with beta versions on: they come several times a day, to be tried the same day. */
export const BETA_INTERVAL_MS = 60 * 60_000;
/** After a wake the check waits this long: the network comes back a few seconds after the system. */
export const WAKE_DELAY_MS = 30_000;
export const INSTALL_WATCHDOG_MS = 20_000;

/** Who started a check: a person (apply, another device's Update button – logged) or a trigger (quiet unless news). */
type CheckBy = 'person' | 'background';
/** States worth a log line when reached (checking, current and error say nothing new by themselves). */
const LOGGED_STATES: ReadonlySet<string> = new Set(['downloading', 'downloaded', 'installing']);

export class UpdateService {
  private readonly updater: Updater;
  private readonly options: UpdateServiceOptions;
  private readonly timers: NamedTimers<'check' | 'restart' | 'install'>;
  private value: UpdateState;
  private busy = false;
  private running: UpdaterCall | undefined; // the updater call in flight (names a failure: failures.ts)
  private opening = false; // a manual-download open in flight (its own guard: a check may run meanwhile)
  private pendingDownload = false;
  private deferred = false;
  private lastCheck = -Infinity;
  /** Checks that failed in a row (0 after a good one): widens the gap, keeps a streak to one log line. */
  private failures = 0;
  /** Downloads that failed in a row: each waits longer before the next try, which goes on where this one broke off. */
  private brokenDownloads = 0;
  /** Update was pressed: it holds through a failed check or download up to the install, so one click is enough. */
  private wanted = false;
  private readonly auto: AutoRestart;
  private disposed = false;
  /** F25: the version whose install did not land here (this start's notice) – a click installs it, nothing else does. */
  private failedVersion: string | undefined;
  /** F25: sibling versions that already asked for a check (one check each). */
  private readonly hinted = new Set<string>();

  constructor(updater: Updater, options: UpdateServiceOptions) {
    this.updater = updater;
    this.options = options;
    this.timers = new NamedTimers(options);
    this.value = {
      status: options.packaged && options.enabled ? 'idle' : 'development',
      version: options.version,
      percent: 0,
      automaticInstall: options.deb ? !!updater.authorizeInstall : options.platform !== 'darwin' || updater.installsItself === true, // macOS builds are ad hoc signed: self-update or manual download
      downloadURL: this.link(),
      ...(options.deb && updater.authorizeInstall ? { needsPassword: true } : {}),
    };
    this.auto = new AutoRestart({
      timers: this.timers,
      ready: () => this.value.status === 'downloaded' && !this.busy,
      input: () => this.gateInput(),
      restartAt: () => this.value.restartAt,
      announce: (restartAt) => this.emit({ restartAt }),
      stale: () => this.timers.now() - this.lastCheck >= FOCUS_GAP_MS,
      check: () => { void this.run('background'); },
      install: () => this.install(true),
      log: (line) => options.log?.(line),
    });
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.logger = null;
    for (const event of ['checking-for-update', 'update-available', 'update-not-available', 'download-progress', 'update-downloaded', 'error', 'manual-only']) {
      updater.on(event, value => this.onEvent(event, value));
    }
  }

  get state(): UpdateState { return { ...this.value }; }
  /** A pressed Update is still on its way to the install. */
  get wanting(): boolean { return this.wanted; }
  /** The version whose install did not land here (installFailed). */
  get failedHere(): string | undefined { return this.failedVersion; }
  private get active(): boolean { return !this.disposed && this.options.packaged && this.options.enabled; }

  /** Arms the first check (shortly after start); every check arms the next background one. */
  start(firstDelayMs = 3000): void { if (this.active) this.armCheck(firstDelayMs); }

  dispose(): void { this.disposed = true; this.updater.cancelDownload?.(); this.timers.clear('check'); this.timers.clear('restart'); this.timers.clear('install'); }

  /** A window gained focus: checks when the last check is at least gap() old, else nothing. */
  focused(): Promise<UpdateState> {
    return this.active && this.timers.now() - this.lastCheck >= this.gap() ? this.run('background') : Promise.resolve(this.state);
  }

  /** The system woke from sleep: the background check moves to WAKE_DELAY_MS from now (a check before it replaces it). */
  resumed(): void { if (this.active) this.armCheck(WAKE_DELAY_MS); }

  /** F25 (16.11.2026): another of the person's PCs runs `version`. Newer than this app, it asks for one check now (within
   * the check throttle) instead of at the next interval. */
  siblingVersion(version: string): void {
    if (!this.active || this.hinted.has(version) || compareAppVersions(version, this.options.version) <= 0) return;
    this.hinted.add(version);
    this.options.log?.('a linked PC runs a newer version; checking for the update');
    if (this.timers.now() - this.lastCheck >= CHECK_THROTTLE_MS) void this.run('background').catch(() => {});
  }

  /**
   * F25: this start's notice says the install of `version` did not land (e.g. Smart App Control blocked its setup). That
   * version is not downloaded or installed by itself again here, so a blocked setup cannot loop; a click still installs it.
   */
  installFailed(version: string): void {
    this.failedVersion = version;
    void this.evaluateRestart();
  }

  private automaticFor(version: string | undefined): boolean {
    return version === undefined || version !== this.failedVersion;
  }

  /** A check a person asked for (the update control's retry, another device's Update button): runs now, says its result in the log. */
  check(): Promise<UpdateState> { return this.run('person'); }

  /**
   * The beta switch changed, or the app's settings came: a beta on its way is let go when it is off now, then the check
   * runs. While a call runs, that call comes back here; before the first check nothing runs, it asks the switch itself.
   */
  async channelChanged(): Promise<UpdateState> {
    if (this.busy) return this.state;
    if (this.unwantedBeta) {
      this.wanted = false;
      this.auto.letGo();
      this.emit({ status: 'idle', availableVersion: undefined, downloadURL: this.link(), percent: 0, restartAt: undefined, message: undefined, failure: undefined, cancelled: undefined });
    }
    return this.lastCheck === -Infinity ? this.state : this.run('background');
  }

  private get unwantedBeta(): boolean { return isBeta(this.value.availableVersion) && !this.options.beta(); }

  private link(version?: string): string | undefined { return downloadURL(this.options.platform, this.options.arch, this.options.deb, version) ?? undefined; }

  private async run(by: CheckBy): Promise<UpdateState> {
    if (!this.active || this.busy || ['downloading', 'installing'].includes(this.value.status)) return this.state;
    this.busy = true;
    this.running = 'check';
    this.lastCheck = this.timers.now();
    let ok = true;
    const beta = this.options.beta();
    try { await this.look(beta); } catch (error) { ok = false; this.failed('check', error, by); } finally { this.busy = false; this.running = undefined; }
    if (ok && this.failures > 0) this.options.log?.(`update check works again after ${this.failures} failed`);
    if (ok) this.failures = 0;
    if (ok && by === 'person') this.options.log?.(`update check asked: ${this.value.status}${this.value.availableVersion ? ` ${this.value.availableVersion}` : ''}`);
    this.armCheck(this.next());
    const download = this.pendingDownload || (this.wanted && this.value.automaticInstall);
    this.pendingDownload = false;
    if (beta !== this.options.beta()) return this.channelChanged(); // switched while it checked
    if (this.value.status === 'downloaded' && !this.busy) { // still the version that was ready before: a click that came meanwhile installs it, else the restart is looked at again
      if (this.wanted) await this.install(false).catch(() => {}); else void this.evaluateRestart();
    } else if (download) await this.download();
    return this.state;
  }

  /** Asks GitHub. Its feed names a release as soon as the tag is pushed, before the files are public: then the latest official version holds. */
  private async look(beta: boolean): Promise<void> {
    this.updater.allowPrerelease = beta;
    try { await this.updater.checkForUpdates(); } catch (error) {
      if (!beta || (error as { code?: unknown } | null)?.code !== 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') throw error;
      this.updater.allowPrerelease = false;
      await this.updater.checkForUpdates();
    }
  }

  /** `clicked`: a click waits for it and hears why its install did not happen. */
  async download(clicked = false): Promise<UpdateState> {
    if (!this.active || !this.value.automaticInstall || this.busy || this.value.status !== 'available') return this.state;
    this.busy = true;
    this.running = 'download';
    this.emit({ status: 'downloading', percent: 0, message: undefined, failure: undefined });
    try { await this.updater.downloadUpdate(); this.brokenDownloads = 0; } catch (error) { this.failed('download', error); } finally { this.busy = false; this.running = undefined; }
    if (this.unwantedBeta) return this.channelChanged(); // switched off while it loaded
    if (this.state.status !== 'downloaded') return this.state;
    if (this.wanted) await this.install(false).catch((error: unknown) => { if (clicked) throw error; });
    else void this.evaluateRestart(); // 'update-downloaded' came while busy
    return this.state;
  }

  /** "Later": no automatic restart in this process (a click still installs). */
  defer(): UpdateState {
    this.deferred = true;
    this.wanted = false;
    this.timers.clear('restart');
    if (this.value.restartAt) this.emit({ restartAt: undefined });
    return this.state;
  }

  /**
   * One user action for the update control: error → check again (and carry on only when an update was already found),
   * available → download (or open the manual download where the app cannot install by itself), downloaded → install.
   * A click while it downloads, or one whose check or download breaks off, installs as soon as the file is there.
   */
  async apply(): Promise<UpdateState> {
    if (this.value.status === 'error') {
      const found = !!this.value.availableVersion;
      await this.check();
      if (!found) return this.state; // a failed check is retried as a check; the next click updates
    }
    if (this.value.status === 'available' && !this.value.automaticInstall) return this.openDownload();
    if (this.value.status === 'downloaded' && this.busy) this.wanted = true; // a check runs: its end installs, the newer version if it finds one
    else if (this.value.status === 'downloaded') await this.install(false);
    else if (this.value.availableVersion && this.value.status !== 'installing') {
      if (this.value.message === MESSAGES.diskFull && !this.busy) return this.state; // still full within this click
      this.wanted = true;
      if (this.value.status === 'error') this.armCheck(againIn(Math.max(this.failures, this.brokenDownloads), PACE.send)); // it broke again within this click
      else await this.download(true);
    }
    return this.state;
  }

  /** A click another company took before it went: looks for the update now and carries it through like apply(). */
  want(): Promise<UpdateState> {
    this.wanted = true;
    return this.run('person');
  }

  async install(automatic: boolean): Promise<void> {
    if (this.disposed) return;
    if (this.value.status !== 'downloaded') throw new Error('Download the update before restarting.');
    if (this.busy) return;
    const version = this.value.availableVersion;
    const password = !!this.value.needsPassword;
    if (automatic && password) return; // a password prompt never opens by itself
    this.busy = true;
    this.wanted = false;
    this.timers.clear('restart');
    const message = password ? `Type your password in the system window to install ${version ?? 'the update'}.` : undefined;
    this.emit({ status: 'installing', percent: 100, message, cancelled: undefined, failure: undefined, restartAt: undefined });
    let authorized: AuthorizedInstall | undefined;
    let preparing = true;
    try {
      if (password) {
        authorized = await this.updater.authorizeInstall!(version);
        this.emit({ message: undefined });
      }
      await this.options.prepareInstall(version);
      if (automatic && !(await this.auto.open())) {
        this.options.cancelInstall?.();
        this.emit({ status: 'downloaded' });
        this.auto.later();
        return;
      }
      if (this.disposed) throw new Error('The app quits.');
      preparing = false;
      await authorized?.run();
      this.startInstaller();
    } catch (error) {
      authorized?.abort();
      // An error before any installer ran (the window or the runtime was too slow) only puts the restart off, like a company's no.
      const refusal = error instanceof InstallRefused ? error : preparing && !this.disposed ? new InstallRefused(MESSAGES.restart, 'retry') : undefined;
      if (!refusal) { this.failed(undefined, error); throw new Error('Could not restart to update. Please try again.'); }
      this.refused(refusal);
      if (automatic || refusal.next === 'retry') this.auto.later();
      if (!refusal.quiet) throw new Error(refusal.message);
    } finally { this.busy = false; }
  }

  /** The install did not happen: the app takes its work back (nothing happened before the drain) and says why. */
  private refused(refusal: InstallRefused): void {
    this.options.cancelInstall?.();
    this.options.log?.(`update not installed (${refusal.next}): ${refusal.message}`);
    if (refusal.next === 'redownload') { this.emit({ status: 'error', failure: 'download', message: refusal.message }); this.armCheck(againIn(1, PACE.send)); }
    else if (refusal.next === 'manual') this.emit({ status: 'available', automaticInstall: false, needsPassword: undefined, failure: undefined, message: refusal.message });
    else this.emit({ status: 'downloaded', message: refusal.message, ...(refusal.quiet ? { cancelled: true, failure: undefined } : { failure: 'restart' }) });
  }

  /** Looks at the automatic restart again (auto-restart.ts): on every relevant event and by its own timer. */
  async evaluateRestart(): Promise<void> { if (!this.disposed) await this.auto.evaluate(); }

  /** Manual install: one browser open per click (a second click while it opens does nothing; a running check does not block it). */
  private async openDownload(): Promise<UpdateState> {
    if (this.opening) return this.state;
    this.opening = true;
    const change = await openManualDownload(this.value, url => this.options.openExternal(url)).finally(() => { this.opening = false; });
    if (change) this.emit(change);
    return this.state;
  }

  private onEvent(event: string, value: unknown): void {
    if (this.disposed) return;
    const info = (value ?? {}) as { version?: string; percent?: number };
    // A beta published without the prerelease mark is in the official feed: with the switch off it is no update.
    if (event === 'update-available' && isBeta(info.version) && !this.options.beta()) event = 'update-not-available';
    // A check while an update is ready: only a newer version takes its place.
    if (this.value.status === 'downloaded' && (event === 'update-not-available' || (event === 'update-available' && !this.newer(info.version)))) return;
    if (event === 'manual-only') this.emit({ automaticInstall: false });
    if (event === 'checking-for-update' && !this.value.availableVersion) this.emit({ status: 'checking', message: undefined, failure: undefined });
    if (event === 'update-available') {
      if (info.version !== this.value.availableVersion) this.options.log?.(`update available: ${info.version ?? 'unknown version'}`);
      this.emit({ status: 'available', message: undefined, failure: undefined, cancelled: undefined, restartAt: undefined, availableVersion: info.version, downloadURL: this.link(info.version) });
      if (this.options.autoDownload() && this.value.automaticInstall && this.automaticFor(info.version)) this.pendingDownload = true;
    }
    if (event === 'update-not-available') { this.wanted = false; this.emit({ status: 'current', availableVersion: undefined, downloadURL: this.link(), percent: 0, message: undefined, failure: undefined }); }
    if (event === 'download-progress') this.emit({ status: 'downloading', percent: Math.max(0, Math.min(100, Math.round(info.percent ?? 0))) });
    if (event === 'update-downloaded') {
      this.auto.arrived();
      this.emit({ status: 'downloaded', percent: 100, restartAt: undefined, message: undefined, failure: undefined, cancelled: undefined });
      queueMicrotask(() => { void this.evaluateRestart(); });
    }
    // The updater reports a failed call twice (this event and the rejected call): the call's rejection is the one path.
    // Only a report while no call runs (an installer that fails after quitAndInstall) comes this way.
    if (event === 'error' && !this.running) this.failed(undefined, value);
  }

  /**
   * The one error path: a rejected check or download (`call`), or a failure while none runs (the restart, an installer).
   * A failed background check is logged once per streak (the recovery in run()); everything else is logged each time.
   */
  private failed(call: UpdaterCall | undefined, error: unknown, by: CheckBy = 'background'): void {
    if (this.disposed) return;
    this.pendingDownload = false;
    const installing = this.value.status === 'installing';
    if (installing) this.deferred = true; // never loop into a second automatic attempt
    if (installing) this.updater.resetInstallAttempt?.();
    if (installing) this.options.cancelInstall?.(); // asynchronous installer errors must undo the drain too
    this.timers.clear('install');
    if (call === 'check') this.failures += 1;
    const code = (error as { code?: unknown } | null | undefined)?.code;
    const full = call === 'download' && diskFull(code);
    if (full) this.wanted = false; // its text asks for the next click
    if (call === 'download') this.brokenDownloads += 1;
    if (call === 'download') this.armCheck(full ? CHECK_INTERVAL_MS : againIn(this.brokenDownloads, this.wanted ? PACE.send : PACE.work));
    const failure = installing ? 'restart' : call ?? (this.value.status === 'downloading' ? 'download' : this.value.failure ?? 'check');
    const quiet = call === 'check' && by === 'background' && this.failures > 1;
    if (!quiet) this.options.log?.(`update ${failure} failed${typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? ` (${code})` : ''}`);
    if (call === 'check' && (this.value.status === 'available' || this.value.status === 'downloaded')) return; // the found update stays offered
    this.emit({ status: installing ? 'downloaded' : 'error', failure, restartAt: undefined, message: installing ? MESSAGES.restart : full ? MESSAGES.diskFull : failureText(call, this.value) });
  }

  private startInstaller(): void {
    // If the process survives quitAndInstall, the download stays and the action re-enables.
    this.timers.set('install', () => {
      if (this.value.status !== 'installing') return;
      this.failed(undefined, undefined);
    }, INSTALL_WATCHDOG_MS);
    this.options.log?.('update installer requested: silent, run after install');
    this.updater.quitAndInstall(true, true); // silent, relaunch afterwards (Windows/Linux: install-helper.ts, Mac: mac-self-update.ts)
  }

  /** `version` is newer than the one that is ready to install. */
  private newer(version: string | undefined): boolean {
    return version !== undefined && compareAppVersions(version, this.value.availableVersion ?? this.options.version) > 0;
  }

  private async gateInput(): Promise<Omit<GateInput, 'readyMs'>> {
    const base = {
      packaged: this.options.packaged,
      automaticInstall: this.value.automaticInstall,
      autoDownload: this.options.autoDownload(),
      deferred: this.deferred || !!this.value.needsPassword || !this.automaticFor(this.value.availableVersion), // F25: a version that failed here restarts only on a click
    };
    try {
      return { ...base, ...(await this.options.facts()) };
    } catch {
      return { ...base, rendererReady: true, idleSeconds: 0, runtimeReady: false, personBusy: false }; // no answer (a PC short of memory): the timer asks again, no window event would
    }
  }

  /** The least time between a check and a focus's check: FOCUS_GAP_MS, after failures `max(gap, againIn(failures, PACE.work))`. */
  private gap(): number { return this.failures > 0 ? Math.max(FOCUS_GAP_MS, againIn(this.failures, PACE.work)) : FOCUS_GAP_MS; }

  /** The next background check: CHECK_INTERVAL_MS after a good check (BETA_INTERVAL_MS with betas on), the widening gap after a failed one. */
  private next(): number {
    if (this.failures === 0) return this.options.beta() ? BETA_INTERVAL_MS : CHECK_INTERVAL_MS;
    return this.wanted ? againIn(this.failures, PACE.send) : this.gap(); // someone waits for a pressed Update
  }

  /** The one check timer: start, wake, background and retry all re-arm it; a check that does not run (busy, downloading) re-arms it too. */
  private armCheck(ms: number): void {
    if (this.disposed) return; // a check that ends after dispose arms nothing
    this.timers.set('check', () => { void this.run('background').finally(() => { if (!this.timers.has('check')) this.armCheck(this.next()); }); }, ms);
  }

  private emit(change: Partial<UpdateState>): void {
    const next = { ...this.value, ...change };
    if (next.status !== this.value.status && LOGGED_STATES.has(next.status)) this.options.log?.(`update state: ${next.status}`);
    for (const key of Object.keys(next) as Array<keyof UpdateState>) if (next[key] === undefined) delete next[key];
    this.value = next;
    this.options.changed(this.state);
  }
}
