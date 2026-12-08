// Chromium's sandbox needs unprivileged user namespaces. Ubuntu 23.10+ allows them only to programs an AppArmor profile
// names, and the AppImage's AppRun starts Autark with --no-sandbox when it may not have one. This says whether this start
// runs without the sandbox and, where an AppArmor profile for the AppImage's path is the cure, the one command for it.
// The profile line is the same one scripts/install-linux.sh writes (a test holds the two together). Measured on Ubuntu
// 24.04.5 (task 25.1.56): attached to the AppImage file, it also covers AppRun and every process from the /tmp mount.
// Owns: that answer, the profile line and the command. Never: runs anything, writes anything, or touches the system-wide
// userns switch.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { installedFromDeb } from './package-format.ts';

/** Present only when the app runs without the sandbox; `fix`: the command for one terminal, where we know one. */
export interface SandboxOff {
  fix?: string;
}

export interface SandboxDeps {
  platform: string;
  packaged: boolean;
  noSandbox: boolean; // the app process's --no-sandbox switch
  appImage: string | undefined; // $APPIMAGE
  uid: number | undefined;
  /** Whether this system keeps user namespaces to named programs and can name one (AppArmor 4). */
  restricted: () => boolean;
  realpath: (file: string) => string;
  deb: () => boolean;
}

export function usernsRestricted(read = (file: string) => readFileSync(file, 'utf8'), exists: (file: string) => boolean = existsSync): boolean {
  try {
    return read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').trim() === '1' && exists('/etc/apparmor.d/abi/4.0');
  } catch {
    return false; // no such switch: not an Ubuntu-like system
  }
}

/** One profile per person: after the file moved, the same command replaces it instead of adding another. */
export const sandboxProfileName = (uid: number) => `autark-appimage-${uid}`;
export const sandboxProfileFile = (uid: number) => `/etc/apparmor.d/${sandboxProfileName(uid)}`;

/** The profile, in one line. null: a path that cannot be written into one (not absolute, or with control characters). */
export function sandboxProfile(appImage: string, uid: number): string | null {
  // eslint-disable-next-line no-control-regex
  if (!appImage.startsWith('/') || /[\u0000-\u001f\u007f]/.test(appImage)) return null;
  // AppArmor reads these as pattern or quoting characters, also inside quotes; escaping `{` also stops `@{VAR}`.
  const literal = appImage.replace(/[\\"*?[\]{}^]/g, '\\$&');
  return `abi <abi/4.0>, profile ${sandboxProfileName(uid)} "${literal}" flags=(unconfined) { userns, }`;
}

const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** The one command: it shows what it writes, downloads nothing, and only `tee` and the profile loader run as root. */
export function sandboxFixCommand(appImage: string, uid: number): string | null {
  const profile = sandboxProfile(appImage, uid);
  if (!profile) return null;
  const file = sandboxProfileFile(uid);
  return `printf '%s\\n' ${shellQuote(profile)} | sudo tee ${file} >/dev/null && sudo apparmor_parser -r ${file}`;
}

export function sandboxOff(deps: SandboxDeps): SandboxOff | undefined {
  if (deps.platform !== 'linux' || !deps.packaged || !deps.noSandbox) return undefined;
  // The .deb brings its own profile, and a profile for a root start or an unpacked folder would change nothing.
  if (!deps.appImage || !deps.uid || deps.deb() || !deps.restricted()) return {};
  let file: string;
  try {
    file = deps.realpath(deps.appImage); // AppArmor matches the path behind any link
  } catch {
    return {};
  }
  const fix = sandboxFixCommand(file, deps.uid);
  return fix ? { fix } : {};
}

export function thisSandbox(packaged: boolean, noSandbox: boolean): SandboxOff | undefined {
  return sandboxOff({
    platform: process.platform, packaged, noSandbox, appImage: process.env.APPIMAGE, uid: process.getuid?.(),
    restricted: usernsRestricted, realpath: file => realpathSync(file), deb: () => installedFromDeb(),
  });
}
