// 22.12.2026: Autark's own copies of Claude Code and Codex (accounts/programs.ts has the layout), for a copy on this PC that
// another app manages (the Codex desktop app) or that cannot be replaced while agents run from it: one version folder each,
// installed by npm from the official package into a staging folder and renamed into place only after the program in it
// named that version, all under one lock per CLI that every company's runtime on this PC takes (two never install or update
// at once; the lock names its holder, who alone removes it). A copy no longer chosen is marked retired and goes once nothing
// runs from it. The folders npm leaves beside a global package (".claude-code-x3kbzff3": what an update moved aside and could
// not delete) go too, but only an hour after this runtime first saw each unchanged (npm's rollback renames such a folder back
// and the rename keeps its old time, so its own time says nothing), while the package beside it is unchanged and answers, no
// npm install runs and nothing runs from it (cli-running.ts tells). A folder goes by being renamed aside first and looked at
// again there.
// Owns: the lock, the own install, retiring and pruning, npm's leftovers. Never: decides when (cli-update.ts), touches anything
// else in npm's global folder.

import { randomBytes } from 'node:crypto';
import { constants as fsConstants, promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { Supervisor } from '../system/supervisor.ts';
import type { Executable } from '../accounts/executables.ts';
import { runCli, type CliResult } from '../accounts/cli.ts';
import { npmCommand } from '../accounts/install.ts';
import { cliFolder, compareVersions, OWN_PACKAGES, ownPrograms, RELEASE, RETIRED_FILE, type OwnCli } from '../accounts/programs.ts';
import type { ProcessInfo, Processes, RunningTest } from './cli-running.ts';

/** A lock untouched this long (its holder touches it every minute) whose holder's process is gone was left mid-install: taken over. */
export const LOCK_STALE_MS = 15 * 60_000;
/**
 * A stale lock whose process id still lives (reused by another program, or a holder that hangs) is taken over only when it is
 * still unchanged at a look this much later: a holder that runs touches it within a minute, also right after the PC wakes.
 */
export const LOCK_CONFIRM_MS = 5 * 60_000;
const LOCK_TOUCH_MS = 60_000;
/** A takeover guard is held for milliseconds; one this old was left by a runtime that ended in between. */
const GUARD_STALE_MS = 60_000;
/** A retired folder, a staging folder or npm's leftover goes no sooner (every runtime has looked anew by then). */
export const PRUNE_AFTER_MS = 60 * 60_000;
const LOCK_FILE = '.lock';
export const STAGING = /^\.staging-[0-9a-f]{8}$/;
/** A version or staging folder renamed aside for removal (removeDir): no lookup takes it, no process starts from it by name. */
const OWN_TRASH = /^(\d{1,4}\.\d{1,4}\.\d{1,6}|\.staging-[0-9a-f]{8})\.trash-[0-9a-f]{8}$/;
const TRASH_END = /\.trash-[0-9a-f]{8}$/;
const INSTALL_MS = 10 * 60_000;
const VERSION_MS = 30_000;
const VERSION = /\d+\.\d+\.\d+[^\s()]*/;
/** What Codex's code mode runs scripts in, beside its codex.exe (the finder's rule, accounts/executables.ts). */
const CODEX_HELPER = 'codex-code-mode-host.exe';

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
const program = (file: string): Executable => ({ command: file, prefixArgs: [], path: file });

/**
 * Tries up to five times within a second: a scanner may hold a file for a moment (Windows). True once it is done. Its timers
 * keep an ending process that second: without it, a lock or a folder renamed aside would stay behind.
 */
async function soon(work: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    if (await work().catch(() => false)) return true;
    if (attempt >= 5) return false;
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
  }
}

type LockBody = { pid?: unknown; nonce?: unknown };
function lockBody(text: string | undefined): LockBody {
  try {
    const body: unknown = JSON.parse(text ?? '');
    return body && typeof body === 'object' ? body as LockBody : {};
  } catch { return {}; }
}

/** Whether a process with this id lives on this PC (EPERM: it does, as another user's or a higher one). */
function alive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** The nonces of the locks this process holds right now (withLock's `alone`). */
const holding = new Set<string>();

/** Stale locks of a process id that lives, as this runtime first saw each: lock path → what it said and its time, when. */
const staleSeen = new Map<string, { sign: string; at: number }>();

function stale(lock: string, text: string, mtimeMs: number, now: number): boolean {
  if (now - mtimeMs < LOCK_STALE_MS) { staleSeen.delete(lock); return false; }
  if (!alive(lockBody(text).pid)) return true; // the runtime that held it ended
  const sign = `${mtimeMs}|${text}`;
  const seen = staleSeen.get(lock);
  if (seen?.sign !== sign) { staleSeen.set(lock, { sign, at: now }); return false; }
  return now - seen.at >= LOCK_CONFIRM_MS;
}

/**
 * Removes the lock when what it says passes `test`. It is moved aside first and read there, so that a lock another runtime
 * wrote in between is never the one removed: that one is put back (without overwriting a third runtime's, should one be
 * there by then). `test` gets undefined for one that cannot be read. 'kept': it said something else, or could not be moved.
 */
async function removeLock(lock: string, aside: string, test: (text: string | undefined) => boolean): Promise<'removed' | 'gone' | 'kept'> {
  try { await fsp.rename(lock, aside); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : 'kept'; }
  const text = await fsp.readFile(aside, 'utf8').catch(() => undefined);
  if (test(text)) { await fsp.rm(aside, { force: true }).catch(() => undefined); return 'removed'; }
  await fsp.link(aside, lock).catch(() => fsp.copyFile(aside, lock, fsConstants.COPYFILE_EXCL)).catch(() => undefined);
  await fsp.rm(aside, { force: true }).catch(() => undefined);
  return 'kept';
}

/**
 * Takes a stale lock away – one runtime at a time (`guard`, made exclusively and held for milliseconds; one an ended runtime
 * left goes after GUARD_STALE_MS) and only while the lock still says what was judged stale. True: it is gone, the caller may
 * make its own.
 */
async function takeOver(lock: string, guard: string, aside: string, nonce: string, text: string, now: number): Promise<boolean> {
  try { await fsp.writeFile(guard, nonce, { flag: 'wx' }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
    // Its text before its time, and removed only while it still says that: never one another runtime made in between. One
    // that cannot be read goes by its time alone: kept, it would block every later takeover.
    const left = await fsp.readFile(guard, 'utf8').catch(() => undefined);
    const at = await fsp.stat(guard).then((s) => s.mtimeMs, () => undefined);
    if (at !== undefined && now - at >= GUARD_STALE_MS) await removeLock(guard, aside, (text) => text === left);
    return false; // another runtime takes it over right now; the next look sees whose it is
  }
  try {
    // Read again first: one taken over by a runtime before (its new lock) is not even moved, so no third runtime ever finds
    // the place empty while it is held.
    const still = await fsp.readFile(lock, 'utf8').catch(() => undefined);
    if (still !== text) return still === undefined;
    return await removeLock(lock, aside, (now) => now === text) !== 'kept';
  } finally {
    if (await fsp.readFile(guard, 'utf8').catch(() => undefined) === nonce) await fsp.rm(guard, { force: true }).catch(() => undefined);
  }
}

/**
 * Runs `work` while this PC's lock for the CLI is held (any CLI Autark updates, also an ACP one); undefined (nothing ran)
 * while another runtime holds it. The lock names its holder (process id, a nonce of this call) and is touched every minute
 * while held; one untouched for LOCK_STALE_MS whose process is gone (or that stays unchanged LOCK_CONFIRM_MS longer) is
 * taken over (takeOver). Only the holder's own lock is removed at the end: one taken over meanwhile (the PC slept) stays.
 * `alone`: no other runtime uses this folder (a phone's), so a lock this process does not hold was left by one that ended.
 */
export async function withLock<T>(deps: Pick<OwnDeps, 'programs' | 'platform' | 'now'> & { alone?: boolean }, cli: string, work: () => Promise<T>): Promise<T | undefined> {
  const { join } = pathOf(deps.platform);
  const folder = join(deps.programs, cli);
  await fsp.mkdir(folder, { recursive: true });
  const lock = join(folder, LOCK_FILE);
  const nonce = randomBytes(8).toString('hex');
  const aside = join(folder, `${LOCK_FILE}-${nonce}`);
  const ours = (text: string | undefined) => lockBody(text).nonce === nonce;
  let held = false;
  for (let attempt = 0; attempt < 3 && !held; attempt++) {
    try {
      holding.add(nonce); // before anyone can read it in the lock
      await fsp.writeFile(lock, JSON.stringify({ pid: process.pid, at: new Date(deps.now()).toISOString(), nonce }), { flag: 'wx' });
      held = true;
    } catch (error) {
      holding.delete(nonce);
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const [text, stat] = await Promise.all([fsp.readFile(lock, 'utf8').catch(() => undefined), fsp.stat(lock).catch(() => undefined)]);
      if (!stat) continue; // released in between
      if (text === undefined || !(deps.alone ? !holding.has(String(lockBody(text).nonce)) : stale(lock, text, stat.mtimeMs, deps.now()))) return undefined;
      if (!(await takeOver(lock, join(folder, `${LOCK_FILE}.takeover`), aside, nonce, text, deps.now()))) return undefined;
    }
  }
  if (!held) return undefined;
  const touch = setInterval(() => {
    void fsp.readFile(lock, 'utf8').then((text) => (ours(text) ? fsp.utimes(lock, new Date(), new Date()) : undefined)).catch(() => undefined);
  }, LOCK_TOUCH_MS);
  touch.unref?.();
  try {
    return await work();
  } finally {
    clearInterval(touch);
    holding.delete(nonce);
    // Again when it cannot be moved: left behind, it names a live process and the CLI counts as busy for LOCK_STALE_MS and more.
    await soon(async () => {
      const text = await fsp.readFile(lock, 'utf8').catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? '' : undefined));
      return text !== undefined && (!ours(text) || await removeLock(lock, aside, ours) !== 'kept');
    });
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
 * A version folder already there (another runtime was quicker) is taken as it is; one retired earlier (that version is npm's
 * latest again) is chosen again once its program still names it.
 */
export function installOwn(cli: OwnCli, version: string, npm: Executable, deps: OwnDeps): Promise<OwnInstall> {
  return placeOwn(cli, version, deps, async (staging) => {
    await fsp.writeFile(pathOf(deps.platform).join(staging, 'package.json'), '{ "private": true }\n');
    const route = npmCommand(npm, deps.platform, deps.env, ['install', `${OWN_PACKAGES[cli]}@${version}`, '--no-fund', '--no-audit', '--no-save', '--loglevel=error']);
    const result = await runCli(deps.supervisor, { command: route.command, prefixArgs: [], path: route.command }, route.args, {
      env: deps.env, cwd: staging, timeoutMs: deps.timeoutMs ?? INSTALL_MS, owner: `${cli}-update`, maxBytes: 64 * 1024,
    }).catch(() => undefined);
    return !result || result.timedOut || result.code !== 0 ? { ok: false, why: 'npm', result } : undefined;
  });
}

/**
 * The frame of every own install: `fill` puts the packages into the staging folder in npm's layout (ownPrograms) and answers
 * only when it could not – npm above, the registry's packages themselves where there is no npm (accounts/phone-install.ts).
 */
export async function placeOwn(cli: OwnCli, version: string, deps: Omit<OwnDeps, 'running'>, fill: (staging: string) => Promise<OwnInstall | undefined>): Promise<OwnInstall> {
  if (!RELEASE.test(version)) return { ok: false, why: 'version' }; // it goes to npm through cmd.exe: only a plain release
  const { join, dirname } = pathOf(deps.platform);
  const folder = cliFolder(deps.programs, cli, deps.platform);
  const target = join(folder, version);
  const owner = `${cli}-update`;
  const ready = async (dir: string) => {
    for (const exe of ownPrograms(dir, cli, deps.platform, deps.arch)) if (await isFile(exe)) return exe;
    return undefined;
  };
  // Codex on Windows needs its code-mode helper beside it (the finder's rule, accounts/executables.ts).
  const whole = async (exe: string) => cli !== 'codex' || deps.platform !== 'win32' || isFile(join(dirname(exe), CODEX_HELPER));
  const there = await ready(target);
  if (there) {
    const mark = join(target, RETIRED_FILE);
    if (!(await isFile(mark))) return { ok: true, exe: there };
    if (!(await whole(there)) || await versionOf(deps.supervisor, program(there), owner, deps.env, target) !== version) return { ok: false, why: 'program' };
    await fsp.unlink(mark).catch(() => undefined);
    return (await isFile(mark)) ? { ok: false, why: 'program' } : { ok: true, exe: there };
  }
  const staging = join(folder, `.staging-${randomBytes(4).toString('hex')}`);
  try {
    await fsp.mkdir(staging, { recursive: true });
    const failed = await fill(staging);
    if (failed) return failed;
    const exe = await ready(staging);
    if (!exe || !(await whole(exe))) return { ok: false, why: 'program' };
    if (await versionOf(deps.supervisor, program(exe), owner, deps.env, staging) !== version) return { ok: false, why: 'program' };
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

/** What tells a folder apart across a rename (its volume, file id and birth); undefined when it is gone or no folder. */
async function identity(dir: string): Promise<string | undefined> {
  const stat = await fsp.stat(dir, { bigint: true }).catch(() => undefined);
  return stat?.isDirectory() ? `${stat.dev}:${stat.ino}:${stat.birthtimeNs}` : undefined;
}

/**
 * Whether something runs from a folder renamed aside (`trash`): from where it is now, or listed under its name before (Windows
 * and macOS's ps list a process by the path it was started with, also after the rename, measured 22.12.2026).
 */
async function runsAside(trash: string, deps: Pick<OwnDeps, 'running'>): Promise<boolean> {
  const real = await fsp.realpath(trash).catch(() => trash);
  const names = [...new Set([trash, real])].map((one) => one.replace(TRASH_END, ''));
  try { return await deps.running([trash], false, names); } catch { return true; }
}

/**
 * Removes a folder nothing runs from. It is renamed aside first ("<name>.trash-<hex>": no lookup takes that, and no process
 * starts from it by its old path), looked at again there and renamed back when something runs from it after all or it is
 * not the folder judged (`id`, from identity); only then deleted. Its mark (.retired) goes with it, never while it has its name. What a
 * delete leaves (Windows: a program that started in between) stays aside for a later look (removeTrash). Anything this
 * cannot read keeps the folder. True when it went.
 */
export async function removeDir(dir: string, deps: Pick<OwnDeps, 'running'>, id?: string): Promise<boolean> {
  const before = await identity(dir);
  if (!before || (id !== undefined && before !== id)) return false;
  if (await deps.running([dir]).catch(() => true)) return false; // in use, or unknown: kept
  const trash = `${dir}.trash-${randomBytes(4).toString('hex')}`;
  try { await fsp.rename(dir, trash); } catch { return false; } // Windows: a process's open file or folder in it
  if (await identity(trash) !== before || await runsAside(trash, deps)) {
    await soon(() => fsp.rename(trash, dir).then(() => true)); // still aside after that: removeTrash tries again
    return false;
  }
  await deleteAside(trash);
  return true;
}

/** Deletes a folder renamed aside, its mark first: one without it is half gone and never gets its name back (removeTrash). */
async function deleteAside(trash: string): Promise<void> {
  await fsp.rm(`${trash}/${RETIRED_FILE}`, { force: true }).catch(() => undefined);
  await fsp.rm(trash, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * Deletes what removeDir moved aside and could not delete or rename back, once nothing runs from it under either name. While
 * something runs from an own copy that is still whole (its retired mark), the copy gets its name back, unless another folder
 * has it by now: a CLI finds its helpers by the path it was started with.
 */
async function removeTrash(dir: string, deps: Pick<OwnDeps, 'running'>): Promise<void> {
  if (await runsAside(dir, deps)) {
    const name = dir.replace(TRASH_END, '');
    const taken = await fsp.lstat(name).then(() => true, () => false);
    if (!taken && await isFile(`${dir}/${RETIRED_FILE}`)) await fsp.rename(dir, name).catch(() => undefined);
    return;
  }
  await deleteAside(dir);
}

/** Removes `dir` when it is older than PRUNE_AFTER_MS (its own time, or the retired mark's) and nothing runs from it. */
async function pruneOne(dir: string, since: string, deps: Pick<OwnDeps, 'now' | 'running'>): Promise<boolean> {
  const at = await fsp.stat(since).then((s) => s.mtimeMs, () => undefined);
  if (at === undefined || deps.now() - at < PRUNE_AFTER_MS) return false;
  return removeDir(dir, deps);
}

/**
 * Removes the own copies no longer chosen and the staging folders an ended install left, once nothing runs from them (the
 * caller holds the lock: no install runs meanwhile), and what an earlier removal left aside. Returns what went.
 */
export async function pruneOwn(cli: OwnCli, deps: Pick<OwnDeps, 'programs' | 'platform' | 'now' | 'running'>): Promise<string[]> {
  const { join } = pathOf(deps.platform);
  const gone: string[] = [];
  const keep = async (dir: string, since: string) => { if (await pruneOne(dir, since, deps).catch(() => false)) gone.push(dir); };
  for (const one of await ownVersions(deps, cli)) if (one.retired) await keep(one.dir, join(one.dir, RETIRED_FILE));
  const folder = cliFolder(deps.programs, cli, deps.platform);
  for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const dir = join(folder, entry.name);
    if (STAGING.test(entry.name)) await keep(dir, dir);
    else if (OWN_TRASH.test(entry.name)) await removeTrash(dir, deps);
  }
  return gone;
}

/** npm's leftovers beside a global package as this runtime first saw each: folder → when, what it was, what the package was then. */
export type LeftoversSeen = Map<string, { at: number; sign: string; pkg: string }>;

/** A folder's identity and its own time; undefined when it is gone or no folder. */
async function signOf(dir: string): Promise<{ id: string; sign: string } | undefined> {
  const stat = await fsp.stat(dir, { bigint: true }).catch(() => undefined);
  if (!stat?.isDirectory()) return undefined;
  const id = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
  return { id, sign: `${id}|${stat.mtimeNs}` };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** npm itself on a command line: npm, npm.cmd, npm-cli.js (the person's terminal, a CLI's own updater, another runtime). */
const NPM_PROCESS = /(^|[\s"'\\/])npm(-cli\.js|\.cmd|\.ps1)?(?=$|[\s"'])/i;
const GLOBAL_FLAG = /(^|\s)(-g|--global|--location[= ]global)(?=$|\s)/i;

/**
 * True while npm may install into the global folder: an npm process with a global flag or naming the package, or a Node.js or
 * npm process whose command line this PC does not show (another user's, a higher one).
 */
function npmAtWork(list: ProcessInfo[], name: string): boolean {
  const names = new RegExp(`(^|[\\s"'])${escaped(name)}(@|$|[\\s"'])`, 'i');
  return list.some((one) => {
    if (one.line === undefined || one.line === '') return /^(node|npm)(\.exe|\.cmd)?$/i.test(one.name ?? '');
    return NPM_PROCESS.test(one.line) && (GLOBAL_FLAG.test(one.line) || names.test(one.line));
  });
}

/**
 * Removes the folders npm left beside a global package (`pkg`, its folder; `name`, the package's name) – ".claude-code-x3kbzff3",
 * what an update moved aside and could not delete (Windows, while the old program ran). Such a folder may also be the
 * rollback copy of an update in flight (another runtime, the person's `npm i -g`, the CLI's own updater: none takes Autark's
 * lock), which npm renames back if the update fails – with its old time kept, so its age says nothing. One goes only when,
 * at a look PRUNE_AFTER_MS or more after this runtime first saw it, it is still the same folder and `pkg` beside it is too
 * (an update replaces `pkg`; missing, npm is at it), the copy in `pkg` answers (`works`), no npm install runs on this PC and
 * nothing runs from the leftover. Anything unknown keeps it. Returns what went.
 */
export async function pruneLeftovers(pkg: string, name: string, seen: LeftoversSeen, works: () => Promise<boolean>, deps: Pick<OwnDeps, 'platform' | 'now' | 'running'> & { processes: Processes }): Promise<string[]> {
  const { basename, dirname, join } = pathOf(deps.platform);
  const scope = dirname(pkg);
  const leftover = new RegExp(`^\\.${escaped(basename(pkg))}-[a-zA-Z0-9]{8}$`); // npm's retirePath: "." + name + "-" + 8 of a hash
  const aside = new RegExp(`^\\.${escaped(basename(pkg))}-[a-zA-Z0-9]{8}\\.trash-[0-9a-f]{8}$`);
  const now = deps.now();
  const found = new Map<string, { id: string; sign: string }>();
  for (const entry of await fsp.readdir(scope, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const dir = join(scope, entry.name);
    if (aside.test(entry.name)) { await removeTrash(dir, deps); continue; }
    if (!leftover.test(entry.name)) continue;
    const sign = await signOf(dir);
    if (sign) found.set(dir, sign);
  }
  for (const dir of [...seen.keys()]) if (dirname(dir) === scope && !found.has(dir)) seen.delete(dir);
  const before = (await signOf(pkg))?.sign;
  if (!before) { for (const dir of found.keys()) seen.delete(dir); return []; } // npm installs it right now, or it went
  const due: string[] = [];
  for (const [dir, sign] of found) {
    const was = seen.get(dir);
    if (!was || was.sign !== sign.sign || was.pkg !== before) seen.set(dir, { at: now, sign: sign.sign, pkg: before }); // the clock starts (again)
    else if (now - was.at >= PRUNE_AFTER_MS) due.push(dir);
  }
  if (!due.length) return [];
  if (!(await works().catch(() => false))) { for (const dir of due) seen.set(dir, { ...seen.get(dir)!, at: now }); return []; }
  const list = await deps.processes().catch(() => undefined);
  if (!list || npmAtWork(list, name)) return []; // the next look decides
  if ((await signOf(pkg))?.sign !== before) return [];
  const gone: string[] = [];
  for (const dir of due) {
    if (await removeDir(dir, deps, found.get(dir)!.id).catch(() => false)) { seen.delete(dir); gone.push(dir); }
  }
  return gone;
}
