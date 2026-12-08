// Repair never runs an installer. The owner chooses a release; we open only the official GitHub download.
// Owns: The public release feed and safe desktop download destinations.
import { installedFromDeb } from '../../host/package-format.ts';
import { downloadName, RELEASE_REPOSITORY, RELEASE_URL } from '../../shared/model/autark-releases.ts';
import type { RepairReleases } from '../../shared/model/repair.ts';
import { WorkforceError } from '../../shared/errors.ts';

const PAGE_SIZE = 8;
const VERSION = /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-[a-zA-Z0-9][a-zA-Z0-9.-]{0,40})?$/;

export function repairReleaseUrl(version: string | null, asset: boolean, platform: string = process.platform, arch: string = process.arch, deb = installedFromDeb(platform)): string {
  if (version === null && !asset) return RELEASE_URL;
  if (typeof version !== 'string' || !VERSION.test(version)) throw new WorkforceError('bad_request', 'Choose an Autark version.');
  const name = asset ? downloadName(platform, arch, deb) : null;
  return name ? `${RELEASE_URL}/download/v${version}/${name}` : `${RELEASE_URL}/tag/v${version}`;
}

export async function listRepairReleases(page: number, signal?: AbortSignal, fetcher = fetch, platform: string = process.platform, arch: string = process.arch, deb = installedFromDeb(platform)): Promise<RepairReleases> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new WorkforceError('bad_request', 'Choose a release list page.');
  const name = downloadName(platform, arch, deb);
  try {
    const timeout = AbortSignal.timeout(8000);
    const response = await fetcher(`https://api.github.com/repos/${RELEASE_REPOSITORY}/releases?per_page=${PAGE_SIZE}&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json' }, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error('GitHub unavailable');
    const data: unknown = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid release list');
    return {
      versions: data.flatMap((item: { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown } | null) => {
        if (!item || item.draft || typeof item.tag_name !== 'string' || !item.tag_name.startsWith('v')) return [];
        const version = item.tag_name.slice(1);
        if (!VERSION.test(version)) return [];
        return [{
          version, prerelease: item.prerelease === true,
          downloadable: !!name && Array.isArray(item.assets) && item.assets.some(a => a?.name === name && a.state !== 'new'),
        }];
      }),
      more: page < 1000 && /rel="next"/.test(response.headers.get('link') ?? ''),
    };
  } catch {
    throw new WorkforceError('unavailable', 'Could not load versions. Try again or open GitHub releases.');
  }
}
