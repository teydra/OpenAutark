// The one public desktop release repository and its stable artifact names.
// A beta is X.Y.Z-beta.N, published as a GitHub prerelease: `releases/latest` never names one, so only a person with
// preferences.betaVersions hears of it. An official X.Y.Z ranks above its betas and reaches everyone.
// Owns: The release repository and desktop asset names, what a beta is.
export const RELEASE_REPOSITORY = 'teydra/OpenAutark';
export const RELEASE_URL = `https://github.com/${RELEASE_REPOSITORY}/releases`;

export const isBeta = (version: string | undefined): boolean => !!version?.includes('-');

/** Apple devices get official versions only (owner 19.12.2026), so a Mac, an iPhone and an iPad have no beta switch. */
export const offersBetas = (platform: string): boolean => platform === 'win32' || platform === 'linux' || platform === 'android';

/**
 * Installs a downloaded .deb by hand: Ubuntu's App Center calls a newer file of an installed package "Installed" and does
 * nothing. The newest download, because a browser saves a second one as `autark-linux-x64 (1).deb`.
 */
export const DEB_BY_HAND = 'sudo apt install "$(ls -t ~/Downloads/autark-linux-x64*.deb | head -n1)"';

/**
 * `deb`: this Linux install came from the .deb package, so its next version is a .deb too. The Mac's notarized DMG has its
 * version in the name (scripts/release-publish.mjs neededFiles): without an official `version` no name is known.
 */
export function downloadName(platform: string, arch: string, deb = false, version?: string): string | null {
  if (platform === 'win32' && arch === 'x64') return 'autark-windows-x64.exe';
  if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) return version && !isBeta(version) ? `Autark-${version}-mac-universal-notarized.dmg` : null;
  if (platform === 'linux' && arch === 'x64') return deb ? 'autark-linux-x64.deb' : 'autark-linux-x64.AppImage';
  return null;
}
