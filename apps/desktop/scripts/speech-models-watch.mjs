// Daily watch for every speech model file in src/shared/model/local-speech-models.ts.
// Owns: refusing movable pins and checking public availability, size and (for LFS) SHA-256 from Hugging Face's
// file list at each exact revision. Never: fetches a model file, sends a token or changes the pins.
//
//   node scripts/speech-models-watch.mjs             red for a bad pin or an unreadable source
//   node scripts/speech-models-watch.mjs --lenient   (pull requests) warn instead for an unreadable source

import { fileURLToPath } from 'node:url';
import * as catalog from '../src/shared/model/local-speech-models.ts';

const PIN = /^https:\/\/huggingface\.co\/([\w-][\w.-]*\/[\w-][\w.-]*)\/resolve\/([0-9a-f]{40})\/([\w-][\w.-]*)$/;

/** Every model of the catalog that is downloaded, whatever list or constant it stands in. */
export const pinnedModels = () => [...new Set(Object.values(catalog).flat().filter((entry) => entry?.download))];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One metadata request per revision. Retry network and server errors, not limits or a missing revision. */
async function listing(repository, revision, fetcher, pause) {
  const url = `https://huggingface.co/api/models/${repository}/revision/${revision}?blobs=true`;
  let unread;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause(attempt * 5_000);
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(20_000) });
      if ([401, 404, 410].includes(response.status)) return { wrong: `not publicly available (HTTP ${response.status})` };
      if (!response.ok) {
        unread = `Hugging Face answered ${response.status}`;
        if (response.status < 500) break;
        continue;
      }
      const info = await response.json();
      if (info.private || info.gated || info.disabled) return { wrong: 'not publicly downloadable' };
      if (!info.sha || !Array.isArray(info.siblings)) return { unread: 'no revision or file list' };
      if (info.sha !== revision) return { wrong: `Hugging Face returned a different revision: ${info.sha}` };
      return { files: new Map(info.siblings.map((file) => [file.rfilename, file])) };
    } catch (error) {
      unread = `Hugging Face gave no answer (${error?.cause?.code ?? error?.name ?? 'unknown'})`;
    }
  }
  return { unread };
}

/** `wrong`: bad or unavailable pins. `unread`: pins nobody could check this time. */
export async function compare({ models = pinnedModels(), fetcher = fetch, log = console.log, pause = sleep } = {}) {
  const revisions = new Map();
  const wrong = [];
  const unread = [];
  for (const { id, download: { parts } } of models) {
    if (!parts.length) wrong.push(`${id}: no pinned files`);
    for (const { file, url, bytes, sha256 } of parts) {
      const label = `${id}: ${file}`;
      const pin = PIN.exec(url);
      if (!pin || pin[3] !== file) {
        wrong.push(`${label} needs a Hugging Face URL pinned to a full commit and this filename`);
        continue;
      }
      if (!Number.isSafeInteger(bytes) || bytes <= 0 || !/^[0-9a-f]{64}$/.test(sha256)) {
        wrong.push(`${label} needs a byte count and SHA-256`);
        continue;
      }
      const [, repository, revision] = pin;
      const key = `${repository}@${revision}`;
      if (!revisions.has(key)) revisions.set(key, await listing(repository, revision, fetcher, pause));
      const source = revisions.get(key);
      if (source.unread) { unread.push(`${label} at ${key}: ${source.unread}`); continue; }
      if (source.wrong) { wrong.push(`${label} at ${key}: ${source.wrong}`); continue; }
      const asset = source.files.get(file);
      if (!asset) wrong.push(`${label} is missing at ${key}`);
      else if (asset.size !== bytes || (asset.lfs && asset.lfs.sha256 !== sha256)) {
        wrong.push(`${label} differs at ${key}. Pinned: ${bytes} bytes, sha256:${sha256}. Listed: ${asset.size} bytes, ${asset.lfs?.sha256 ?? 'no SHA-256'}.`);
      } else log(`${label} matches (${asset.lfs ? 'size and SHA-256' : 'size; no SHA-256 listed'}).`);
    }
  }
  return { wrong, unread };
}

/** The run's verdict as its exit code, with GitHub's annotations. */
export async function watch({ lenient = false, log = console.log, ...options } = {}) {
  const { wrong, unread } = await compare({ ...options, log });
  for (const line of wrong) log(`::error::${line}`);
  for (const line of unread) log(`::${lenient ? 'warning' : 'error'}::not checked – ${line}`);
  return wrong.length || (unread.length && !lenient) ? 1 : 0;
}

async function main() {
  try {
    process.exitCode = await watch({ lenient: process.argv.includes('--lenient') });
  } catch (error) {
    console.error(`speech-models-watch: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
