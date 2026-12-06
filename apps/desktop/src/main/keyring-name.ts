// Preserve the original storage key for renamed profiles. A foreground signed Mac start can
// copy it to the real name. Collision or failure keeps the old identifier and the original item.
// Remove this compatibility path only once all supported profiles and restore copies use Autark.
// Owns: the startup name and marker transition. Never reads key material.

import { readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';

import { OLD_FOLDER } from '../shared/model/old-profile.ts';

export const KEYRING_MARKER = 'keyring-name';

/** The keyring name a folder carries; null when it has none or the file is not one line of a name. */
export function readMarker(dir: string): string | null {
  try {
    const name = readFileSync(path.join(dir, KEYRING_MARKER), 'utf8').trim();
    return name && name.length <= 128 && !/[\r\n]/.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** The part of Electron's app this needs. */
export interface KeyringApp {
  isPackaged: boolean;
  getName(): string;
  setName(name: string): void;
  getPath(name: 'userData'): string;
  setPath(name: 'userData', value: string): void;
  whenReady(): Promise<unknown>;
}

/** The top of main/index.ts, before anything reads safeStorage. app.setName can change the default userData, so the folder stays pinned. */
export function applyKeyringName(
  app: KeyringApp,
  platform: string = process.platform,
  copyOnMac?: () => 'copied' | 'unavailable' | 'denied',
): 'denied' | void {
  if (!app.isPackaged || platform === 'win32') return;
  const dir = app.getPath('userData');
  const name = readMarker(dir);
  const own = app.getName();
  if (!name || name === own) return;
  if (platform === 'darwin' && name === OLD_FOLDER && own === 'Autark' && copyOnMac) {
    const result = copyOnMac();
    if (result === 'denied') return 'denied'; // Do not immediately ask again via Electron.
    if (result === 'copied') {
      try {
        unlinkSync(path.join(dir, KEYRING_MARKER));
        return; // identical key bytes; neither the profile nor the original key was rewritten
      } catch {
        // The original marker is still present. Start with the original this time.
      }
    }
  }
  app.setName(name);
  app.setPath('userData', dir);
  void app.whenReady().then(() => app.setName(own));
}
