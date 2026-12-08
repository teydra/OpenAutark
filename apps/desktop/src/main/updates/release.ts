// GitHub release locations used by electron-updater and manual download.
// Owns: The latest desktop download URL.
import { downloadName, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export { downloadName, RELEASE_REPOSITORY, RELEASE_URL } from '../../shared/model/autark-releases.ts';

export function downloadURL(platform: string, arch: string, deb = false): string | null {
  const name = downloadName(platform, arch, deb);
  return name ? `${RELEASE_URL}/latest/download/${name}` : null;
}
