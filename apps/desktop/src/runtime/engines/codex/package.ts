// Owns: the official Windows x64 Codex archive, its integrity and its receipt, shared with scripts/codex-live/stage.mjs.
// Never: chooses a release, runs package scripts or starts Codex.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isRelease, REGISTRY } from './release.ts';

const VENDOR = 'package/vendor/x86_64-pc-windows-msvc';
const LIMIT = 700 * 1024 * 1024;

/** The registry's entry of the Windows package of `version`, checked: its archive address and sha512 integrity. */
export function publishedArchive(input: unknown, version: string) {
  const entry = input as { name?: unknown; version?: unknown; dist?: { tarball?: unknown; integrity?: unknown } } | null;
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
export function checkListing(names: readonly string[], verbose: readonly string[]) {
  if (names.length !== verbose.length) throw new Error('the archive listing is ambiguous');
  let files = 0;
  names.forEach((name, i) => {
    if (!name.startsWith(`${VENDOR}/`)) return;
    if (/[\\:]/.test(name) || name.split('/').includes('..')) throw new Error('unexpected archive member path');
    const type = verbose[i][0];
    if (type !== '-' && type !== 'd') throw new Error('the archive holds a link or a special file');
    if (type === '-') files += 1;
  });
  if (!files) throw new Error('no vendor files in the publisher archive');
}

export async function sha256(file: string) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}

async function download(fetcher: typeof fetch, url: string, file: string, integrity: string) {
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) throw new Error(`the archive answered ${response.status}`);
  const hash = createHash('sha512');
  const out = await open(file, 'wx');
  let length = 0;
  try {
    for await (const block of response.body) {
      length += block.length;
      if (length > LIMIT) throw new Error('archive size bound exceeded');
      hash.update(block);
      await out.writeFile(block);
    }
  } finally { await out.close(); }
  if (`sha512-${hash.digest('base64')}` !== integrity) throw new Error('publisher archive integrity mismatch');
}

/** The caller owns a fresh private directory and removes it on failure. */
export async function unpackCodex(version: string, directory: string, fetcher: typeof fetch, tar: (args: string[]) => Promise<string>) {
  if (!isRelease(version)) throw new Error('not an exact Codex release version');
  const answer = await fetcher(`${REGISTRY}/@openai/codex/${version}-win32-x64`, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!answer.ok) throw new Error(`npm answered ${answer.status} for @openai/codex@${version}-win32-x64`);
  const { tarball, integrity } = publishedArchive(await answer.json(), version);
  const archive = path.join(directory, 'publisher.tgz');
  await download(fetcher, tarball, archive, integrity);
  const lines = async (flag: string) => (await tar([flag, archive])).split(/\r?\n/).filter(Boolean);
  checkListing(await lines('-tzf'), await lines('-tvzf'));
  const staged = path.join(directory, 'vendor');
  await mkdir(staged);
  await tar(['-xzf', archive, '-C', staged, '--strip-components=3', VENDOR]);
  await unlink(archive);
  const bin = path.join(staged, 'bin');
  const exe = path.join(bin, 'codex.exe');
  if (!(await lstat(bin)).isDirectory() || !(await lstat(exe)).isFile()) throw new Error('no bin/codex.exe in the publisher archive');
  const receipt = { version, package: `@openai/codex@${version}-win32-x64`, tarball, integrity, exeSha256: await sha256(exe) };
  return { staged, exe, receipt };
}
