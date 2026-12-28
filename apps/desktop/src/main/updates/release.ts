// GitHub release locations used by electron-updater and manual download.
// Owns: The desktop download URL: the latest official version, or the one beta or Mac version that was found.
import { downloadName, isBeta, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export { downloadName, RELEASE_REPOSITORY, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export function downloadURL(platform: string, arch: string, deb = false, version?: string): string | null {
  const name = downloadName(platform, arch, deb, version);
  // A name with the version in it exists in that release only, also once a newer one is the latest.
  return name ? `${RELEASE_URL}/${isBeta(version) || platform === 'darwin' ? `download/v${version}` : 'latest/download'}/${name}` : null;
}
