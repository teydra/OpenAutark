// Owns: where the stable file links lead on openautark.com. /get/<id> is a 302 to the reviewed file in its own GitHub
// release; the checksums are a file of this site, because the release does not carry them. Cloudflare reads both from
// dist/_redirects and dist/_headers and answers them itself, before the Worker (worker/wrangler.jsonc).
// Never: GitHub's "latest". The release map names one version per file, so a new tag changes nothing here by itself.
import map from '../worker/release-map.mjs';
import { release, downloads, legacyFileLinks } from './config.mjs';

/** The checksums file, below the site's address. */
export const SUMS_PATH = 'download/SHA256SUMS.txt';
/** One "<sha>  <name>" line per file, in the order of release-sums.json. */
export const sumsText = (sums) => Object.entries(sums).map(([name, sha]) => `${sha}  ${name}\n`).join('');

/** The GitHub release of a map entry: its key starts with the version folder, which is also the tag. */
export function releaseTag({ key }) {
  const tag = /^(v\d+\.\d+\.\d+)\//.exec(key)?.[1];
  if (!tag) throw new Error(`No release version at the start of the key: ${key}`);
  return tag;
}
export const githubFile = (entry) => `${release.repoUrl}/releases/download/${releaseTag(entry)}/${entry.name}`;

/** Every stable file link with its destination: [{ from: '/get/windows', to: 'https://github.com/…' }, …]. */
export function fileRoutes(plan = map, base = '/') {
  const sums = `${base}${SUMS_PATH}`;
  const ids = Object.keys(plan).filter((id) => id !== 'checksums');
  // A button without a file behind it would lead back to a page: stop the build instead.
  for (const { id } of downloads) if (!Object.hasOwn(plan, id)) throw new Error(`No file in the release map for the download ${id}`);
  return [
    ...ids.map((id) => ({ from: `${base}get/${id}`, to: githubFile(plan[id]) })),
    { from: `${base}get/checksums`, to: sums },
    ...legacyFileLinks.map(({ path }) => ({ from: `${base}${path}`, to: sums })),
  ];
}

/** dist/_redirects. 302, so nobody keeps the file of an old release; each link with and without the slash at its end. */
export const redirectsFile = (plan, base) => fileRoutes(plan, base).flatMap(({ from, to }) => [`${from} ${to} 302`, `${from}/ ${to} 302`]).join('\n') + '\n';

/** dist/_headers: the checksums stay a file to save, as before, and out of search. */
export const headersFile = (base = '/') => `${base}${SUMS_PATH}\n  Content-Disposition: attachment; filename="SHA256SUMS.txt"\n  X-Robots-Tag: noindex\n`;
