// 22.12.2026: Autark's own copies of Claude Code and Codex (accounts/programs.ts has the layout), for a copy on this PC that
// another app manages (the Codex desktop app) or that cannot be replaced while agents run from it: one version folder each,
// installed by npm from the official package into a staging folder and renamed into place only after the program in it
// named that version, all under one lock per CLI that every company's runtime on this PC takes (two never install or update
// at once). A copy no longer chosen is marked retired and goes once nothing runs from it – also the folders npm leaves beside
// a global package it could not delete because its program still ran (".claude-code-x3kbzff3").
// Owns: the lock, the own install, retiring and pruning, the "something runs from here" test. Never: decides when (cli-update.ts).

import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { Supervisor } from '../system/supervisor.ts';
import type { Executable } from '../accounts/executables.ts';
import { runCli, type CliResult } from '../accounts/cli.ts';
import { npmCommand } from '../accounts/install.ts';
import { cliFolder, compareVersions, OWN_PACKAGES, ownPrograms, RELEASE, RETIRED_FILE, type OwnCli } from '../accounts/programs.ts';

/** A lock older than this was left by a runtime that ended mid-install: taken over. */
export const LOCK_STALE_MS = 15 * 60_000;
/** A retired folder, a staging folder or an npm leftover goes no sooner (every runtime has looked anew by then). */
export const PRUNE_AFTER_MS = 60 * 60_000;
const LOCK_FILE = '.lock';
const STAGING = /^\.staging-[0-9a-f]{8}$/;
const INSTALL_MS = 10 * 60_000;
const VERSION_MS = 30_000;
const VERSION = /\d+\.\d+\.\d+[^\s()]*/;

/** True when a process runs a program from inside one of these folders or files (any runtime, any user process of this PC). */
export type RunningTest = (roots: string[]) => Promise<boolean>;

export interface OwnDeps {
  supervisor: Supervisor;
  programs: string;
  platform: NodeJS.Platform;
  arch: string;
  env: NodeJS.ProcessEnv;
  now: () => number;
  running: RunningTest;
  timeoutMs?: number;
}

const pathOf = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix);
const isFile = (file: string) => fsp.stat(file).then((s) => s.isFile(), () => false);

/**
 * Runs `work` while this PC's lock for the CLI is held (any CLI Autark updates, also an ACP one); undefined (nothing ran)
 * while another runtime holds it. A lock file older than LOCK_STALE_MS is taken over once.
 */
export async function withLock<T>(deps: Pick<OwnDeps, 'programs' | 'platform' | 'now'>, cli: string, work: () => Promise<T>): Promise<T | undefined> {
  const folder = pathOf(deps.platform).join(deps.programs, cli);
  await fsp.mkdir(folder, { recursive: true });
  const lock = pathOf(deps.platform).join(folder, LOCK_FILE);
  let handle: fsp.FileHandle | undefined;
  for (let attempt = 0; attempt < 2 && !handle; attempt++) {
    try {
      handle = await fsp.open(lock, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const since = await fsp.stat(lock).then((s) => s.mtimeMs, () => deps.now());
      if (attempt > 0 || deps.now() - since < LOCK_STALE_MS) return undefined;
      await fsp.rm(lock, { force: true });
    }
  }
  if (!handle) return undefined;
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date(deps.now()).toISOString() }));
    await handle.close();
    handle = undefined;
    return await work();
  } finally {
    await handle?.close().catch(() => undefined);
    await fsp.rm(lock, { force: true }).catch(() => undefined);
  }
}

/** The own copies of a CLI on this PC, newest first, with whether each is retired. */
export async function ownVersions(deps: Pick<OwnDeps, 'programs' | 'platform'>, cli: OwnCli): Promise<Array<{ version: string; dir: string; retired: boolean }>> {
  const folder = cliFolder(deps.programs, cli, deps.platform);
  const join = pathOf(deps.platform).join;
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
  const versions = entries.filter((entry) => entry.isDirectory() && RELEASE.test(entry.name)).map((entry) => entry.name).sort((a, b) => compareVersions(b, a));
  return Promise.all(versions.map(async (version) => {
    const dir = join(folder, version);
    return { version, dir, retired: await isFile(join(dir, RETIRED_FILE)) };
  }));
}

/** The version a program names on `--version`; undefined when it does not answer. */
export async function versionOf(supervisor: Supervisor, exe: Executable, owner: string, env: NodeJS.ProcessEnv, cwd?: string): Promise<string | undefined> {
  const result = await runCli(supervisor, exe, ['--version'], { env, cwd, timeoutMs: VERSION_MS, owner }).catch(() => undefined);
  return result?.code === 0 ? VERSION.exec(result.stdout)?.[0] : undefined;
}

export type OwnInstall = { ok: true; exe: string } | { ok: false; why: 'version' | 'npm' | 'locked' | 'program'; result?: CliResult };

/**
 * Installs `version` of the CLI as an own copy (npm, the official package, into a staging folder of its own; its install
 * scripts run, as in `npm install -g`). Done when the program in it names that version; then it is renamed into place.
 * A version folder already there (another runtime was quicker) is taken as it is.
 */
export async function installOwn(cli: OwnCli, version: string, npm: Executable, deps: OwnDeps): Promise<OwnInstall> {
  if (!RELEASE.test(version)) return { ok: false, why: 'version' }; // it goes to npm through cmd.exe: only a plain release
  const { join, dirname } = pathOf(deps.platform);
  const folder = cliFolder(deps.programs, cli, deps.platform);
  const target = join(folder, version);
  const ready = async (dir: string) => {
    for (const exe of ownPrograms(dir, cli, deps.platform, deps.arch)) if (await isFile(exe)) return exe;
    return undefined;
  };
  const there = await ready(target);
  if (there) return { ok: true, exe: there };
  const staging = join(folder, `.staging-${randomBytes(4).toString('hex')}`);
  const owner = `${cli}-update`;
  try {
    await fsp.mkdir(staging, { recursive: true });
    await fsp.writeFile(join(staging, 'package.json'), '{ "private": true }\n');
    const route = npmCommand(npm, deps.platform, deps.env, ['install', `${OWN_PACKAGES[cli]}@${version}`, '--no-fund', '--no-audit', '--no-save', '--loglevel=error']);
    const result = await runCli(deps.supervisor, { command: route.command, prefixArgs: [], path: route.command }, route.args, {
      env: deps.env, cwd: staging, timeoutMs: deps.timeoutMs ?? INSTALL_MS, owner, maxBytes: 64 * 1024,
    }).catch(() => undefined);
    if (!result || result.timedOut || result.code !== 0) return { ok: false, why: 'npm', result };
    const exe = await ready(staging);
    // Codex on Windows needs its code-mode helper beside it (the finder's rule, accounts/executables.ts).
    const helper = cli === 'codex' && deps.platform === 'win32' && exe ? await isFile(join(dirname(exe), 'codex-code-mode-host.exe')) : true;
    if (!exe || !helper) return { ok: false, why: 'program' };
    if (await versionOf(deps.supervisor, { command: exe, prefixArgs: [], path: exe }, owner, deps.env, staging) !== version) return { ok: false, why: 'program' };
    for (let attempt = 0; ; attempt++) {
      try { await fsp.rename(staging, target); break; } catch (error) {
        const done = await ready(target);
        if (done) return { ok: true, exe: done }; // another runtime put the same version in place meanwhile
        if (attempt >= 4) throw error; // a scanner may hold a fresh file for a moment (Windows)
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    const placed = await ready(target);
    return placed ? { ok: true, exe: placed } : { ok: false, why: 'program' };
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Marks own copies no longer chosen: every one but the newest, and the newest too once the copy on this PC (`other`) names a
 * newer version. One that names the same stays chosen until the next release: going back to the PC's copy then would only
 * restart the sessions for nothing. Returns the versions retired now.
 */
export async function retireOwn(cli: OwnCli, other: string | undefined, deps: Pick<OwnDeps, 'programs' | 'platform'>): Promise<string[]> {
  const retired: string[] = [];
  const versions = (await ownVersions(deps, cli)).filter((one) => !one.retired);
  for (const [index, one] of versions.entries()) {
    if (index === 0 && !(other && compareVersions(other, one.version) > 0)) continue;
    await fsp.writeFile(pathOf(deps.platform).join(one.dir, RETIRED_FILE), '').catch(() => undefined);
    retired.push(one.version);
  }
  return retired;
}

/** Removes `dir` when it is older than PRUNE_AFTER_MS (its own time, or the retired mark's) and nothing runs from it. */
async function pruneOne(dir: string, since: string, deps: Pick<OwnDeps, 'now' | 'running'>): Promise<boolean> {
  const at = await fsp.stat(since).then((s) => s.mtimeMs, () => undefined);
  if (at === undefined || deps.now() - at < PRUNE_AFTER_MS) return false;
  if (await deps.running([dir]).catch(() => true)) return false; // in use, or unknown: kept
  await fsp.rm(dir, { recursive: true, force: true });
  return true;
}

/**
 * Removes the own copies no longer chosen and the staging folders an ended install left, once nothing runs from them; with
 * `npmPackage` (a copy in npm's global folder) also the folders npm left beside it (".claude-code-x3kbzff3"). Returns what went.
 */
export async function pruneOwn(cli: OwnCli, deps: Pick<OwnDeps, 'programs' | 'platform' | 'now' | 'running'>, npmPackage?: string): Promise<string[]> {
  const { join, dirname, basename } = pathOf(deps.platform);
  const gone: string[] = [];
  const keep = async (dir: string, since: string) => { if (await pruneOne(dir, since, deps).catch(() => false)) gone.push(dir); };
  for (const one of await ownVersions(deps, cli)) if (one.retired) await keep(one.dir, join(one.dir, RETIRED_FILE));
  const folder = cliFolder(deps.programs, cli, deps.platform);
  for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && STAGING.test(entry.name)) await keep(join(folder, entry.name), join(folder, entry.name));
  }
  if (npmPackage) {
    const scope = dirname(npmPackage);
    const leftover = new RegExp(`^\\.${basename(npmPackage).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[a-zA-Z0-9]{8}$`);
    for (const entry of await fsp.readdir(scope, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && leftover.test(entry.name)) await keep(join(scope, entry.name), join(scope, entry.name));
    }
  }
  return gone;
}

/** The programs (.exe) inside these folders or files, at most `max` of them. */
async function programsIn(roots: string[], max = 200): Promise<string[]> {
  const found: string[] = [];
  for (const root of roots) {
    const stat = await fsp.stat(root).catch(() => undefined);
    if (!stat) continue;
    if (stat.isFile()) { found.push(root); continue; }
    const entries = await fsp.readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) found.push(path.join(entry.parentPath, entry.name));
      if (found.length >= max) return found;
    }
  }
  return found;
}

/**
 * Windows: a program file that runs cannot be opened for writing (EBUSY, measured 22.12.2026: a running copy of node.exe gives
 * EBUSY on 'r+', and plain read or append do not). Linux: a process's /proc/<pid>/exe points into the folder. macOS: ps names a
 * program from inside it (`ps` runs through the supervisor). Anything this cannot read counts as running.
 */
export function runningTest(supervisor: Supervisor, platform: NodeJS.Platform = process.platform): RunningTest {
  return async (roots) => {
    if (platform === 'win32') {
      for (const exe of await programsIn(roots)) {
        try { await (await fsp.open(exe, 'r+')).close(); } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT') return true;
        }
      }
      return false;
    }
    const inside = (file: string) => roots.some((root) => file === root || file.startsWith(root.endsWith('/') ? root : `${root}/`));
    if (platform === 'linux') {
      const pids = await fsp.readdir('/proc').catch(() => undefined);
      if (!pids) return true;
      for (const pid of pids) {
        if (!/^\d+$/.test(pid)) continue;
        const exe = await fsp.readlink(`/proc/${pid}/exe`).catch(() => '');
        if (exe && inside(exe.replace(/ \(deleted\)$/, ''))) return true;
      }
      return false;
    }
    const ps = await runCli(supervisor, { command: '/bin/ps', prefixArgs: [], path: '/bin/ps' }, ['-axo', 'comm='], { timeoutMs: 10_000, owner: 'cli-prune', maxBytes: 4 * 1024 * 1024 }).catch(() => undefined);
    if (!ps || ps.code !== 0) return true;
    return ps.stdout.split('\n').some((line) => inside(line.trim()));
  };
}

/**
 * True when something on this PC runs this copy of a CLI (any runtime, the person's own terminal): its program, or for a
 * Node.js script (`node …/@openai/codex/bin/codex.js`) any program inside its package, where the native build runs. An
 * unreadable answer counts as not running – this only decides whether to wait.
 */
export async function programRuns(exe: Executable, platform: NodeJS.Platform, running: RunningTest): Promise<boolean> {
  const { dirname, isAbsolute } = pathOf(platform);
  const script = exe.prefixArgs.find((part) => isAbsolute(part));
  return running([script ? dirname(dirname(script)) : exe.command]).catch(() => false);
}
