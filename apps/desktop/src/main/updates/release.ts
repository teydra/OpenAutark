// GitHub release locations used by electron-updater and manual download.
// Owns: The desktop download URL: the latest official version, or the one beta that was found.
import { downloadName, isBeta, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export { downloadName, RELEASE_REPOSITORY, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export function downloadURL(platform: string, arch: string, deb = false, version?: string): string | null {
  const name = downloadName(platform, arch, deb);
  return name ? `${RELEASE_URL}/${isBeta(version) ? `download/v${version}` : 'latest/download'}/${name}` : null;
}
