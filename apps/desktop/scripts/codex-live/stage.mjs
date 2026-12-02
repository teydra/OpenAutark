// Stages one official OpenAI Windows Codex package for the live check (.github/workflows/codex-live-check.yml): the
// `@openai/codex@<version>-win32-x64` archive of registry.npmjs.org, verified against the sha512 integrity the registry
// publishes for exactly that version, then its vendor folder unpacked into <directory>/pinned-codex-<version>, with a
// receipt beside it (<directory>/pinned-codex-<version>.json: integrity and codex.exe's sha256).
// Owns: reading the registry's entry, the download, its verification and the unpacking.
// Never: starts the executable, runs a package script, writes outside <directory> (and the runner's GITHUB_ENV), or takes
// a version (codex-watch.mjs isRelease), address or hash that is not exactly the release asked for.
//
//   node scripts/codex-live/stage.mjs <version> <directory>

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, mkdtemp, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRelease } from '../codex-watch.mjs';

const REGISTRY = 'https://registry.npmjs.org';
const VENDOR = 'package/vendor/x86_64-pc-windows-msvc';
const LIMIT = 700 * 1024 * 1024;

/** The registry's entry of the Windows package of `version`, checked: its archive address and sha512 integrity. */
export function publishedArchive(entry, version) {
  if (!isRelease(version)) throw new Error('not an exact Codex release version');
  const published = `${version}-win32-x64`;
  if (entry?.name !== '@openai/codex' || entry.version !== published) throw new Error(`the registry entry is not @openai/codex@${published}`);
  const tarball = `${REGISTRY}/@openai/codex/-/codex-${published}.tgz`;
  if (entry.dist?.tarball !== tarball) throw new Error('unexpected archive address in the registry entry');
  const integrity = entry.dist.integrity;
  if (typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw new Error('the registry entry has no single sha512 integrity');
  return { tarball, integrity };
}

/** Throws unless every line of `tar -tv` under the vendor folder is a plain file or folder without `..`. */
export function checkListing(names, verbose) {
  if (names.length !== verbose.length) throw new Error('the archive listing is ambiguous');
  let files = 0;
  names.forEach((name, i) => {
    if (!name.startsWith(`${VENDOR}/`)) return;
    if (name.includes('\\') || name.split('/').includes('..')) throw new Error('unexpected archive member path');
    const type = verbose[i][0];
    if (type !== '-' && type !== 'd') throw new Error('the archive holds a link or a special file');
    if (type === '-') files += 1;
  });
  if (!files) throw new Error('no vendor files in the publisher archive');
}

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}

async function download(url, file, integrity) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) throw new Error(`the archive answered ${response.status}`);
  const hash = createHash('sha512');
  const out = await open(file, 'wx');
  let length = 0;
  try {
    for await (const block of response.body) {
      length += block.length;
      if (length > LIMIT) throw new Error('archive size bound exceeded');
      hash.update(block);
      await out.write(block);
    }
  } finally { await out.close(); }
  if (`sha512-${hash.digest('base64')}` !== integrity) throw new Error('publisher archive integrity mismatch');
}

export async function stage(version, directory, log = console.log) {
  if (!isRelease(version)) throw new Error('not an exact Codex release version');
  await mkdir(directory, { recursive: true });
  const root = path.resolve(directory);
  const target = path.join(root, `pinned-codex-${version}`);
  if (await stat(target).then(() => true, () => false)) throw new Error(`staging destination exists already: ${target}`);
  const answer = await fetch(`${REGISTRY}/@openai/codex/${version}-win32-x64`, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!answer.ok) throw new Error(`npm answered ${answer.status} for @openai/codex@${version}-win32-x64`);
  const { tarball, integrity } = publishedArchive(await answer.json(), version);
  const temp = await mkdtemp(path.join(root, 'codex-download-'));
  try {
    const archive = path.join(temp, 'publisher.tgz');
    await download(tarball, archive, integrity);
    // The system's own tar (bsdtar on Windows), never one that happens to be on PATH (Git's reads "C:" as a host).
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const lines = (args) => execFileSync(tar, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
    checkListing(lines(['-tzf', archive]), lines(['-tvzf', archive]));
    const staged = path.join(temp, 'staged');
    await mkdir(staged);
    execFileSync(tar, ['-xzf', archive, '-C', staged, '--strip-components=3', VENDOR], { stdio: ['ignore', 'ignore', 'inherit'] });
    const exe = path.join(staged, 'bin', 'codex.exe');
    if (!(await stat(exe).then((one) => one.isFile(), () => false))) throw new Error('no bin/codex.exe in the publisher archive');
    const receipt = { version, package: `@openai/codex@${version}-win32-x64`, tarball, integrity, exeSha256: await sha256(exe) };
    await rename(staged, target);
    await writeFile(`${target}.json`, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    const engine = path.join(target, 'bin', 'codex.exe');
    log(`Verified ${receipt.package} against npm's integrity ${integrity}`);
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
