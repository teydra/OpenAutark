// 22.12.2026 (task 2.1.101, Stanislaus #374 "die Codex-CLI oder Claude Code … auf dem Handy laufen lassen"): the plan programs
// for Autark's own Linux on a phone; since 28.12.2026 also Copilot CLI, Grok Build, Kimi Code and Gemini CLI ("und die anderen").
// The makers' install scripts and npm's own command are for a PC: this Linux has no npm, and Claude Code and Copilot CLI need
// their builds for musl, the C library here. So the makers' packages come straight from the npm registry: the
// newest one for this processor, checked against the sha512 the registry names, unpacked into Autark's own
// copies in npm's layout (accounts/programs.ts), where the finder looks first. A phone changes networks and loses them, so a
// download goes on where it stopped instead of starting anew, and ends only when nothing more comes. It is up to 180 MB on a
// phone's data plan, so it never starts by itself (accounts/cli-installs.ts): the person's own tap starts it. The same goes for a
// newer release of one that is there (28.12.2026): whether there is one is a question of a few KB (newerForPhone), the release itself
// comes only with the tap. The copy before it stays until nothing runs from it (engines/cli-update.ts removes it).
// Owns: which packages, the download, the space it needs, the words when it fails. Never: decides when, installs on a PC.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';
import { WorkforceError } from '../../shared/errors.ts';
import { PROVIDER_NAMES, type CliInstalling, type PhoneCli } from '../../shared/model/providers.ts';
import { ownVersions, placeOwn, retireOwn, STAGING, withLock } from '../engines/cli-own.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { runCli } from './cli.ts';
import { EXECUTABLE } from './install.ts';
import { cliFolder, compareVersions, OWN_PACKAGES, RELEASE, type OwnCli } from './programs.ts';

const REGISTRY = 'https://registry.npmjs.org/';
/** A download that brings nothing for this long is asked for again from where it stopped. */
const STALL_MS = 45_000;
/** So many tries in a row without one new byte (3, 6, 12, 24 s between them), or so many in all, and the download has failed. */
const EMPTY_TRIES = 5;
const ALL_TRIES = 60;
const UNPACK_MS = 15 * 60_000;
/** Progress goes out at most this often. */
const TELL_MS = 700;
/** Free space that stays beside the download and what it unpacks to. */
const SPARE_BYTES = 200e6;
/** What an install takes of the size the registry names: what it unpacks to, and the download beside it (it shrinks to about half). */
const GROWS = 1.5;
/** Grok Build's package holds its program packed once more (1.0.116: 56 MB, 186 MB unpacked). */
const GROK_GROWS = 5.5;

/**
 * For every program this runtime starts on a phone: none fetches its own next version there, which would be up to 180 MB of somebody's
 * data plan, and beside the copy Autark checked. Claude Code and Codex get the same from their engines.
 */
export const PHONE_CLI_ENV = { COPILOT_AUTO_UPDATE: 'false', GROK_DISABLE_AUTOUPDATER: '1', KIMI_CODE_NO_AUTO_UPDATE: '1', KIMI_CLI_NO_AUTO_UPDATE: '1' } as const;

export interface PhoneInstallDeps {
  supervisor: Supervisor;
  /** Autark's own copies (root/companies.ts programsFolder): in this Linux's home, so they outlast a rebuild of the system. */
  programs: string;
  env?: NodeJS.ProcessEnv;
  now: () => number;
  progress?: (now: CliInstalling) => void;
  /** Holds the phone awake until its answer is called: a download would stand still once the screen is off. */
  awake?: () => () => void;
  // for tests
  arch?: string;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  wait?: (ms: number) => Promise<void>;
  free?: (dir: string) => Promise<number | undefined>;
}

interface Dist { tarball: string; integrity: string; unpackedSize: number }
interface Release { version?: string; dist?: Partial<Dist> }

/**
 * The package that holds the program itself for this processor: what the registry is asked for, what follows the release in its
 * version, its folder. Asked by its own tag, never by the program's "latest": the makers name a release there first and send its
 * packages after it, Claude Code's for a phone ten minutes later on 22.12.2026, and Codex 0.180.0 failed here in between.
 * `versionOnly`: Grok Build's own tag names a release long gone (0.1.220 on 28.12.2026), so there the program's "latest" says which.
 */
function packageOf(cli: OwnCli, arch: string): { newest: string; ending?: string; folder: string; versionOnly?: true } {
  const folder = `${OWN_PACKAGES[cli]}-linux-${arch}`;
  const latest = (one: string) => ({ newest: `${one}/latest`, folder: one });
  switch (cli) {
    case 'claude': return latest(`${folder}-musl`);
    case 'codex': return { newest: `${OWN_PACKAGES.codex}/linux-${arch}`, ending: `-linux-${arch}`, folder }; // a version of Codex's one package, statically linked: one build for every C library
    // GitHub's musl builds for ARM end at once from 1.0.123 on (tried on 28.12.2026 up to 1.0.129, those for x64 start); 1.0.109 starts.
    case 'copilot': { const folder = `${OWN_PACKAGES.copilot}-linuxmusl-${arch}`; return arch === 'arm64' ? { newest: `${folder}/1.0.109`, folder } : latest(folder); }
    case 'grok': return { newest: `${OWN_PACKAGES.grok}/latest`, folder, versionOnly: true }; // statically linked
    default: return latest(OWN_PACKAGES[cli]); // a Node.js script, the same everywhere
  }
}

const freeBytes = (dir: string) => fsp.statfs(dir).then((disk) => Number(disk.bavail) * Number(disk.bsize), () => undefined);
const mb = (bytes: number) => Math.round(bytes / 1e6);
const noSpace = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC';

/** The words for a phone without room, with both numbers. */
function noRoom(provider: PhoneCli, need: number, free: number): WorkforceError {
  return new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} needs about ${mb(need)} MB of free space while it installs; this phone has ${mb(free)} MB. Make room, then try again.`);
}

/**
 * Installs the newest release of the CLI into Autark's own copies; the program's path. Throws words for the person: no room,
 * no connection, or a program that does not start here.
 */
export async function installOnPhone(provider: PhoneCli, deps: PhoneInstallDeps): Promise<string> {
  const tell = (state: CliInstalling['state'], done = 0, total = 0, error?: string) => deps.progress?.({ provider, state, done, total, ...(error ? { error } : {}) });
  tell('downloading');
  const sleep = deps.awake?.();
  try {
    const exe = await install(provider, deps, tell);
    tell('done');
    return exe;
  } catch (error) {
    const said = error instanceof WorkforceError ? error : new WorkforceError('unavailable', `Could not install ${PROVIDER_NAMES[provider]}. Check your connection and try again.`, { cause: error });
    tell('failed', 0, 0, said.message);
    throw said;
  } finally { sleep?.(); }
}

type Asks = Pick<PhoneInstallDeps, 'arch' | 'fetch' | 'wait'>;

/** The newest release of the CLI for this processor, by the registry's small answer; its package's folder and, but for Grok Build, its download. */
async function newestOf(cli: OwnCli, deps: Asks): Promise<{ version: string; folder: string; dist?: Partial<Dist> }> {
  const arch = deps.arch ?? process.arch;
  const pkg = packageOf(cli, arch);
  const { version: named = '', dist } = await fromRegistry<Release>(pkg.newest, deps);
  const ending = pkg.ending ?? '';
  const version = named.endsWith(ending) ? named.slice(0, named.length - ending.length) : '';
  if (!RELEASE.test(version)) throw new Error(`npm names no plain release of ${cli} for ${arch}: ${named.slice(0, 40)}`);
  return { version, folder: pkg.folder, ...(pkg.versionOnly ? {} : { dist }) };
}

/** Whether npm has a newer release of a program that is on this phone. Asks for the registry's small answer only, never for the program; throws without a connection. */
export async function newerForPhone(provider: PhoneCli, deps: Asks & Pick<PhoneInstallDeps, 'programs'>): Promise<boolean> {
  const cli = EXECUTABLE[provider] as OwnCli;
  const here = (await ownVersions({ programs: deps.programs, platform: 'linux' }, cli)).find((one) => !one.retired);
  return here !== undefined && compareVersions((await newestOf(cli, deps)).version, here.version) > 0;
}

async function install(provider: PhoneCli, deps: PhoneInstallDeps, tell: (state: CliInstalling['state'], done?: number, total?: number) => void): Promise<string> {
  const arch = deps.arch ?? process.arch;
  const env = deps.env ?? process.env;
  const cli = EXECUTABLE[provider] as OwnCli;
  const { version, folder: pkg, dist: here } = await newestOf(cli, deps);
  const dist = here ?? (await fromRegistry<Release>(`${pkg}/${version}`, deps)).dist;
  if (!dist?.tarball?.startsWith(REGISTRY) || !dist.integrity?.startsWith('sha512-')) throw new Error(`npm names no package of ${cli} for ${arch}`);
  const source = dist as Dist;

  await fsp.mkdir(deps.programs, { recursive: true });
  const room = async (bytes: number) => {
    const free = await (deps.free ?? freeBytes)(deps.programs);
    if (free !== undefined && free < bytes) throw noRoom(provider, bytes, free);
  };
  const need = Math.round((source.unpackedSize || 400e6) * (cli === 'grok' ? GROK_GROWS : GROWS) + SPARE_BYTES);
  const own = { supervisor: deps.supervisor, programs: deps.programs, platform: 'linux' as const, arch, env, now: deps.now, alone: true };
  const placed = await withLock(own, cli, async () => {
    // The lock is held: a staging folder here was left by an install the phone ended (its lock too, withLock's `alone`).
    const folder = cliFolder(deps.programs, cli, 'linux');
    for (const name of await fsp.readdir(folder).catch(() => [])) if (STAGING.test(name)) await fsp.rm(path.posix.join(folder, name), { recursive: true, force: true });
    await room(need);
    const done = await placeOwn(cli, version, own, async (staging) => {
      try {
        const file = path.posix.join(staging, 'package.tgz');
        await download(source, file, deps, (done, total) => tell('downloading', done, total));
        tell('unpacking');
        const into = path.posix.join(staging, 'unpacked');
        await fsp.mkdir(into);
        const tar = await runCli(deps.supervisor, { command: 'tar', prefixArgs: [], path: 'tar' }, ['-xzof', file, '-C', into], { env, timeoutMs: UNPACK_MS, owner: `install:${cli}` });
        if (tar.timedOut || tar.code !== 0) { await room(SPARE_BYTES / 4); throw new Error(`tar: ${tar.stderr.trim().slice(0, 300) || `exit ${tar.code}`}`); }
        await fsp.rm(file, { force: true });
        await arrange(cli, path.posix.join(into, 'package'), staging, pkg);
        await fsp.rm(into, { recursive: true, force: true });
        return undefined;
      } catch (error) {
        if (noSpace(error)) throw noRoom(provider, need, await (deps.free ?? freeBytes)(deps.programs) ?? 0);
        throw error;
      }
    });
    if (done.ok) await retireOwn(cli, undefined, own); // an older copy is chosen no more, and what runs from it runs on
    return done;
  });
  if (placed?.ok) return placed.exe;
  if (placed?.why === 'program') throw new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} ${version} was fetched but does not start on this phone. Nothing was kept.`);
  if (!placed) throw new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} is being installed or updated on this phone right now. Try again in a few minutes.`);
  throw new Error(`not installed: ${placed.why}`);
}

/** The unpacked package into npm's place for it, where ownPrograms (accounts/programs.ts) names the program. */
async function arrange(cli: OwnCli, from: string, staging: string, folder: string): Promise<void> {
  const to = path.posix.join(staging, 'node_modules', folder);
  await fsp.mkdir(path.posix.dirname(to), { recursive: true });
  if (cli === 'claude') {
    // Its package for a PC names the program bin/claude.exe on every platform; the build for one processor holds just "claude".
    const entry = (await fsp.readdir(from, { recursive: true, withFileTypes: true })).find((one) => one.isFile() && one.name === 'claude');
    if (!entry) throw new Error('the package holds no program called claude');
    const exe = path.posix.join(staging, 'node_modules', OWN_PACKAGES.claude, 'bin', 'claude.exe');
    await fsp.mkdir(path.posix.dirname(exe), { recursive: true });
    await fsp.rename(path.posix.join(entry.parentPath, entry.name), exe);
    await fsp.chmod(exe, 0o755);
  }
  await fsp.rename(from, to);
  if (cli === 'copilot') await fsp.chmod(path.posix.join(to, 'copilot'), 0o755);
  if (cli === 'grok') {
    const exe = path.posix.join(to, 'bin', 'grok');
    await pipeline(createReadStream(`${exe}.br`), createBrotliDecompress(), createWriteStream(exe, { mode: 0o755 }));
    await fsp.rm(`${exe}.br`);
  }
}

/** One of the registry's small answers; it sometimes sends an error page for a moment (seen in CI, 22.12.2026), so it is asked again. */
async function fromRegistry<T>(what: string, deps: Asks): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await (deps.fetch ?? fetch)(REGISTRY + what, { signal: AbortSignal.timeout(STALL_MS), headers: { accept: 'application/json' } });
      if (!answer.ok) throw new Error(`${what}: HTTP ${answer.status}`);
      return await answer.json() as T;
    } catch (error) {
      if (tries >= EMPTY_TRIES) throw error;
      await pause(deps, tries);
    }
  }
}

const pause = (deps: Asks, tries: number) => (deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(3000 * 2 ** (tries - 1));

/** The package into `file`, going on where a cut left it, and only when it is what the registry names (a broken one once more from the start). */
async function download(source: Dist, file: string, deps: PhoneInstallDeps, tell: (done: number, total: number) => void): Promise<void> {
  for (let whole = 1; ; whole++) {
    await fetchAll(source.tarball, file, deps, tell);
    const digest = createHash('sha512');
    for await (const chunk of createReadStream(file)) digest.update(chunk as Buffer);
    if (source.integrity.split(/\s+/).includes(`sha512-${digest.digest('base64')}`)) return;
    await fsp.rm(file, { force: true });
    if (whole >= 2) throw new Error('the download is not what the registry names');
  }
}

async function fetchAll(url: string, file: string, deps: PhoneInstallDeps, tell: (done: number, total: number) => void): Promise<void> {
  let told = 0;
  for (let tries = 1, empty = 0; ; tries++) {
    let have = await fsp.stat(file).then((stat) => stat.size, () => 0);
    let got = 0;
    const stop = new AbortController();
    let stall = setTimeout(() => stop.abort(), STALL_MS);
    try {
      const answer = await (deps.fetch ?? fetch)(url, { signal: stop.signal, headers: { 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) } });
      if (answer.status === 416) return; // nothing after what is here: it was whole, and the check says whether it is right
      if (!answer.ok || !answer.body) throw new Error(`HTTP ${answer.status}`);
      const goesOn = answer.status === 206;
      if (!goesOn) have = 0; // the whole file again
      const total = have + Number(answer.headers.get('content-length') ?? 0);
      const out = await fsp.open(file, goesOn ? 'a' : 'w');
      try {
        for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(stall);
          stall = setTimeout(() => stop.abort(), STALL_MS);
          await out.writeFile(chunk);
          got += chunk.byteLength;
          if (deps.now() - told >= TELL_MS) { told = deps.now(); tell(have + got, Math.max(total, have + got)); }
        }
      } finally { await out.close(); }
      if (total > have + got) throw new Error(`cut after ${have + got} of ${total} bytes`);
      return;
    } catch (error) {
      if (noSpace(error)) throw error;
      empty = got ? 0 : empty + 1;
      if (empty >= EMPTY_TRIES || tries >= ALL_TRIES) throw error;
      await pause(deps, Math.max(1, empty));
    } finally { clearTimeout(stall); }
  }
}
