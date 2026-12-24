// How the person device key is sealed on disk (My ID, 23.12.2026). The key lies at the root, beside all companies, and any
// company's process may have to speak for it. Electron's safeStorage does not fit there on Windows: its own key lies in the
// data folder of one company, so the next process could not open what the first one sealed, and deleting that company would
// take the person's key along. So on Windows the system itself seals it for the signed-in user (DPAPI, what safeStorage rests
// on too), through PowerShell over stdin, as runtime/secrets/browser-keys.ts opens a browser's key. A Mac's keychain and
// Linux' keyring know Autark by its name, whichever company runs, so there the host seals as it does for a device key.
// Owns: sealing and opening one short text. Never: a key on a command line, in an error or in a log.

import path from 'node:path';
import { execFile } from '../../host/child-process.ts';
import type { Host } from '../host.ts';

export interface Seal {
  /** The way it seals; what was sealed another way cannot be opened by it. */
  id: string;
  seal(plain: string): Promise<Uint8Array>;
  /** Fails when it cannot be opened here, now or ever. */
  open(sealed: Uint8Array): Promise<string>;
}

const script = (way: 'Protect' | 'Unprotect'): string => [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Security',
  '$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  `$out=[Security.Cryptography.ProtectedData]::${way}($in,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)`,
  '[Console]::Out.Write([Convert]::ToBase64String($out))',
].join(';');

function dpapi(way: 'Protect' | 'Unprotect', input: Uint8Array): Promise<Buffer> {
  const file = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'); // never a PATH lookup
  return new Promise((resolve, reject) => {
    const child = execFile(file, ['-NoProfile', '-NonInteractive', '-Command', script(way)], { timeout: 60_000, maxBuffer: 65_536 }, (error, stdout) => {
      const out = error ? '' : String(stdout).trim();
      if (out) resolve(Buffer.from(out, 'base64')); else reject(new Error(`Windows did not ${way === 'Protect' ? 'seal' : 'open'} the key.`));
    });
    child.stdin?.on('error', () => { /* it ended before it read: the callback says so */ });
    child.stdin?.end(Buffer.from(input).toString('base64'), 'utf8');
  });
}

export function sealOf(host: Pick<Host, 'kind' | 'encrypt' | 'decrypt'>, platform: NodeJS.Platform = process.platform): Seal {
  if (platform !== 'win32') return { id: host.kind, seal: (plain) => host.encrypt(plain), open: (sealed) => host.decrypt(sealed) };
  return {
    id: 'windows-user',
    seal: (plain) => dpapi('Protect', Buffer.from(plain, 'utf8')),
    open: async (sealed) => (await dpapi('Unprotect', sealed)).toString('utf8'),
  };
}
