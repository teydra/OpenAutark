// The Linux system keyring at start (3.1.81). Chromium picks its key store from the desktop's name and, on a desktop it does
// not know, takes its fixed built-in key – which Autark refuses, so the keyring page stood there at every start (Sara on
// Mint 22.2: only --password-store=gnome-libsecret opened Autark). Owns: adding that switch before 'ready', and asking the
// Secret Service whether the keyring stayed closed. Never: overrides a --password-store the person gave, reads key
// material, unlocks or opens a password window.

import { execFile } from '../host/child-process.ts';

/**
 * The --password-store to add; undefined leaves Chromium's choice. Outside KDE (which has KWallet) the Secret Service is
 * the only store Autark accepts: GNOME-like desktops get it anyway, unknown ones would get the refused fixed key.
 */
export function addedPasswordStore(platform: string, env: Record<string, string | undefined>, chosen: boolean): 'gnome-libsecret' | undefined {
  if (platform !== 'linux' || chosen) return undefined;
  const kde = /(^|:)KDE(:|$)/i.test(env.XDG_CURRENT_DESKTOP ?? '') || /^(kde|plasma|kubuntu)/i.test(env.DESKTOP_SESSION ?? '') || !!env.KDE_FULL_SESSION;
  return kde ? undefined : 'gnome-libsecret';
}

/** One method of org.freedesktop.secrets; the answer as gdbus prints it. */
export type SecretServiceCall = (objectPath: string, method: string, ...args: string[]) => Promise<string>;

const gdbus: SecretServiceCall = (objectPath, method, ...args) => new Promise((resolve, reject) => {
  execFile('gdbus', ['call', '--session', '--dest', 'org.freedesktop.secrets', '--object-path', objectPath, '--method', method, ...args],
    { timeout: 5_000 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
});

/**
 * Ask after Electron's keyring check came back: true only when the Secret Service itself says there is no default keyring
 * or it is still locked – the person closed the password window. Electron's synchronous check would then only open that
 * window again, twice for a missing default keyring (Mint 22.2, Electron 45.4.1). No answer (no gdbus, no service): false.
 */
export async function keyringStillClosed(call: SecretServiceCall = gdbus): Promise<boolean> {
  try {
    const alias = /objectpath '([^']+)'/.exec(await call('/org/freedesktop/secrets', 'org.freedesktop.Secret.Service.ReadAlias', 'default'))?.[1];
    if (!alias) return false;
    if (alias === '/') return true;
    return (await call(alias, 'org.freedesktop.DBus.Properties.Get', 'org.freedesktop.Secret.Collection', 'Locked')).includes('<true>');
  } catch {
    return false;
  }
}