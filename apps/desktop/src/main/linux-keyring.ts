// The Linux system keyring at start (3.1.81). Chromium picks its key store from the desktop's name and, on a desktop it does
// not know, takes its fixed built-in key – which Autark refuses, so the keyring page stood there at every start (Sara on
// Mint 22.2: only --password-store=gnome-libsecret opened Autark). Owns: adding that switch before 'ready'.
// Never: overrides a --password-store the person gave, or reads key material.

/**
 * The --password-store to add; undefined leaves Chromium's choice. Outside KDE (which has KWallet) the Secret Service is
 * the only store Autark accepts: GNOME-like desktops get it anyway, unknown ones would get the refused fixed key.
 */
export function addedPasswordStore(platform: string, env: Record<string, string | undefined>, chosen: boolean): 'gnome-libsecret' | undefined {
  if (platform !== 'linux' || chosen) return undefined;
  const kde = /(^|:)KDE(:|$)/i.test(env.XDG_CURRENT_DESKTOP ?? '') || /^(kde|plasma|kubuntu)/i.test(env.DESKTOP_SESSION ?? '') || !!env.KDE_FULL_SESSION;
  return kde ? undefined : 'gnome-libsecret';
}
