// A Linux .deb install updates itself behind the system's password prompt (pkexec). electron-updater downloads the new
// package and checks its sha512; its own install step (DebUpdater) is not used: it hands root a shell command line with
// an escaped path (`pkexec /bin/bash -c '…'`), installs the file in ~/.cache that any program of this person can swap
// after the check, blocks the main process while the prompt waits, comes back through app.relaunch() (no new privileges:
// app-relaunch.ts) and mends a failed dpkg with `apt-get install -f -y`, which may remove packages.
// Here pkexec runs the .deb's root script /usr/lib/autark/update (resources/linux/autark-update) with the version as its
// argument; the package's bytes arrive on stdin, so root opens no path a user names. Any program of the person could start
// that script with any version and any bytes, so root trusts neither: it fetches that version's latest-linux.yml from the
// published GitHub release itself, writes exactly the size written there into a new folder only root can write, checks
// that copy against the sha512 written there and installs that same copy – only a version newer than the installed one.
// Nothing a user can change lies between check and install. The script then waits: the password is asked while Autark
// still works, and only after a yes does the app drain and send `install`. A closed stdin (drain failed, app gone)
// installs nothing; a started install finishes.
// The password window: the script's polkit action names it, so it reads "Autark needs your password to install its
// update: /usr/lib/autark/update 0.3.x" (pkexec fills no field but the command line).
// Where this cannot work (no setuid pkexec, no new privileges, a copy dpkg does not own, no root-owned script and action –
// a .deb older than 0.3.47) the updater stays as it is and UpdateService offers the new .deb as a download with the
// terminal command.
// Owns: running that script, its exit codes and their words, and the relaunch after it. Never: downloads, decides when to
// install (update-service.ts) or drains the app (updates-wiring.ts).

import { createReadStream, closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { spawn as spawnProcess } from '../../host/child-process.ts';
import { appStart } from '../../host/linux-screen.ts';
import { RELAUNCH_SCRIPT } from '../app-relaunch.ts';
import { installedPackageVersion } from '../linux-package.ts';
import { compareAppVersions } from '../../shared/model/devices.ts';
import { DEB_BY_HAND } from '../../shared/model/autark-releases.ts';
import { companyArg, spawnHelper, type HelperEvents, type HelperLaunch } from './install-helper.ts';
import { InstallRefused, type AuthorizedInstall, type Updater } from './updater.ts';

export const PKEXEC = '/usr/bin/pkexec';
/** Where the .deb puts resources/linux/autark-update and its polkit action (package.json build.deb.fpm). */
export const DEB_HELPER = '/usr/lib/autark/update';
export const DEB_POLICY = '/usr/share/polkit-1/actions/com.teydralab.workforce.update.policy';
const READY = 'autark-update ready';
const INSTALLED = 'autark-update installed';

type Reads = { statSync(file: string): { uid: number; mode: number }; readFileSync(file: string, encoding: 'utf8'): string };

const byHand = (why: string) => new InstallRefused(`${why} Download the update, then run in a terminal: ${DEB_BY_HAND}`, 'manual');
const redownload = () => new InstallRefused('Not installed: the downloaded file does not match this release. Click to download it again.', 'redownload');

/** The words for the script's or pkexec's exit code (126: the prompt was closed · 127: no prompt, or not allowed). */
export function refusal(code: number | null): InstallRefused {
  if (code === 126) return new InstallRefused('Update cancelled', 'retry', true);
  if (code === 127) return byHand('Not installed: no password window could open here, or the password was not accepted.');
  if (code === 12) return redownload();
  if (code === 14) return new InstallRefused('Not installed: another program is installing software right now. Try again in a few minutes.', 'retry');
  if (code === 16) return byHand('Not installed: the update could not be checked against the published release (no internet, or GitHub did not answer).');
  if (code === 17) return new InstallRefused('Not installed: this PC already has this version of Autark or a newer one. Restart Autark to use it.', 'retry');
  return byHand('Not installed: the system could not install the package.');
}

/**
 * Asks for the password and has root copy `release.file` and check it against the published release. Resolves when root
 * holds a checked copy and waits; rejects with InstallRefused.
 */
export function authorizeDebInstall(release: { file: string; version: string }, spawn: typeof spawnProcess = spawnProcess, log?: (line: string) => void): Promise<AuthorizedInstall> {
  const { file, version } = release;
  return new Promise((resolve, reject) => {
    let fd: number | undefined;
    let size: number;
    try {
      fd = openSync(file, 'r');
      size = fstatSync(fd).size;
    } catch {
      if (fd !== undefined) closeSync(fd);
      reject(redownload());
      return;
    }
    if (size === 0) { closeSync(fd); reject(redownload()); return; }
    const source = createReadStream(file, { fd, end: size - 1 }); // the open file, not whatever the name means later
    const child = spawn(PKEXEC, ['--disable-internal-agent', DEB_HELPER, version], { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] });
    let said = '';
    let errors = '';
    let over: { code: number | null } | undefined;
    let ended: (() => void) | undefined;
    const finish = (code: number | null) => {
      if (over) return;
      over = { code };
      source.destroy();
      if (code !== 0) log?.(`update package install ended with ${code ?? 'a signal'}${errors.trim() ? `: ${errors.trim().slice(-600)}` : ''}`);
      reject(refusal(code === 0 ? null : code)); // no-op once resolved
      ended?.();
    };
    child.stdin!.on('error', () => {}); // root left early (cancelled prompt, no release, wrong checksum): its exit code says why
    child.stderr!.on('data', (chunk) => { errors = (errors + String(chunk)).slice(-4000); });
    child.stdout!.on('data', (chunk) => {
      said += String(chunk);
      if (!said.includes(READY)) return;
      resolve({
        run: () => new Promise<void>((done, fail) => {
          const settle = () => (over?.code === 0 && said.includes(INSTALLED) ? done() : fail(refusal(over?.code || null)));
          if (over) { settle(); return; }
          ended = settle;
          child.stdin!.end('install\n');
        }),
        abort: () => { child.stdin!.end(); },
      });
    });
    child.on('error', () => finish(127)); // pkexec is gone
    child.on('close', finish);
    source.on('error', () => child.stdin!.end()); // a short copy fails the checksum
    source.pipe(child.stdin!, { end: false });
  });
}

/**
 * Whether this PC can do it: a setuid-root pkexec, the root-owned script and its polkit action (a .deb of 0.3.47 or newer),
 * a process that may use pkexec, and dpkg owning the running program.
 */
export function canInstallDeb(exe: string, fs: Reads = { statSync, readFileSync }): boolean {
  try {
    const pkexec = fs.statSync(PKEXEC);
    if (pkexec.uid !== 0 || (pkexec.mode & 0o4000) === 0) return false;
    if (fs.statSync(DEB_HELPER).uid !== 0 || fs.statSync(DEB_POLICY).uid !== 0) return false;
    if (!/^NoNewPrivs:\s*0$/m.test(fs.readFileSync('/proc/self/status', 'utf8'))) return false;
    return fs.readFileSync('/var/lib/dpkg/info/autark.list', 'utf8').split('\n').includes(exe);
  } catch {
    return false;
  }
}

export interface DebUpdateDeps {
  pid: number;
  exe: string;
  args?: readonly string[];
  /** The version dpkg has installed now, if any. */
  installedVersion(): string | undefined;
  /** install-helper.ts spawnHelper, bound to the logs folder. */
  spawnHelper(launch: HelperLaunch, events: HelperEvents): void;
  quit(launch: HelperLaunch): void;
  log?(line: string): void;
  spawn?: typeof spawnProcess;
}

/** The downloaded file electron-updater 6.8.9 checked. Not `installerPath`: DebUpdater escapes that one for a shell. */
interface Downloaded {
  downloadedUpdateHelper?: { file?: string | null; clear?(): Promise<void> } | null;
}

/** Gives a .deb install's updater the install above in place of the library's own. */
export function debSelfUpdate(updater: Updater, deps: DebUpdateDeps): void {
  updater.authorizeInstall = async (version) => {
    const installed = deps.installedVersion();
    // Installed meanwhile (another company of this PC, a terminal): only the restart is left.
    if (version && installed && compareAppVersions(installed, version) >= 0) return { run: async () => {}, abort: () => {} };
    const helper = (updater as Updater & Downloaded).downloadedUpdateHelper;
    try {
      const file = helper?.file;
      if (!file || !version) throw redownload();
      return await authorizeDebInstall({ file, version }, deps.spawn, deps.log);
    } catch (error) {
      if (error instanceof InstallRefused && error.next === 'redownload') await helper?.clear?.().catch(() => {});
      throw error;
    }
  };
  // The package is installed by now: a shell of our own waits for this process and starts the new program.
  updater.quitAndInstall = () => {
    const company = companyArg(deps.args);
    const launch: HelperLaunch = {
      command: '/bin/sh',
      args: ['-c', RELAUNCH_SCRIPT, 'autark-relaunch', String(deps.pid), ...appStart(deps.exe, ['--updated', ...(company ? [company] : [])], 'linux').flat()],
      env: {},
      cwd: '/',
      verbatim: false,
      handoff: false,
    };
    // A helper that does not start leaves the app running: the service's watchdog takes the work back and a click retries.
    const failed = () => deps.log?.('the restart helper did not start');
    try { deps.spawnHelper(launch, { started: () => deps.quit(launch), failed, ended: () => {} }); } catch { failed(); }
  };
}

/** The packaged .deb app's own: its process, program and logs folder. Where this PC cannot do it, the updater stays as it is. */
export function useDebSelfUpdate(updater: Updater, app: { logs: string; args?: readonly string[]; quit(launch: HelperLaunch): void; log?(line: string): void }): void {
  if (!canInstallDeb(process.execPath)) {
    app.log?.('this .deb install cannot install packages itself; a new version is offered as a download');
    return;
  }
  debSelfUpdate(updater, {
    pid: process.pid,
    exe: process.execPath,
    get args() { return app.args; }, // the company whose click it was is known only then
    installedVersion: () => installedPackageVersion(),
    spawnHelper: (launch, events) => spawnHelper(launch, app.logs, events),
    quit: app.quit,
    log: app.log,
  });
}
