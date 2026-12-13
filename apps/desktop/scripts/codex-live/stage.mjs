// Stages one official OpenAI Windows Codex package for the live check (.github/workflows/codex-live-check.yml): the
// `@openai/codex@<version>-win32-x64` archive of registry.npmjs.org, verified against the sha512 integrity the registry
// publishes for exactly that version, then its vendor folder unpacked into <directory>/pinned-codex-<version>, with a
// receipt beside it (<directory>/pinned-codex-<version>.json: integrity and codex.exe's sha256).
// Owns: staging the shared package and its receipt for the live check.
// Never: starts the executable, runs a package script, writes outside <directory> (and the runner's GITHUB_ENV), or takes
// a version (codex-watch.mjs isRelease), address or hash that is not exactly the release asked for.
//
//   node scripts/codex-live/stage.mjs <version> <directory>

import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRelease } from '../codex-watch.mjs';
import { unpackCodex } from '../../src/runtime/engines/codex/package.ts';

export { publishedArchive, checkListing, sha256 } from '../../src/runtime/engines/codex/package.ts';

export async function stage(version, directory, log = console.log) {
  if (!isRelease(version)) throw new Error('not an exact Codex release version');
  await mkdir(directory, { recursive: true });
  const root = path.resolve(directory);
  const target = path.join(root, `pinned-codex-${version}`);
  if (await stat(target).then(() => true, () => false)) throw new Error(`staging destination exists already: ${target}`);
  const temp = await mkdtemp(path.join(root, 'codex-download-'));
  try {
    // The system's own tar (bsdtar on Windows), never one that happens to be on PATH (Git's reads "C:" as a host).
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const { staged, receipt } = await unpackCodex(version, temp, fetch, async (args) =>
      execFileSync(tar, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
    await rename(staged, target);
    await writeFile(`${target}.json`, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    const engine = path.join(target, 'bin', 'codex.exe');
    log(`Verified ${receipt.package} against npm's integrity ${receipt.integrity}`);
    log(`codex.exe sha256 ${receipt.exeSha256}; not started by this step.`);
    log(`Engine: ${engine}`);
    return { engine, receipt };
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}

async function main() {
  const [version, directory] = process.argv.slice(2);
  try {
    if (!version || !directory) throw new Error('usage: stage.mjs <version> <directory>');
    const { engine } = await stage(version, directory);
    if (process.env.GITHUB_ENV) await appendFile(process.env.GITHUB_ENV, `AUTARK_PINNED_CODEX=${engine}\n`);
  } catch (error) {
    console.error(`codex-live stage: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
