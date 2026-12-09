// The one public desktop release repository and its stable artifact names.
// Owns: The release repository and desktop asset names.
export const RELEASE_REPOSITORY = 'teydra/OpenAutark';
export const RELEASE_URL = `https://github.com/${RELEASE_REPOSITORY}/releases`;

/**
 * Installs a downloaded .deb by hand: Ubuntu's App Center calls a newer file of an installed package "Installed" and does
 * nothing. The newest download, because a browser saves a second one as `autark-linux-x64 (1).deb`.
 */
export const DEB_BY_HAND = 'sudo apt install "$(ls -t ~/Downloads/autark-linux-x64*.deb | head -n1)"';

/** `deb`: this Linux install came from the .deb package, so its next version is a .deb too. */
export function downloadName(platform: string, arch: string, deb = false): string | null {
  if (platform === 'win32' && arch === 'x64') return 'autark-windows-x64.exe';
  if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) return 'autark-mac-universal.dmg';
  if (platform === 'linux' && arch === 'x64') return deb ? 'autark-linux-x64.deb' : 'autark-linux-x64.AppImage';
  return null;
}
