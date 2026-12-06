// The one public desktop release repository and its stable artifact names.
// Owns: The release repository and desktop asset names.
export const RELEASE_REPOSITORY = 'teydra/OpenAutark';
export const RELEASE_URL = `https://github.com/${RELEASE_REPOSITORY}/releases`;

export function downloadName(platform: string, arch: string): string | null {
  if (platform === 'win32' && arch === 'x64') return 'autark-windows-x64.exe';
  if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) return 'autark-mac-universal.dmg';
  if (platform === 'linux' && arch === 'x64') return 'autark-linux-x64.AppImage';
  return null;
}
