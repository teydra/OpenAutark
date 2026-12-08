// How this Linux app was installed. electron-builder writes `resources/package-type` into a .deb only (the AppImage is
// packed before that file exists), and electron-updater reads the same file. A .deb install belongs to the system's
// package manager: a new version goes through it, behind the system password (main/updates/deb-self-update.ts).
// Owns: that answer. Never: installs or updates anything.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export function installedFromDeb(platform: string = process.platform, execPath: string = process.execPath): boolean {
  if (platform !== 'linux') return false;
  try {
    return readFileSync(path.join(path.dirname(execPath), 'resources', 'package-type'), 'utf8').trim() === 'deb';
  } catch {
    return false; // an AppImage or an unpacked folder carries no marker
  }
}
