// A Linux .deb install updates itself behind the system's password prompt (pkexec). electron-updater downloads the new
// package and checks its sha512; its own install step (DebUpdater) is not used: it hands root a shell command line with
// an escaped path (`pkexec /bin/bash -c '…'`), installs the file in ~/.cache that any program of this person can swap
// after the check, blocks the main process while the prompt waits, comes back through app.relaunch() (no new privileges:
// app-relaunch.ts) and mends a failed dpkg with `apt-get install -f -y`, which may remove packages.
// Here pkexec runs the fixed script resources/linux/autark-update with the version as its argument; the release's size and
// sha512 and the package's bytes arrive on stdin, so root opens no path a user names. Root writes them into a new folder
// only root can write, checks that copy against the checksum and the version and installs that same copy: nothing a user
// can change lies between check and install. The script then waits: the password is asked while Autark still works, and
// only after a yes does the app drain and send `install`. A closed stdin (drain failed, app gone) installs nothing; a
// started install finishes.
// The password window: the .deb installs the script as /usr/lib/autark/update with a polkit action for that path, so it
// reads "Autark needs your password to install its update: /usr/lib/autark/update 0.3.x" (pkexec fills no field but the
// command line). Without those two root-owned files the app's own copy runs with `/bin/sh -c`, under the generic words.
// The checksum is the one in the release's latest-linux.yml: it guards the download and the file on this PC, not a
// release someone else published.
// Where this cannot work (no setuid pkexec, no new privileges, a copy dpkg does not own) the updater stays as it is and
// UpdateService offers the new .deb as a download with the terminal command.
// Owns: running that script, its exit codes and their words, and the relaunch after it. Never: downloads, decides when to
// install (update-service.ts) or drains the app (updates-wiring.ts).

import { createReadStream, closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawn as spawnProcess } from '../../host/child-process.ts';
import { RELAUNCH_SCRIPT } from '../app-relaunch.ts';
import { installedPackageVersion } from '../linux-package.ts';
import { compareAppVersions } from '../../shared/model/devices.ts';
import { DEB_BY_HAND } from '../../shared/model/autark-releases.ts';
import { companyArg, spawnHelper, type HelperEvents, type HelperLaunch } from './install-helper.ts';
import { InstallRefused, type AuthorizedInstall, type Updater } from './update-service.ts';

export const PKEXEC = '/usr/bin/pkexec';
/** Where the .deb puts resources/linux/autark-update and its polkit action (package.json build.deb.fpm). */
export const DEB_HELPER = '/usr/lib/autark/update';
export const DEB_POLICY = '/usr/share/polkit-1/actions/com.teydralab.workforce.update.policy';
const READY = 'autark-update ready';
const INSTALLED = 'autark-update installed';

type Reads = { statSync(file: string): { uid: number; mode: number }; readFileSync(file: string, encoding: 'utf8'): string };

/** What pkexec runs: the installed helper where its polkit action is there too, else the same lines through /bin/sh. */
export function debCommand(script: string, fs: Pick<Reads, 'statSync'> = { statSync }): string[] {
  try {
    if (fs.statSync(DEB_HELPER).uid === 0 && fs.statSync(DEB_POLICY).uid === 0) return [DEB_HELPER];
  } catch { /* one of the two is not there */ }
  // `autark-update` is the script's $0; without the shebang the password window starts with "# Install the Autark update".
  return ['/bin/sh', '-c', script.replace(/^#!.*\n/, ''), 'autark-update'];
}

const byHand = (why: string) => new InstallRefused(`${why} Download the update, then run in a terminal: ${DEB_BY_HAND}`, 'manual');
const redownload = () => new InstallRefused('Not installed: the downloaded file does not match this release. Click to download it again.', 'redownload');

/** The words for the script's or pkexec's exit code (126: the prompt was closed · 127: no prompt, or not allowed). */
export function refusal(code: number | null): InstallRefused {
  if (code === 126) return new InstallRefused('Update cancelled', 'retry', true);
  if (code === 127) return byHand('Not installed: no password window could open here, or the password was not accepted.');
  if (code === 12) return redownload();
  if (code === 14) return new InstallRefused('Not installed: another program is installing software right now. Try again in a few minutes.', 'retry');
  return byHand('Not installed: the system could not install the package.');
}

/**
 * Asks for the password and has root copy and check `release.file`. Resolves when root holds a checked copy and waits;
 * rejects with InstallRefused. `sha512` is the release's, as latest-linux.yml writes it (base64); `command`: debCommand().
 */
export function authorizeDebInstall(release: { file: string; sha512: string; version: string; command: string[] }, spawn: typeof spawnProcess = spawnProcess, log?: (line: string) => void): Promise<AuthorizedInstall> {
  const { file, sha512, version, command } = release;
  return new Promise((resolve, reject) => {
    const want = Buffer.from(sha512, 'base64').toString('hex');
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
    if (want.length !== 128 || size === 0) { closeSync(fd); reject(redownload()); return; }
    const source = createReadStream(file, { fd, end: size - 1 }); // the open file, not whatever the name means later
    const child = spawn(PKEXEC, ['--disable-internal-agent', ...command, version], { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] });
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
    child.stdin!.on('error', () => {}); // root left early (cancelled prompt, wrong checksum): its exit code says why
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
    child.stdin!.write(`${size} ${want}\n`);
    source.pipe(child.stdin!, { end: false });
  });
}

/** Whether this PC can do it: a setuid-root pkexec, a process that may use it, and dpkg owning the running program. */
export function canInstallDeb(exe: string, fs: Reads = { statSync, readFileSync }): boolean {
  try {
    const pkexec = fs.statSync(PKEXEC);
    if (pkexec.uid !== 0 || (pkexec.mode & 0o4000) === 0) return false;
    if (!/^NoNewPrivs:\s*0$/m.test(fs.readFileSync('/proc/self/status', 'utf8'))) return false;
    return fs.readFileSync('/var/lib/dpkg/info/autark.list', 'utf8').split('\n').includes(exe);
  } catch {
    return false;
  }
}

export interface DebUpdateDeps {
  pid: number;
  exe: string;
  /** debCommand() – read at each click, so a package installed meanwhile counts. */
  command(): string[];
  args?: readonly string[];
  /** The version dpkg has installed now, if any. */
  installedVersion(): string | undefined;
  /** install-helper.ts spawnHelper, bound to the logs folder. */
  spawnHelper(launch: HelperLaunch, events: HelperEvents): void;
  quit(launch: HelperLaunch): void;
  log?(line: string): void;
  spawn?: typeof spawnProcess;
}

/** The downloaded file electron-updater 6.8.9 checked, and the release's sha512 it checked against. Not `installerPath`: DebUpdater escapes that one for a shell. */
interface Downloaded {
  downloadedUpdateHelper?: { file?: string | null; downloadedFileInfo?: { sha512?: string } | null; clear?(): Promise<void> } | null;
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
      const sha512 = helper?.downloadedFileInfo?.sha512;
      if (!file || !sha512 || !version) throw redownload();
      return await authorizeDebInstall({ file, sha512, version, command: deps.command() }, deps.spawn, deps.log);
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
      args: ['-c', RELAUNCH_SCRIPT, 'autark-relaunch', String(deps.pid), deps.exe, '--updated', ...(company ? [company] : [])],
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
export function useDebSelfUpdate(updater: Updater, app: { root: string; logs: string; args?: readonly string[]; quit(launch: HelperLaunch): void; log?(line: string): void }): void {
  if (!canInstallDeb(process.execPath)) {
    app.log?.('this .deb install cannot install packages itself; a new version is offered as a download');
    return;
  }
  const script = readFileSync(path.join(app.root, 'resources', 'linux', 'autark-update'), 'utf8');
  debSelfUpdate(updater, {
    command: () => debCommand(script),
    pid: process.pid,
    exe: process.execPath,
    args: app.args,
    installedVersion: () => installedPackageVersion(),
    spawnHelper: (launch, events) => spawnHelper(launch, app.logs, events),
    quit: app.quit,
    log: app.log,
  });
}
