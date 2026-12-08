// A Linux .deb install updates itself behind the system's password prompt (pkexec). electron-updater downloads the new
// package and checks its sha512; its own install step (DebUpdater) is not used: it hands root a shell command line with
// an escaped path (`pkexec /bin/bash -c '…'`), installs the file in ~/.cache that any program of this person can swap
// after the check, blocks the main process while the prompt waits, comes back through app.relaunch() (no new privileges:
// app-relaunch.ts) and mends a failed dpkg with `apt-get install -f -y`, which may remove packages.
// Here pkexec runs the fixed script below with two values as arguments, the size and the release's sha512; the package's
// bytes arrive on stdin, so root opens no path a user names. Root writes them into a new folder only root can write,
// checks that copy against the checksum and installs that same copy: nothing a user can change lies between check and
// install. The script then waits: the password is asked while Autark still works, and only after a yes does the app drain
// and send `install`. A closed stdin (drain failed, app gone) installs nothing; a started install finishes.
// The checksum is the one in the release's latest-linux.yml: it guards the download and the file on this PC, not a
// release someone else published.
// Where this cannot work (no setuid pkexec, no new privileges, a copy dpkg does not own) the updater stays as it is and
// UpdateService offers the new .deb as a download with the terminal command.
// Owns: that script, its exit codes and their words, and the relaunch after it. Never: downloads, decides when to install
// (update-service.ts) or drains the app (updates-wiring.ts).

import { createReadStream, closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { spawn as spawnProcess } from '../../host/child-process.ts';
import { RELAUNCH_SCRIPT } from '../app-relaunch.ts';
import { installedPackageVersion } from '../linux-package.ts';
import { compareAppVersions } from '../../shared/model/devices.ts';
import { DEB_BY_HAND } from '../../shared/model/autark-releases.ts';
import { companyArg, spawnHelper, type HelperEvents, type HelperLaunch } from './install-helper.ts';
import { InstallRefused, type AuthorizedInstall, type Updater } from './update-service.ts';

export const PKEXEC = '/usr/bin/pkexec';
const READY = 'autark-update ready';
const INSTALLED = 'autark-update installed';

/**
 * Run as root: `pkexec /bin/sh -c SCRIPT autark-update <size> <sha512 hex>`, the package on stdin (pkexec sets its own
 * PATH). Exit codes: 10 bad values · 11 the copy failed · 12 checksum differs · 13 not Autark's package · 14 dpkg busy ·
 * 15 apt failed. `head -c` takes exactly the package, so the `install` line that follows stays for `read`.
 * The password window quotes the first 38 characters of the command line: `/bin/sh -c ` and the 27 of the first line,
 * which is therefore what the person reads there.
 */
export const DEB_INSTALL_SCRIPT = `# Install the Autark update
export LC_ALL=C
umask 022
size=$1 want=$2
case $size in ''|*[!0-9]*) exit 10 ;; esac
[ \${#want} = 128 ] || exit 10
dir=$(mktemp -d /var/tmp/autark-update.XXXXXXXX) || exit 11
trap 'rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT PIPE TERM
chmod 755 "$dir" || exit 11
head -c "$size" >"$dir/autark.deb" || exit 11
sum=$(sha512sum <"$dir/autark.deb") || exit 11
[ "\${sum%% *}" = "$want" ] || exit 12
[ "$(dpkg-deb -f "$dir/autark.deb" Package)" = autark ] || exit 13
echo '${READY}'
IFS= read -r go || exit 0
[ "$go" = install ] || exit 0
trap '' HUP INT PIPE TERM
if DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=60 install -y --no-remove "$dir/autark.deb" </dev/null >"$dir/apt.log" 2>&1; then
  echo '${INSTALLED}'
  exit 0
fi
tail -n 20 "$dir/apt.log" >&2
grep -q -e 'Could not get lock' -e 'Unable to acquire the dpkg' "$dir/apt.log" && exit 14
exit 15
`;

const byHand = (why: string) => new InstallRefused(`${why} Download the update, then run in a terminal: ${DEB_BY_HAND}`, 'manual');
const redownload = () => new InstallRefused('Not installed: the downloaded file does not match this release. Click to download it again.', 'redownload');

/** The words for the script's or pkexec's exit code (126: the prompt was closed · 127: no prompt, or not allowed). */
export function refusal(code: number | null): InstallRefused {
  if (code === 126) return new InstallRefused('Not installed: the password window was closed. Click to try again.', 'retry', true);
  if (code === 127) return byHand('Not installed: no password window could open here, or the password was not accepted.');
  if (code === 12) return redownload();
  if (code === 14) return new InstallRefused('Not installed: another program is installing software right now. Try again in a few minutes.', 'retry');
  return byHand('Not installed: the system could not install the package.');
}

/**
 * Asks for the password and has root copy and check `file`. Resolves when root holds a checked copy and waits; rejects
 * with InstallRefused. `sha512` is the release's, as latest-linux.yml writes it (base64).
 */
export function authorizeDebInstall(file: string, sha512: string, spawn: typeof spawnProcess = spawnProcess, log?: (line: string) => void): Promise<AuthorizedInstall> {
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
    const child = spawn(PKEXEC, ['--disable-internal-agent', '/bin/sh', '-c', DEB_INSTALL_SCRIPT, 'autark-update', String(size), want], { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] });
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
    source.pipe(child.stdin!, { end: false });
  });
}

type Reads = { statSync(file: string): { uid: number; mode: number }; readFileSync(file: string, encoding: 'utf8'): string };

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
      if (!file || !sha512) throw redownload();
      return await authorizeDebInstall(file, sha512, deps.spawn, deps.log);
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
export function useDebSelfUpdate(updater: Updater, app: { logs: string; args?: readonly string[]; quit(launch: HelperLaunch): void; log?(line: string): void }): void {
  if (!canInstallDeb(process.execPath)) {
    app.log?.('this .deb install cannot install packages itself; a new version is offered as a download');
    return;
  }
  debSelfUpdate(updater, {
    pid: process.pid,
    exe: process.execPath,
    args: app.args,
    installedVersion: () => installedPackageVersion(),
    spawnHelper: (launch, events) => spawnHelper(launch, app.logs, events),
    quit: app.quit,
    log: app.log,
  });
}
