// Checks the public downloads without loading an installer.
//   node scripts/check_downloads.mjs                 GitHub has every file of the release map, public, with its size and SHA-256
//   node scripts/check_downloads.mjs --live [base]   the same, and what the site answers now (default https://openautark.com)
// `npm run deploy` runs the first one before it publishes: a button never leads to a file that is missing or another one.
// Only HEAD on files, never a GET: an installer is up to 300 MB.
import { pathToFileURL } from 'node:url';
import map from '../worker/release-map.mjs';
import pinned from '../worker/pinned-map.mjs';
import { release } from '../src/config.mjs';
import { fileRoutes, githubFile, releaseTag, SUMS_PATH, sumsText } from '../src/file-links.mjs';

const files = (plan) => Object.entries(plan).filter(([id]) => id !== 'checksums');

/** What is wrong with the GitHub releases behind the map, as lines; empty when every file is there as reviewed. */
export async function checkReleases({ plan = map, sums, fetch = globalThis.fetch }) {
  const wrong = [];
  const releases = new Map();
  for (const tag of new Set(files(plan).map(([, entry]) => releaseTag(entry)))) {
    const r = await fetch(`${release.api}/tags/${tag}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'openautark-website-check' } });
    // A draft answers 404 here, like a tag without a release: nobody outside can download from it.
    if (r.status !== 200) wrong.push(`${tag}: GitHub shows no public release (HTTP ${r.status})`);
    else releases.set(tag, await r.json());
  }
  for (const [id, entry] of files(plan)) {
    const found = releases.get(releaseTag(entry));
    if (!found) continue; // named above
    const asset = !found.draft && (found.assets || []).find((a) => a.name === entry.name && a.state === 'uploaded');
    if (!asset) wrong.push(`${id}: ${entry.name} is not in the release ${releaseTag(entry)}`);
    else {
      if (asset.size !== entry.bytes) wrong.push(`${id}: ${entry.name} has ${asset.size} bytes on GitHub, the release map says ${entry.bytes}`);
      if (!sums[entry.name] || asset.digest !== `sha256:${sums[entry.name]}`) wrong.push(`${id}: ${entry.name} has another SHA-256 on GitHub (${asset.digest || 'none given'}) than release-sums.json`);
    }
  }
  return wrong;
}

/** What is wrong with the links of a running site, as lines. */
export async function checkLive({ base, plan = map, pins = pinned, sums, fetch = globalThis.fetch }) {
  const wrong = [];
  const head = (url, redirect) => fetch(url, { method: 'HEAD', redirect });
  for (const { from, to } of fileRoutes(plan)) for (const path of [from, `${from}/`]) {
    const r = await head(base + path, 'manual');
    const target = new URL(r.headers.get('location') || '', base).href;
    const want = new URL(to, base).href;
    if (r.status !== 302 || target !== want) wrong.push(`${path}: HTTP ${r.status} to ${target}, not 302 to ${want}`);
  }
  for (const [id, entry] of files(plan)) {
    const r = await head(githubFile(entry), 'follow');
    const name = /filename="?([^";]+)"?/.exec(r.headers.get('content-disposition') || '')?.[1];
    if (r.status !== 200 || Number(r.headers.get('content-length')) !== entry.bytes || name !== entry.name) wrong.push(`${id}: GitHub answers HTTP ${r.status}, ${r.headers.get('content-length')} bytes, file name ${name}`);
  }
  const text = await fetch(`${base}/${SUMS_PATH}`); // 1 KB, the one file that is read
  if (text.status !== 200 || (await text.text()) !== sumsText(sums)) wrong.push(`/${SUMS_PATH}: HTTP ${text.status}, not the text of release-sums.json`);
  // The Microsoft Store takes these: 200 from the site itself, no redirect.
  for (const [id, versions] of Object.entries(pins)) for (const [version, { bytes }] of Object.entries(versions)) {
    const r = await head(`${base}/get/${id}/v${version}`, 'manual');
    if (r.status !== 200 || Number(r.headers.get('content-length')) !== bytes || !/immutable/.test(r.headers.get('cache-control') || '')) wrong.push(`/get/${id}/v${version}: HTTP ${r.status}, ${r.headers.get('content-length')} bytes, not 200 with ${bytes}`);
  }
  const feed = await head(`${base}/model-priors.json`, 'manual');
  if (feed.status !== 200) wrong.push(`/model-priors.json: HTTP ${feed.status}`);
  return wrong;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { default: sums } = await import('../src/data/release-sums.json', { with: { type: 'json' } });
  const at = process.argv.indexOf('--live');
  const base = (process.argv[at + 1] || 'https://openautark.com').replace(/\/+$/, '');
  const wrong = [...await checkReleases({ sums }), ...(at > 0 ? await checkLive({ base, sums }) : [])];
  for (const line of wrong) console.error('WRONG', line);
  console.log(wrong.length ? `${wrong.length} wrong` : `downloads ok: ${files(map).length} links, GitHub has every file as reviewed${at > 0 ? `, ${base} leads there` : ''}`);
  process.exitCode = wrong.length ? 1 : 0;
}
