// The keys a Chromium browser locks its saved passwords with. Linux: a row starting "v11" is locked with the key in the
// desktop's Secret Service (found with libsecret's own `secret-tool`, no second D-Bus client in Autark), "v10" with
// Chromium's fixed built-in password "peanuts" (what it uses where no keyring answers); both PBKDF2-SHA1, salt
// "saltysalt", 1 round, 16 bytes, AES-128-CBC, IV of 16 spaces. Mac: "v10", the key from the keychain item "<Browser>
// Safe Storage" (the person sees the system's Allow prompt), 1003 rounds, the same AES-128-CBC scheme.
// Windows (15.12.2026, CEO: it should come back as a normal app feature – no PIN, no master-password prompt): "v10" is
// locked with a master key Chrome keeps in `Local State` (os_crypt.encrypted_key, base64, a literal "DPAPI" prefix
// before the real blob), itself protected with Windows DPAPI for the signed-in user only – unwrapped silently, the same
// way Chrome itself and legitimate password-migration tools do it, never a PIN or master password. The key never touches
// a command line or a log: it goes to a short PowerShell script over stdin and comes back the same way. AES-256-GCM, the
// IV the 12 bytes right after "v10", the last 16 bytes the auth tag. "v20" ("app-bound": Chrome wraps the key again
// through its own elevated service) is never attempted – always locked, honestly, like a row this PC's keyring cannot
// open elsewhere.
// Owns: the key lookup and the decrypt of one value. Never: logs a key or a value, writes either anywhere, or returns
// more than the one decrypted value to its caller (the caller puts it in the catalog).

import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFile } from '../../host/child-process.ts';
import type { BrowserKind } from '../../shared/model/browser-export.ts';

export const PEANUTS = 'peanuts';
const SALT = 'saltysalt';
const IV = Buffer.alloc(16, 0x20);
const DPAPI_PREFIX = Buffer.from('DPAPI', 'latin1');

/** A value's prefix: the two unlockable ones (v10, v11) and v20 (Chrome's app-bound encryption, never unlocked here). */
export type KeyPrefix = 'v10' | 'v11' | 'v20';
/** The key for values of that prefix (undefined: not available here); `dir`: the browser's own user-data folder, for its `Local State` (Windows only). Asked only when a row needs it. */
export type KeyLookup = (browser: BrowserKind, prefix: KeyPrefix, dir?: string) => Promise<Buffer | undefined>;
/** The keys already looked up, by prefix. */
export type BrowserKeys = Partial<Record<KeyPrefix, Buffer>>;

export const deriveKey = (password: string | Buffer, platform: NodeJS.Platform): Buffer =>
  pbkdf2Sync(password, SALT, platform === 'darwin' ? 1003 : 1, 16, 'sha1');

/** The `application` attribute the browser stores its key under in the Secret Service. */
const LINUX_APPLICATION: Partial<Record<BrowserKind, string>> = { chrome: 'chrome', chromium: 'chromium', brave: 'brave', edge: 'microsoft-edge', vivaldi: 'vivaldi', opera: 'opera' };
/** The keychain item (service and account) of each browser on a Mac. */
const MAC_ITEM: Partial<Record<BrowserKind, string>> = { chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', opera: 'Opera' };

/** Runs a command, feeding `input` over stdin (never on the command line) and reading one trimmed line back; undefined on any error. */
const run = (file: string, args: string[], input?: string): Promise<string | undefined> => new Promise((resolve) => {
  const child = execFile(file, args, { timeout: 60_000, maxBuffer: 65_536 }, (error, stdout) => resolve(error ? undefined : String(stdout).trim() || undefined));
  if (input !== undefined) child.stdin?.end(input, 'utf8'); else child.stdin?.end();
});

/** The static script: reads a base64 DPAPI blob from stdin, unwraps it for the signed-in user and writes the base64 result to stdout. No secret in the script itself. */
const UNPROTECT_SCRIPT = "Add-Type -AssemblyName System.Security;$b=[Console]::In.ReadToEnd().Trim();$bytes=[Convert]::FromBase64String($b);$out=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Convert]::ToBase64String($out))";

/** Windows: the AES key Chrome keeps DPAPI-wrapped in `dir`'s `Local State`, unwrapped for this signed-in user (no PIN, no master password). Undefined when there is none, or it is not the DPAPI scheme this knows. */
async function windowsKey(dir: string): Promise<Buffer | undefined> {
  try {
    const state = JSON.parse(readFileSync(path.join(dir, 'Local State'), 'utf8')) as { os_crypt?: { encrypted_key?: string } };
    const wrapped = state.os_crypt?.encrypted_key;
    if (!wrapped) return undefined;
    const blob = Buffer.from(wrapped, 'base64');
    if (blob.length <= 5 || !blob.subarray(0, 5).equals(DPAPI_PREFIX)) return undefined;
    const payload = blob.subarray(5).toString('base64');
    const key = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', UNPROTECT_SCRIPT], payload);
    return key ? Buffer.from(key, 'base64') : undefined;
  } catch { return undefined; }
}

/** The key this PC holds for `prefix`: Linux – "v10" Chromium's fixed one, "v11" the Secret Service's; Mac – "v10" the keychain's; Windows – "v10" DPAPI's own (dir required). "v20" is never looked up. */
export const systemKeys = (platform: NodeJS.Platform = process.platform): KeyLookup => async (browser, prefix, dir) => {
  if (prefix === 'v20') return undefined;
  if (platform === 'win32') return prefix === 'v10' && dir ? windowsKey(dir) : undefined;
  if (platform === 'linux') {
    if (prefix === 'v10') return deriveKey(PEANUTS, platform);
    const application = LINUX_APPLICATION[browser];
    const password = application ? await run('secret-tool', ['lookup', 'application', application]) : undefined;
    return password ? deriveKey(password, platform) : undefined;
  }
  if (platform === 'darwin' && prefix === 'v10') {
    const item = MAC_ITEM[browser];
    const password = item ? await run('security', ['find-generic-password', '-w', '-s', `${item} Safe Storage`, '-a', item]) : undefined;
    return password ? deriveKey(password, platform) : undefined;
  }
  return undefined;
};

/** The prefix of a stored value, when it is one of ours. */
export const prefixOf = (blob: Uint8Array): KeyPrefix | undefined => {
  const prefix = Buffer.from(blob.subarray(0, 3)).toString('latin1');
  return prefix === 'v10' || prefix === 'v11' || prefix === 'v20' ? prefix : undefined;
};

const text = new TextDecoder('utf-8', { fatal: true });

/** AES-128-CBC, Chromium's POSIX scheme (Linux, Mac): the IV is always 16 spaces, the ciphertext right after the 3-byte prefix. */
function decryptPosix(bytes: Buffer, key: Buffer): string | undefined {
  if (bytes.length <= 3 || (bytes.length - 3) % 16 !== 0) return undefined;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, IV);
    return text.decode(Buffer.concat([decipher.update(bytes.subarray(3)), decipher.final()]));
  } catch { return undefined; }
}

/** AES-256-GCM, Chromium's Windows "v10" scheme: 12-byte IV right after the prefix, ciphertext, then a 16-byte auth tag. */
function decryptWindows(bytes: Buffer, key: Buffer): string | undefined {
  if (bytes.length <= 3 + 12 + 16) return undefined;
  try {
    const iv = bytes.subarray(3, 15);
    const tag = bytes.subarray(bytes.length - 16);
    const ciphertext = bytes.subarray(15, bytes.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return text.decode(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
  } catch { return undefined; }
}

/** One stored value, decrypted; undefined when its prefix is not ours (v20: always), the key is missing or wrong (padding, tag or text does not fit). */
export function decryptValue(blob: Uint8Array, keys: BrowserKeys, platform: NodeJS.Platform): string | undefined {
  const bytes = Buffer.from(blob);
  const prefix = prefixOf(bytes);
  if (!prefix || prefix === 'v20') return undefined;
  const key = keys[prefix];
  if (!key) return undefined;
  return platform === 'win32' ? decryptWindows(bytes, key) : decryptPosix(bytes, key);
}
