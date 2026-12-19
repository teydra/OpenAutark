// A PC where the .deb is installed over the old terminal install (scripts/install-linux.sh, 3.1.102). That installer wrote
// ~/.local/share/applications/autark.desktop, and by the XDG rules it hides the package's entry of the same name: the app
// menu and the dock went on starting the AppImage. Whichever of the two apps runs moves the installer's entry aside once
// the package is installed and not older than itself (an older app cannot open newer data), so the same name – and a dock
// favourite with it – now means the package. The AppImage puts the entry back when it runs without such a package.
// Only a regular file that still holds exactly what the installer wrote is moved, and it is renamed, never deleted: the
// person's own or edited entry stays, and then nothing else is taken over either.
// Owns: that hand-over – the menu entry, and which program a sign-in start runs. Never: deletes a file, or touches the
// AppImage, the package or anything in /usr.

import { existsSync, lstatSync, readFileSync, renameSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installedFromDeb } from '../host/package-format.ts';
import { compareAppVersions } from '../shared/model/devices.ts';

export interface LinuxPackageDeps {
  platform: string;
  version: string; // of the running app
  appImage: string | undefined; // $APPIMAGE
  home: string;
  dataHome: string; // $XDG_DATA_HOME or ~/.local/share
  root: string; // '/'; a test: its own folder
}

export function linuxPackageDeps(version: string): LinuxPackageDeps {
  const home = os.homedir();
  return { platform: process.platform, version, appImage: process.env.APPIMAGE, home, dataHome: process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), root: '/' };
}

/** Where the terminal installer puts the AppImage. */
const installerAppImage = (home: string) => path.posix.join(home, 'Applications', 'Autark.AppImage');

/** The installer's menu entry, byte for byte (its first version wrote StartupWMClass=Autark). A test holds this to the script. */
export function installerEntry(home: string, dataHome: string, wmClass: 'autark' | 'Autark' = 'autark'): string {
  // the script's exec_quote
  const exec = installerAppImage(home).replace(/\\/g, '\\\\\\\\').replace(/["`$]/g, '\\\\$&').replace(/%/g, '%%');
  return ['[Desktop Entry]', 'Type=Application', 'Name=Autark', 'Comment=A small AI company on your own PC: agents, chats, tasks and a calm to-do list',
    `Exec="${exec}" %U`, `Icon=${path.posix.join(dataHome, 'icons', 'autark.png')}`, 'Terminal=false', 'Categories=Office;', `StartupWMClass=${wmClass}`, ''].join('\n');
}

function isInstallers(file: string, deps: LinuxPackageDeps): boolean {
  try {
    if (!lstatSync(file).isFile()) return false; // a link is the person's own arrangement
    const text = readFileSync(file, 'utf8');
    return text === installerEntry(deps.home, deps.dataHome) || text === installerEntry(deps.home, deps.dataHome, 'Autark');
  } catch {
    return false;
  }
}

/** The installed package's program when it can take over from this app: installed with its menu entry and not older. */
function readyPackage(deps: LinuxPackageDeps): string | null {
  if (deps.platform !== 'linux') return null;
  const program = path.join(deps.root, 'opt', 'Autark', 'autark');
  if (!existsSync(program) || !installedFromDeb(deps.platform, program) || !existsSync(path.join(deps.root, 'usr', 'share', 'applications', 'autark.desktop'))) return null;
  const version = installedPackageVersion(deps.root);
  return version && compareAppVersions(version, deps.version) >= 0 ? program : null;
}

/** The version of the autark package dpkg has installed (also the .deb's self-update: updates/deb-self-update.ts). */
export function installedPackageVersion(root = '/'): string | undefined {
  try {
    const status = readFileSync(path.join(root, 'var', 'lib', 'dpkg', 'status'), 'utf8');
    const record = status.split('\n\n').find(block => /^Package: autark$/m.test(block));
    return record && /^Status: \S+ ok installed$/m.test(record) ? /^Version: (\S+)$/m.exec(record)?.[1]?.replace('~', '-') : undefined;
  } catch {
    return undefined;
  }
}

const menuEntry = (deps: LinuxPackageDeps) => path.join(deps.dataHome, 'applications', 'autark.desktop');

/** The name the moved entry waits under: no menu reads a file that does not end in .desktop. */
export const ASIDE_SUFFIX = '.replaced-by-deb';

/** Moves the installer's entry aside, or back; a second call finds nothing to do. Never throws. */
export function settleMenuEntry(deps: LinuxPackageDeps): 'moved' | 'restored' | null {
  if (deps.platform !== 'linux') return null;
  const entry = menuEntry(deps), aside = entry + ASIDE_SUFFIX;
  try {
    if (readyPackage(deps)) {
      if (!isInstallers(entry, deps) || (existsSync(aside) && !isInstallers(aside, deps))) return null; // never over another file
      renameSync(entry, aside);
      return 'moved';
    }
    if (deps.appImage !== installerAppImage(deps.home) || existsSync(entry) || !isInstallers(aside, deps)) return null;
    renameSync(aside, entry);
    return 'restored';
  } catch {
    return null; // a folder that cannot be written: the menu stays as it is
  }
}

/** What a sign-in start of this AppImage runs: the package once it has the menu name to itself, else the AppImage. */
export function signInProgram(appImage: string, deps: LinuxPackageDeps): string {
  const program = readyPackage(deps);
  return program && !existsSync(menuEntry(deps)) ? program : appImage;
}
