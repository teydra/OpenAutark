// The keys a Chromium browser locks its saved passwords with (owner 09.12.2026; design cut: Linux and Mac only – Windows
// goes through the guided export). Linux: a row starting "v11" is locked with the key in the desktop's Secret Service
// (found with libsecret's own `secret-tool`, no second D-Bus client in Autark – main/linux-keyring.ts only asks gdbus
// whether the keyring is open and lives in main), "v10" with Chromium's fixed built-in password "peanuts" (what it
// uses where no keyring answers). Both: PBKDF2-SHA1, salt "saltysalt", 1 round, 16 bytes, AES-128-CBC, IV of 16 spaces.
// Mac: "v10", the key from the keychain item "<Browser> Safe Storage" (the person sees the system's Allow prompt), 1003 rounds.
// Owns: the key lookup and the decrypt of one value. Never: logs a key or a value, writes either anywhere, or returns more
// than the one decrypted value to its caller (the caller puts it in the catalog).

import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { execFile } from '../../host/child-process.ts';
import type { BrowserKind } from '../../shared/model/browser-export.ts';

export const PEANUTS = 'peanuts';
const SALT = 'saltysalt';
const IV = Buffer.alloc(16, 0x20);

/** A value's prefix: "v10" or "v11". */
export type KeyPrefix = 'v10' | 'v11';
/** The key for values of that prefix (undefined: not available here). Asked only when a row needs it – the keyring is not touched for a file of "v10" rows. */
export type KeyLookup = (browser: BrowserKind, prefix: KeyPrefix) => Promise<Buffer | undefined>;
/** The keys already looked up, by prefix. */
export type BrowserKeys = Partial<Record<KeyPrefix, Buffer>>;

export const deriveKey = (password: string | Buffer, platform: NodeJS.Platform): Buffer =>
  pbkdf2Sync(password, SALT, platform === 'darwin' ? 1003 : 1, 16, 'sha1');

/** The `application` attribute the browser stores its key under in the Secret Service. */
const LINUX_APPLICATION: Record<BrowserKind, string> = {
  chrome: 'chrome', chromium: 'chromium', brave: 'brave', edge: 'microsoft-edge', vivaldi: 'vivaldi', opera: 'opera', firefox: '',
};
/** The keychain item (service and account) of each browser on a Mac. */
const MAC_ITEM: Record<BrowserKind, string> = {
  chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', opera: 'Opera', firefox: '',
};

const run = (file: string, args: string[]): Promise<string | undefined> => new Promise((resolve) => {
  execFile(file, args, { timeout: 60_000, maxBuffer: 4096 }, (error, stdout) => resolve(error ? undefined : String(stdout).replace(/\r?\n$/, '') || undefined));
});

/** The key this PC holds: Linux – "v10": Chromium's fixed one, "v11": the Secret Service's; Mac – "v10": the keychain's. */
export const systemKeys = (platform: NodeJS.Platform = process.platform): KeyLookup => async (browser, prefix) => {
  if (platform === 'linux') {
    if (prefix === 'v10') return deriveKey(PEANUTS, platform);
    const password = await run('secret-tool', ['lookup', 'application', LINUX_APPLICATION[browser]]);
    return password ? deriveKey(password, platform) : undefined;
  }
  if (platform === 'darwin' && prefix === 'v10') {
    const password = await run('security', ['find-generic-password', '-w', '-s', `${MAC_ITEM[browser]} Safe Storage`, '-a', MAC_ITEM[browser]]);
    return password ? deriveKey(password, platform) : undefined;
  }
  return undefined;
};

/** The prefix of a stored value, when it is one of ours. */
export const prefixOf = (blob: Uint8Array): KeyPrefix | undefined => {
  const prefix = Buffer.from(blob.subarray(0, 3)).toString('latin1');
  return prefix === 'v10' || prefix === 'v11' ? prefix : undefined;
};

const text = new TextDecoder('utf-8', { fatal: true });

/** One stored value, decrypted; undefined when its prefix is not ours, the key is missing or wrong (padding or text does not fit). */
export function decryptValue(blob: Uint8Array, keys: BrowserKeys): string | undefined {
  const bytes = Buffer.from(blob);
  const prefix = prefixOf(bytes);
  const key = prefix && keys[prefix];
  if (!key || bytes.length <= 3 || (bytes.length - 3) % 16 !== 0) return undefined;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, IV);
    return text.decode(Buffer.concat([decipher.update(bytes.subarray(3)), decipher.final()]));
  } catch {
    return undefined;
  }
}
