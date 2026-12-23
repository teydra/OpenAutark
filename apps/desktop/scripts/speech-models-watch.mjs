// Watches for a speech model file replaced at its source – the daily run of .github/workflows/speech-models-watch.yml.
// Every download pinned in src/shared/model/local-speech-models.ts is held against what GitHub's release lists for that
// asset: its size and, where GitHub has one, its SHA-256. A replaced file fails every new install of the model, as
// Parakeet's did from 14.12.2026.
// Owns: reading the pins and GitHub's asset lists, and the verdict. A Hugging Face address of one commit cannot be
// replaced and is not asked for; any other kind of address is red until it has a check here.
// Never: downloads a model, changes a pin or any file, or prints the token.
//
//   node scripts/speech-models-watch.mjs             red when a pin differs, or when GitHub could not be read
//   node scripts/speech-models-watch.mjs --lenient   (pull requests) GitHub slow or limiting us: a warning, not red

import { fileURLToPath } from 'node:url';
import * as catalog from '../src/shared/model/local-speech-models.ts';

const RELEASE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/download\/([\w.-]+)\/([\w.-]+)$/;
const COMMIT = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//;
const MAX_PAGES = 30; // 100 assets each

class Unreadable extends Error {}

/** Every model of the catalog that is downloaded, whatever list or constant it stands in. */
export const pinnedModels = () => [...new Set(Object.values(catalog).flat().filter((entry) => entry?.download))];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One GitHub API answer; null for 404. No answer or a server error is asked for three times, a limit only once. */
async function read(url, { fetcher, headers, pause }) {
  let why = 'gave no answer';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause(attempt * 10_000);
    try {
      const response = await fetcher(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (response.status === 404) return null;
      if (response.ok) return await response.json();
      why = `answered ${response.status}`;
      if (response.status < 500) break;
    } catch (error) {
      why = `gave no answer (${error?.cause?.code ?? error?.name ?? 'unknown'})`;
    }
  }
  throw new Unreadable(`GitHub ${why}`);
}

/** The assets of one release by name; none when the release is gone. */
async function assetsOf(repository, tag, api, http) {
  const release = await read(`${api}/repos/${repository}/releases/tags/${tag}`, http);
  const assets = new Map();
  if (release === null) return assets;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await read(`${api}/repos/${repository}/releases/${release.id}/assets?per_page=100&page=${page}`, http);
    if (!Array.isArray(list)) throw new Unreadable('GitHub gave no asset list');
    for (const asset of list) assets.set(asset.name, asset);
    if (list.length < 100) return assets;
  }
  throw new Unreadable(`the release ${tag} has more than ${MAX_PAGES * 100} assets`);
}

/** `wrong`: pins the source no longer serves. `unread`: pins nobody could check this time. */
export async function compare({ models = pinnedModels(), token, api = 'https://api.github.com', fetcher = fetch, log = console.log, pause = sleep } = {}) {
  const headers = {
    accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'speech-models-watch',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const releases = new Map();
  const wrong = [];
  const unread = [];
  for (const { id, download: { url, sha256, bytes } } of models) {
    if (COMMIT.test(url)) { log(`${id}: pinned to one commit on Hugging Face, it cannot be replaced.`); continue; }
    const found = RELEASE.exec(url);
    if (!found) { wrong.push(`${id}: no check for this kind of address yet: ${url}`); continue; }
    const [, repository, tag, name] = found;
    const key = `${repository}@${tag}`;
    if (!releases.has(key)) {
      releases.set(key, await assetsOf(repository, tag, api, { fetcher, headers, pause }).catch((error) => {
        if (error instanceof Unreadable) return error;
        throw error;
      }));
    }
    const assets = releases.get(key);
    if (assets instanceof Unreadable) { unread.push(`${id}: ${assets.message}`); continue; }
    const asset = assets.get(name);
    if (!asset) wrong.push(`${id}: ${name} is no longer in the release ${tag} of ${repository}`);
    else if (asset.size !== bytes || (asset.digest && asset.digest !== `sha256:${sha256}`)) {
      wrong.push(`${id}: ${name} was replaced. Pinned: ${bytes} bytes, sha256:${sha256}. Served: ${asset.size} bytes, ${asset.digest || 'no SHA-256 listed'} (${asset.updated_at}).`);
    } else log(`${id}: matches (${asset.digest ? 'size and SHA-256' : 'size; GitHub lists no SHA-256 for this file'}).`);
  }
  return { wrong, unread };
}

/** The run's verdict as its exit code, with GitHub's annotations. */
export async function watch({ lenient = false, log = console.log, ...options } = {}) {
  const { wrong, unread } = await compare({ ...options, log });
  for (const line of wrong) log(`::error::${line}`);
  for (const line of unread) log(`::${lenient ? 'warning' : 'error'}::not checked – ${line}`);
  if (wrong.length) log('A replaced file fails every new install. Look into the new one, pin its size and SHA-256 in src/shared/model/local-speech-models.ts and keep the old SHA-256 in `earlier` if installed copies are still good.');
  return wrong.length || (unread.length && !lenient) ? 1 : 0;
}

async function main() {
  try {
    process.exitCode = await watch({
      token: process.env.GITHUB_TOKEN,
      api: process.env.GITHUB_API_URL || undefined,
      lenient: process.argv.includes('--lenient'),
    });
  } catch (error) {
    console.error(`speech-models-watch: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
