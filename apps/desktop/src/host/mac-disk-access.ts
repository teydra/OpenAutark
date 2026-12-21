// macOS Full Disk Access (2.1.90: on a friend's Mac, macOS asked "Allow Autark to access …?" for one folder after another,
// again and again). TCC, macOS's privacy guard, charges every file an agent's shell, search or engine opens to Autark, the
// process that started it. Desktop, Documents, Downloads, removable and network volumes, iCloud Drive and each other app's data
// each have their own question; the one for other apps' data lasts only until Autark quits, and an update quits it. Only Full
// Disk Access, which macOS checks first, answers all of them for good, and it stays through updates because it belongs to the
// Developer ID signature. Autark's own security mode still decides what an agent may open.
// Whether Autark has it is read without asking anyone: the TCC databases open only with Full Disk Access, and macOS never asks
// for that one. Settings › General (settings/DiskAccessRow.tsx) and the first run's last card show the answer; the row has the
// button that opens System Settings there (main/ipc.ts openSystemSettings).
// Owns: that probe and System Settings' address. Never: opens a protected user folder (that would ask), or changes the grant.

import { closeSync, openSync } from 'node:fs';
import { homedir } from 'node:os';

/** 'granted': Autark can open every file; 'missing': macOS asks per folder. */
export type DiskAccess = 'granted' | 'missing';

/** System Settings › Privacy & Security › Full Disk Access. */
export const DISK_ACCESS_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';

/** The System Settings panes the window may open, by name (main/ipc.ts takes no address from a page). */
export function systemSettingsUrl(pane: unknown): string | undefined {
  return pane === 'disk-access' ? DISK_ACCESS_SETTINGS : undefined;
}

export interface DiskAccessDeps {
  platform: NodeJS.Platform;
  home: string;
  /** Opens the file for reading and closes it again; throws the system's error. */
  open(file: string): void;
}

/** The person's own TCC database, then the PC's: both are readable only with Full Disk Access and exist on every Mac. */
export function probeFiles(home: string): string[] {
  return [`${home.replace(/\/+$/, '')}/Library/Application Support/com.apple.TCC/TCC.db`, '/Library/Application Support/com.apple.TCC/TCC.db'];
}

/** Full Disk Access on a Mac, undefined elsewhere and when neither database can tell (missing, or another error). */
export function diskAccess(deps: DiskAccessDeps): DiskAccess | undefined {
  if (deps.platform !== 'darwin') return undefined;
  for (const file of probeFiles(deps.home)) {
    try {
      deps.open(file);
      return 'granted';
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'EPERM') return 'missing'; // TCC's refusal: "Operation not permitted" (EACCES is a Unix mode, it tells nothing)
    }
  }
  return undefined;
}

const openAndClose = (file: string) => closeSync(openSync(file, 'r'));

/** SystemInfo's part: `{ diskAccess }` on a Mac, read anew each time (one open, no question); nothing elsewhere. */
export function diskAccessInfo(deps: DiskAccessDeps = { platform: process.platform, home: homedir(), open: openAndClose }): { diskAccess?: DiskAccess } {
  const state = diskAccess(deps);
  return state ? { diskAccess: state } : {};
}
