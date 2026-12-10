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

/** Decide before app.ready: Electron binds its storage service before the first normal window opens. */
export function applyKeyringName(app: KeyringApp, platform: string = process.platform): void {
  if (!app.isPackaged || platform === 'win32') return;
  const dir = app.getPath('userData');
  const name = readMarker(dir);
  const own = app.getName();
  if (!name || name === own) return;
  app.setName(name);
  app.setPath('userData', dir); // app.setName can also change the default path
  void app.whenReady().then(() => app.setName(own));
}

/** Only an original Autark marker can enter the signed Mac copy. */
export function mayCopyKeyring(app: KeyringApp, platform: string = process.platform): boolean {
  return platform === 'darwin' && app.isPackaged && app.getName() === 'Autark' &&
    readMarker(app.getPath('userData')) === OLD_FOLDER;
}

/** Called only after the signed helper confirmed an exact-byte copy. */
export function finishKeyringCopy(dir: string): boolean {
  if (readMarker(dir) !== OLD_FOLDER) return false;
  try {
    unlinkSync(path.join(dir, KEYRING_MARKER));
    return true;
  } catch {
    return false;
  }
}
