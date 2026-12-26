// Autark's own CLI copies and npm's leftovers (engines/cli-own.ts, follow-up to #924, 22.12.2026): nothing is ever removed
// that a process still runs from or may run from. A copy of this test's own Node.js program really runs from an own version
// folder (on the platform CI runs: Linux by /proc, Windows by the busy file and by the process list for a read-only one) and
// is kept, also when named through a link; ended, it goes whole (renamed aside first, its .retired mark with it). The lock
// names its holder: a stale one is taken over by one runtime at a time, a live holder's only once it stayed untouched, and
// a holder removes only its own lock. A retired version folder that is npm's latest again is chosen again. npm's leftovers
// beside a global package go only an hour after this runtime first saw them unchanged (their own time says nothing), while
// the package is unchanged and answers, no npm install runs and nothing runs from them.
// Owns: these assertions only. Never: a real CLI or installer (the running program is a copy of node; npm is scripted).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as nodeSpawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import {
  installOwn, LOCK_CONFIRM_MS, LOCK_STALE_MS, PRUNE_AFTER_MS, pruneLeftovers, pruneOwn, removeDir, withLock, type LeftoversSeen, type OwnDeps,
} from '../../../src/runtime/engines/cli-own.ts';
import { processes, programRuns, runningTest, type ProcessInfo } from '../../../src/runtime/engines/cli-running.ts';
import { ownPrograms, RETIRED_FILE } from '../../../src/runtime/accounts/programs.ts';
import { fakeOs, fakeSpawn, testSupervisor, type SpawnCall } from './fakes.ts';

const WIN = process.platform === 'win32';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const exists = (file: string) => fsp.stat(file).then(() => true, () => false);

async function temp(t: TestContext): Promise<string> {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'cli-own-'));
  t.after(() => fsp.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined));
  return base;
}

/** The runtime's own supervisor as it runs (real processes: PowerShell for the Windows process list). */
const realSupervisor = () => new Supervisor({ os: fakeOs(process.platform), killTree: async () => {}, reapOrphans: async () => 0 });

/** Starts a copy of this test's Node.js program from `file` (or a bare name on `env`'s PATH) that runs until it is killed. */
async function runFrom(t: TestContext, file: string, env = process.env) {
  const child = nodeSpawn(file, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', windowsHide: true, env });
  const exited = once(child, 'exit');
  t.after(() => { child.kill('SIGKILL'); });
  await once(child, 'spawn');
  return { stop: async () => { child.kill('SIGKILL'); await exited; } };
}

/** An own Claude Code version folder whose program is a copy of node, marked retired an hour and more ago. */
async function retiredCopy(programs: string, real = true) {
  const dir = path.join(programs, 'claude', '2.1.0');
  const exe = ownPrograms(dir, 'claude', process.platform, process.arch)[0]!; // bin/claude.exe on every platform
  await fsp.mkdir(path.dirname(exe), { recursive: true });
  if (real) await fsp.copyFile(process.execPath, exe);
  else await fsp.writeFile(exe, 'not run');
  await fsp.chmod(exe, 0o755);
  const mark = path.join(dir, RETIRED_FILE);
  await fsp.writeFile(mark, '');
  const old = new Date(Date.now() - 2 * PRUNE_AFTER_MS);
  await fsp.utimes(mark, old, old);
  return { dir, exe };
}

/** Polls until `running` says no (Windows lets go of a program file a moment after its process ended). */
async function untilIdle(running: (roots: string[]) => Promise<boolean>, roots: string[]) {
  for (let i = 0; i < 100 && await running(roots); i++) await sleep(100);
}

/**
 * Prunes again, as the app does at its later looks, until `folder` is empty; returns all that went. Windows can still refuse the
 * rename of a folder whose program just ended and that already counts as idle (seen once in CI, 25.12.2026).
 */
async function pruneUntilEmpty(deps: Parameters<typeof pruneOwn>[1], folder: string): Promise<string[]> {
  const gone: string[] = [];
  // By the clock, not by rounds: on Windows each round asks for the process list, and the test's own limit would name no reason.
  for (const end = Date.now() + 60_000; Date.now() < end;) {
    gone.push(...await pruneOwn('claude', deps));
    if (!(await fsp.readdir(folder)).length) break;
    await sleep(100);
  }
  return gone;
}

test('a copy that really runs is found running and kept; once it ended, it goes whole', { timeout: 120_000 }, async (t) => {
  const base = await temp(t);
  const programs = path.join(base, 'programs');
  const { dir, exe } = await retiredCopy(programs);
  const running = runningTest(realSupervisor(), process.platform);
  const deps = { programs, platform: process.platform, now: () => Date.now(), running };
  assert.equal(await running([dir]), false, 'nothing runs from it yet');

  const copy = await runFrom(t, exe);
  assert.equal(await running([dir]), true, 'its program runs');
  assert.equal(await running([exe]), true, 'also asked by the file');
  assert.equal(await programRuns({ command: exe, prefixArgs: [], path: exe }, process.platform, running), true);
  if (!WIN) {
    const link = path.join(base, 'link');
    await fsp.symlink(programs, link, 'dir');
    assert.equal(await running([path.join(link, 'claude', '2.1.0')]), true, 'a folder named through a link (/home → /var/home) counts by its real path');
    const shim = path.join(base, 'claude');
    await fsp.symlink(exe, shim);
    assert.equal(await programRuns({ command: shim, prefixArgs: [], path: shim }, process.platform, running), true, 'a program named through a link (/usr/local/bin/codex) counts by its target');
  }
  assert.deepEqual(await pruneOwn('claude', deps), [], 'retired an hour ago, but it runs: kept');
  assert.ok(await exists(exe));
  assert.ok(await exists(path.join(dir, RETIRED_FILE)), 'its mark stays with it');
  assert.deepEqual(await fsp.readdir(path.join(programs, 'claude')), ['2.1.0'], 'not even renamed aside');

  await copy.stop();
  await untilIdle(running, [dir]);
  assert.equal(await running([dir]), false, 'ended: nothing runs from it');
  assert.deepEqual(await pruneUntilEmpty(deps, path.join(programs, 'claude')), [dir], 'it went, and only once');
  assert.deepEqual(await fsp.readdir(path.join(programs, 'claude')), [], 'gone whole: no half folder, nothing left aside');
});

test('macOS, Linux: a program started by its bare name (codex from Homebrew) is found by its file, in a folder "Jörg" and after a rename too', { skip: WIN, timeout: 120_000 }, async (t) => {
  const { dir, exe } = await retiredCopy(path.join(await temp(t), 'Jörg ü'));
  const running = runningTest(realSupervisor(), process.platform);
  assert.equal(await running([dir]), false);
  const copy = await runFrom(t, path.basename(exe), { ...process.env, PATH: `${path.dirname(exe)}:/usr/bin:/bin` });
  assert.equal(await running([dir]), true);
  const aside = `${dir}.trash-0123abcd`;
  await fsp.rename(dir, aside);
  assert.equal(await running([aside]), true, 'by where its file lies now');
  await copy.stop();
  await untilIdle(running, [aside]);
  assert.equal(await running([aside], false, [dir]), false);
});

test('macOS: ps names the start, lsof the file; a list without the whole answer of lsof counts as running', async () => {
  const other = process.pid + 1; // never this runtime's own: a fixed 700 was, once in CI (22.12.2026)
  const comm = `    1 /sbin/launchd\n  ${other} codex\n  ${other + 1} /old/2.1.0/bin/claude.exe\n`;
  const command = `    1 /sbin/launchd\n  ${other} codex exec\n  ${other + 1} /old/2.1.0/bin/claude.exe -p\n`;
  const whole = `p${other}\nftxt\nn/opt/codex/bin/codex\nftxt\nn/usr/lib/dyld\np${process.pid}\nftxt\nn/usr/local/bin/node\n`;
  const mac = (lsof: string, code = 0) => {
    const { spawn, calls } = fakeSpawn((call: SpawnCall) => {
      setImmediate(() => {
        const files = call.command === '/usr/sbin/lsof';
        call.child.stdout.write(files ? lsof : call.args.at(-1) === 'pid=,comm=' ? comm : command);
        call.child.exit(files ? code : 0);
      });
    });
    const supervisor = testSupervisor(spawn);
    return { running: runningTest(supervisor, 'darwin', processes(supervisor, 'darwin')), calls };
  };
  const { running, calls } = mac(whole);
  assert.equal(await running(['/opt/codex']), true, 'ps shows only "codex", lsof where it lies');
  assert.equal(await running(['/new/2.1.0'], false, ['/old/2.1.0']), true, 'renamed: ps still names the path it was started with');
  assert.equal(await running(['/opt/other']), false);
  const { LC_ALL: _locale, ...rest } = process.env;
  for (const call of calls) assert.deepEqual({ ...call.options.env }, { ...rest, LC_ALL: 'en_US.UTF-8' }, 'a folder "Jörg" stays readable');
  assert.equal(await mac(whole, 1).running(['/opt/other']), false, 'exit 1: one process it could not tell about');
  assert.equal(await mac('', 1).running(['/opt/other']), true, 'no answer');
  assert.equal(await mac(`p${other}\nftxt\nn/opt/codex/bin/codex\n`).running(['/opt/other']), true, 'not even this runtime in it');
  assert.equal(await mac(whole, 2).running(['/opt/other']), true, 'failed');
});

test('Windows: a read-only program (no busy file to tell) is judged by the process list, by its long path too', { skip: !WIN, timeout: 120_000 }, async (t) => {
  const programs = path.join(await temp(t), 'programs');
  const { dir, exe } = await retiredCopy(programs);
  await fsp.chmod(exe, 0o444);
  t.after(() => fsp.chmod(exe, 0o666).catch(() => undefined));
  const running = runningTest(realSupervisor(), 'win32');
  assert.equal(await running([dir]), false, 'read-only and idle: not running (it never stays "busy" for good)');
  const copy = await runFrom(t, exe);
  assert.equal(await running([dir]), true, 'read-only and running: the process list names it');
  const deps = { programs, platform: 'win32' as const, now: () => Date.now(), running };
  assert.deepEqual(await pruneOwn('claude', deps), []);
  await copy.stop();
  await untilIdle(running, [dir]);
  assert.equal(await running([dir]), false);
  await fsp.chmod(exe, 0o666);
});

test('Windows: a program the process list cannot be read for counts as running; an unknown answer keeps everything', { skip: !WIN }, async (t) => {
  const programs = path.join(await temp(t), 'programs');
  const { dir, exe } = await retiredCopy(programs, false);
  await fsp.chmod(exe, 0o444);
  t.after(() => fsp.chmod(exe, 0o666).catch(() => undefined));
  const blind = runningTest(testSupervisor(fakeSpawn().spawn), 'win32', async () => undefined);
  assert.equal(await blind([dir]), true);
  const named = runningTest(testSupervisor(fakeSpawn().spawn), 'win32', async () => [{ name: 'claude.exe', exe: exe.toUpperCase() }]);
  assert.equal(await named([dir]), true, 'by its program file, in any case');
  const other = runningTest(testSupervisor(fakeSpawn().spawn), 'win32', async () => [{ name: 'claude.exe', exe: 'C:\\Other\\claude.exe' }]);
  assert.equal(await other([dir]), false, 'the same name elsewhere is another program');
});

test('Windows: of a folder renamed aside the list is asked for its old name too; a list it cannot read counts as running', { skip: !WIN }, async (t) => {
  const { dir, exe } = await retiredCopy(path.join(await temp(t), 'programs'), false);
  const aside = `${dir}.trash-0123abcd`;
  await fsp.chmod(exe, 0o444);
  await fsp.rename(dir, aside);
  t.after(() => fsp.chmod(path.join(aside, path.relative(dir, exe)), 0o666).catch(() => undefined));
  const listed = (list: ProcessInfo[] | undefined) => runningTest(testSupervisor(fakeSpawn().spawn), 'win32', async () => list);
  assert.equal(await listed([{ name: 'claude.exe', exe }])([aside], false, [dir]), true, 'listed by the path it was started with');
  assert.equal(await listed([{ name: 'claude.exe', exe: 'C:\\Other\\claude.exe' }])([aside], false, [dir]), false);
  assert.equal(await listed(undefined)([aside], false, [dir]), true);
});

test('removeDir: renamed aside first and back again when something runs from it there or it is no longer the folder judged', async (t) => {
  const base = await temp(t);
  const dir = path.join(base, '2.1.0');
  await fsp.mkdir(path.join(dir, 'bin'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'bin', 'claude.exe'), 'x');
  const asked: string[][] = [];
  const startsLater = async (roots: string[]) => { asked.push(roots); return asked.length > 1; };
  assert.equal(await removeDir(dir, { running: startsLater }), false);
  assert.ok(asked[1]?.[0]?.startsWith(`${dir}.trash-`), 'looked at again where it was moved');
  assert.deepEqual(await fsp.readdir(base), ['2.1.0'], 'renamed back, nothing left aside');
  assert.equal(await fsp.readFile(path.join(dir, 'bin', 'claude.exe'), 'utf8'), 'x');

  assert.equal(await removeDir(dir, { running: async () => { throw new Error('unreadable'); } }), false, 'unknown: kept');
  assert.equal(await removeDir(dir, { running: async () => false }, 'another:folder:0'), false, 'not the folder judged: kept');
  assert.equal(await removeDir(path.join(base, 'gone'), { running: async () => false }), false);
  assert.ok(await exists(dir));
  assert.equal(await removeDir(dir, { running: async () => false }), true);
  assert.deepEqual(await fsp.readdir(base), []);
});

/** Lets the next `times` renames that `which` picks fail as Windows does while a scanner holds a file; returns how many did. */
function failRenames(t: TestContext, which: (from: string) => boolean, times: number) {
  const real = fsp.rename;
  const failed = { count: 0 };
  t.mock.method(fsp, 'rename', async (from: string, to: string) => {
    if (failed.count >= times || !which(from)) return real(from, to);
    failed.count++;
    throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
  });
  return failed;
}

test('removeDir: a program that started just before the rename is listed under the old path only (macOS, Windows) and keeps the folder', async (t) => {
  const base = await temp(t);
  const dir = path.join(base, 'programs', '2.1.0');
  await fsp.mkdir(path.join(dir, 'bin'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'bin', 'claude.exe'), 'x');
  const named = [{ asked: dir, listed: dir }];
  if (!WIN) { // the list names the real path (macOS: /private/var/…), the runtime asks by a link on the way
    await fsp.symlink(path.join(base, 'programs'), path.join(base, 'link'), 'dir');
    named.push({ asked: path.join(base, 'link', '2.1.0'), listed: await fsp.realpath(dir) });
  }
  for (const { asked, listed } of named) {
    let looks = 0;
    const list = async (): Promise<ProcessInfo[]> => (looks++ ? [{ name: 'claude.exe', exe: `${listed}/bin/claude.exe` }] : [{ name: 'launchd', exe: '/sbin/launchd' }]);
    assert.equal(await removeDir(asked, { running: runningTest(testSupervisor(fakeSpawn().spawn), 'darwin', list) }), false, `asked as ${asked}`);
    assert.ok(looks > 1, 'looked at again after the rename');
    assert.deepEqual(await fsp.readdir(path.join(base, 'programs')), ['2.1.0'], 'renamed back');
  }
});

test('removeDir: a rename back that fails for a moment is tried again; one that keeps failing leaves a folder that gets its name back at a later look while it is used', async (t) => {
  const programs = await temp(t);
  const { dir } = await retiredCopy(programs, false);
  const folder = path.dirname(dir);
  let looks = 0;
  const startsLater = async () => looks++ > 0;
  const moment = failRenames(t, (from) => from.includes('.trash-'), 2);
  assert.equal(await removeDir(dir, { running: startsLater }), false);
  assert.equal(moment.count, 2);
  assert.deepEqual(await fsp.readdir(folder), ['2.1.0'], 'back under its name');
  t.mock.restoreAll();

  looks = 0;
  failRenames(t, (from) => from.includes('.trash-'), Infinity);
  assert.equal(await removeDir(dir, { running: startsLater }), false);
  t.mock.restoreAll();
  const [aside] = await fsp.readdir(folder);
  assert.match(aside!, /^2\.1\.0\.trash-[0-9a-f]{8}$/);
  // The process is still listed under the path it was started with; nothing names the folder it lies in now.
  let runs = true;
  const running = async (_roots: string[], _live?: boolean, was: string[] = []) => runs && was.includes(dir);
  const deps = { programs, platform: process.platform, now: () => Date.now(), running };
  await fsp.mkdir(dir);
  await pruneOwn('claude', deps);
  assert.deepEqual((await fsp.readdir(folder)).sort(), ['2.1.0', aside], 'in use under its old name, which another folder has by now: kept aside');
  await fsp.rmdir(dir);
  await pruneOwn('claude', deps);
  assert.deepEqual(await fsp.readdir(folder), ['2.1.0'], 'in use: under its name again');
  assert.ok(await exists(path.join(dir, RETIRED_FILE)), 'and still retired');
  runs = false;
  await pruneOwn('claude', deps);
  assert.deepEqual(await fsp.readdir(folder), []);
});

/** Counts the files opened for writing. */
function countWrites(t: TestContext) {
  const real = fsp.open;
  const opened: string[] = [];
  t.mock.method(fsp, 'open', async (file: string, flags?: string, mode?: number) => { if (flags !== undefined && flags !== 'r') opened.push(file); return real(file, flags, mode); });
  return opened;
}

test('Windows: the PC\'s own copy is never opened for writing (a start in that moment would fail), nor one the process list names', { skip: !WIN }, async (t) => {
  const { dir, exe } = await retiredCopy(path.join(await temp(t), 'programs'), false);
  const opened = countWrites(t);
  const listed = (list: ProcessInfo[] | undefined) => runningTest(testSupervisor(fakeSpawn().spawn), 'win32', async () => list);
  const live = (list: ProcessInfo[]) => programRuns({ command: exe, prefixArgs: [], path: exe }, 'win32', listed(list));
  assert.equal(await live([{ name: 'claude.exe', exe: 'C:\\Other\\claude.exe' }]), false);
  assert.equal(await live([{ name: 'claude.exe', exe }]), true);
  assert.equal(await live([{ name: 'claude.exe' }]), true, 'a process whose file this PC does not show counts by its name');
  assert.equal(await listed([{ name: 'claude.exe', exe }])([dir]), true);
  assert.deepEqual(opened, []);
  assert.equal(await listed([])([dir]), false);
  assert.deepEqual(opened, [exe], 'before a removal the file itself is asked, where the list names nothing');
});

test('Windows: a program still running from a folder that was renamed (npm\'s leftover) is found, although the list names its old path', { skip: !WIN, timeout: 120_000 }, async (t) => {
  const { dir, exe } = await retiredCopy(path.join(await temp(t), 'programs'));
  const copy = await runFrom(t, exe);
  const leftover = path.join(path.dirname(dir), '.claude-code-x3kbzff3');
  await fsp.rename(dir, leftover);
  const running = runningTest(realSupervisor(), 'win32');
  assert.equal(await running([leftover]), true);
  assert.equal(await running([dir], true), true, 'the list still names the path it was started with');
  await copy.stop();
  await untilIdle(running, [leftover]);
  assert.equal(await running([leftover]), false);
});

test('pruneOwn: what an earlier removal left aside goes once nothing runs from it; a staging folder an hour old goes too', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'codex');
  const aside = path.join(folder, '0.179.0.trash-0123abcd');
  const staging = path.join(folder, '.staging-89abcdef');
  const fresh = path.join(folder, '.staging-01234567');
  for (const dir of [aside, staging, fresh]) await fsp.mkdir(dir, { recursive: true });
  const old = new Date(Date.now() - 2 * PRUNE_AFTER_MS);
  await fsp.utimes(staging, old, old);
  let busy = true;
  const deps = { programs, platform: process.platform, now: () => Date.now(), running: async () => busy };
  assert.deepEqual(await pruneOwn('codex', deps), []);
  assert.deepEqual((await fsp.readdir(folder)).sort(), ['.staging-01234567', '.staging-89abcdef', '0.179.0.trash-0123abcd'], 'in use, but half deleted (no mark): it never gets its name back');
  busy = false;
  assert.deepEqual(await pruneOwn('codex', deps), [staging]);
  assert.deepEqual(await fsp.readdir(folder), ['.staging-01234567'], 'a staging folder of an install that may still run stays');
});

// ---- the lock ----

const lockDeps = (programs: string, now: () => number = Date.now) => ({ programs, platform: process.platform, now });

/** The id of a process that ended. */
async function deadPid(): Promise<number> {
  const child = nodeSpawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
  await once(child, 'exit');
  return child.pid!;
}

async function oldLock(folder: string, pid: number, at: number, nonce = 'theirs') {
  await fsp.mkdir(folder, { recursive: true });
  const lock = path.join(folder, '.lock');
  await fsp.writeFile(lock, JSON.stringify({ pid, at: new Date(at).toISOString(), nonce }));
  await fsp.utimes(lock, new Date(at), new Date(at));
  return lock;
}

test('a lock whose holder ended and that stayed untouched is taken over; a fresh one is not; the holder leaves nothing behind', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const now = Date.now();
  await oldLock(folder, await deadPid(), now - LOCK_STALE_MS + 60_000);
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined, 'touched within the stale time: its holder may still work');
  await oldLock(folder, await deadPid(), now - LOCK_STALE_MS - 60_000);
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => {
    const body = JSON.parse(await fsp.readFile(path.join(folder, '.lock'), 'utf8')) as { pid: number; nonce: string };
    assert.equal(body.pid, process.pid);
    assert.match(body.nonce, /^[0-9a-f]{16}$/, 'the lock names its holder by a nonce of its own');
    return 'ran';
  }), 'ran');
  assert.deepEqual(await fsp.readdir(folder), [], 'no lock, no aside copy, no takeover guard left');
});

test('a stale lock whose process id still lives is taken over only when it stayed unchanged for the confirm time (a PC that slept)', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'codex');
  const t0 = Date.now();
  const lock = await oldLock(folder, process.pid, t0 - LOCK_STALE_MS - 60_000);
  let now = t0;
  const deps = lockDeps(programs, () => now);
  assert.equal(await withLock(deps, 'codex', async () => 'ran'), undefined, 'first seen stale: not yet');
  now = t0 + LOCK_CONFIRM_MS - 1_000;
  assert.equal(await withLock(deps, 'codex', async () => 'ran'), undefined);
  await fsp.utimes(lock, new Date(t0 + LOCK_CONFIRM_MS - 30_000), new Date(t0 + LOCK_CONFIRM_MS - 30_000)); // its holder woke and touched it
  now = t0 + LOCK_CONFIRM_MS;
  assert.equal(await withLock(deps, 'codex', async () => 'ran'), undefined, 'touched: its holder works');
  await fsp.utimes(lock, new Date(t0 - LOCK_STALE_MS - 60_000), new Date(t0 - LOCK_STALE_MS - 60_000));
  assert.equal(await withLock(deps, 'codex', async () => 'ran'), undefined, 'stale again: the confirm time starts anew');
  now = t0 + 2 * LOCK_CONFIRM_MS;
  assert.equal(await withLock(deps, 'codex', async () => 'ran'), 'ran', 'unchanged all that time: its holder hangs or the id was reused');
  assert.deepEqual(await fsp.readdir(folder), []);
});

test('a holder removes only its own lock: one another runtime took over meanwhile stays', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const lock = path.join(folder, '.lock');
  const theirs = JSON.stringify({ pid: 1, at: new Date().toISOString(), nonce: 'another' });
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => { await fsp.writeFile(lock, theirs); return 'ran'; }), 'ran');
  assert.equal(await fsp.readFile(lock, 'utf8'), theirs);
  assert.deepEqual(await fsp.readdir(folder), ['.lock']);
});

test('a takeover guard keeps a second runtime out; one left by an ended runtime goes after a minute', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const now = Date.now();
  await oldLock(folder, await deadPid(), now - LOCK_STALE_MS - 60_000);
  const guard = path.join(folder, '.lock.takeover');
  await fsp.writeFile(guard, 'someone');
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined, 'another runtime takes it over right now');
  assert.ok(await exists(guard));
  await fsp.utimes(guard, new Date(now - 120_000), new Date(now - 120_000));
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined, 'the left guard goes; the next look decides');
  assert.equal(await exists(guard), false);
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), 'ran');
  assert.deepEqual(await fsp.readdir(folder), []);
});

test('a left guard that cannot be read goes by its time (kept, it would block every later takeover)', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const now = Date.now();
  await oldLock(folder, await deadPid(), now - LOCK_STALE_MS - 60_000);
  const guard = path.join(folder, '.lock.takeover');
  await fsp.writeFile(guard, 'left');
  const real = fsp.readFile;
  t.mock.method(fsp, 'readFile', async (file: string, options?: 'utf8') => {
    if (file === guard || /^\.lock-[0-9a-f]{16}$/.test(path.basename(file))) throw Object.assign(new Error('EACCES: permission denied, open'), { code: 'EACCES' });
    return real(file, options as 'utf8');
  });
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined);
  assert.ok(await exists(guard), 'fresh: another runtime takes it over right now');
  await fsp.utimes(guard, new Date(now - 120_000), new Date(now - 120_000));
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined);
  assert.equal(await exists(guard), false, 'a minute old: gone');
  t.mock.restoreAll();
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), 'ran');
  assert.deepEqual(await fsp.readdir(folder), []);
});

test('a left guard that another runtime replaces between the look at it and its removal stays', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const now = Date.now();
  await oldLock(folder, await deadPid(), now - LOCK_STALE_MS - 60_000);
  const guard = path.join(folder, '.lock.takeover');
  await fsp.writeFile(guard, 'left');
  await fsp.utimes(guard, new Date(now - 120_000), new Date(now - 120_000));
  const real = fsp.stat;
  t.mock.method(fsp, 'stat', async (file: string, options?: { bigint: true }) => {
    const stat = await real(file, options as never);
    if (file === guard) { await fsp.unlink(guard); await fsp.writeFile(guard, 'another runtime'); }
    return stat;
  });
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), undefined);
  t.mock.restoreAll();
  assert.equal(await fsp.readFile(guard, 'utf8'), 'another runtime');
  assert.deepEqual((await fsp.readdir(folder)).sort(), ['.lock', '.lock.takeover']);
});

test('a lock that cannot be moved for a moment at the end is released all the same (left behind, the CLI counts as busy for 20 minutes)', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'claude');
  const failed = failRenames(t, (from) => path.basename(from) === '.lock', 2);
  assert.equal(await withLock(lockDeps(programs), 'claude', async () => 'ran'), 'ran');
  assert.equal(failed.count, 2);
  assert.deepEqual(await fsp.readdir(folder), []);
});

test('runtimes racing for a stale lock: never two holders at once, and nothing is left behind', async (t) => {
  const programs = await temp(t);
  const folder = path.join(programs, 'codex');
  const dead = await deadPid();
  for (let round = 0; round < 8; round++) {
    await oldLock(folder, dead, Date.now() - LOCK_STALE_MS - 60_000);
    let inside = 0;
    let most = 0;
    let ran = 0;
    const work = async () => { inside++; ran++; most = Math.max(most, inside); await sleep(25); inside--; return true; };
    await Promise.all(Array.from({ length: 6 }, () => withLock(lockDeps(programs), 'codex', work)));
    assert.equal(most, 1, `round ${round}: one holder at a time`);
    assert.ok(ran >= 1, `round ${round}: the stale lock was taken over`);
    assert.deepEqual(await fsp.readdir(folder), [], `round ${round}: no lock, aside copy or guard left`);
  }
});

// ---- installOwn: a retired folder chosen again ----

function ownRig(programs: string, answer: string) {
  const { spawn, calls } = fakeSpawn((call: SpawnCall) => {
    setImmediate(() => {
      if (call.args.at(-1) === '--version') call.child.stdout.write(answer);
      call.child.exit(0);
    });
  });
  const deps: OwnDeps = {
    supervisor: testSupervisor(spawn), programs, platform: process.platform, arch: process.arch, env: {}, now: () => Date.now(), running: async () => false,
  };
  return { deps, calls };
}

test('installOwn: a version folder retired earlier that is npm\'s latest again is chosen again once its program still names it', async (t) => {
  const programs = await temp(t);
  const dir = path.join(programs, 'claude', '2.1.360');
  const exe = ownPrograms(dir, 'claude', process.platform, process.arch)[0]!;
  await fsp.mkdir(path.dirname(exe), { recursive: true });
  await fsp.writeFile(exe, '');
  const mark = path.join(dir, RETIRED_FILE);
  await fsp.writeFile(mark, '');
  const npm = { command: 'npm', prefixArgs: [], path: 'npm' };

  const wrong = ownRig(programs, '2.1.359 (Claude Code)\n');
  assert.deepEqual(await installOwn('claude', '2.1.360', npm, wrong.deps), { ok: false, why: 'program' }, 'it names another version: not chosen');
  assert.ok(await exists(mark), 'still retired');

  const right = ownRig(programs, '2.1.360 (Claude Code)\n');
  assert.deepEqual(await installOwn('claude', '2.1.360', npm, right.deps), { ok: true, exe });
  assert.equal(await exists(mark), false, 'the mark went: the finder takes it and no prune removes it');
  assert.deepEqual(right.calls.map((call) => call.args.at(-1)), ['--version'], 'no npm install for a copy that is there');

  const again = ownRig(programs, 'never asked');
  assert.deepEqual(await installOwn('claude', '2.1.360', npm, again.deps), { ok: true, exe });
  assert.equal(again.calls.length, 0, 'not retired: taken as it is');
});

// ---- npm's leftovers beside a global package ----

const NPM_INSTALL = '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" install -g @anthropic-ai/claude-code@latest';

async function leftoverRig(t: TestContext) {
  const base = await temp(t);
  const scope = path.join(base, 'node_modules', '@anthropic-ai');
  const pkg = path.join(scope, 'claude-code');
  await fsp.mkdir(path.join(pkg, 'bin'), { recursive: true });
  await fsp.writeFile(path.join(pkg, 'bin', 'claude.exe'), 'new');
  const leftover = async (name: string, at = Date.now() - 7 * 24 * 3_600_000) => {
    const dir = path.join(scope, name);
    await fsp.mkdir(path.join(dir, 'bin'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'bin', 'claude.exe'), 'old');
    await fsp.utimes(dir, new Date(at), new Date(at)); // npm's rename keeps the old time: it says nothing
    return dir;
  };
  const state = { now: Date.now(), works: true, busy: false, procs: [] as ProcessInfo[] | undefined };
  const seen: LeftoversSeen = new Map();
  const deps = { platform: process.platform, now: () => state.now, running: async () => state.busy, processes: async () => state.procs };
  const prune = () => pruneLeftovers(pkg, '@anthropic-ai/claude-code', seen, async () => state.works, deps);
  return { scope, pkg, leftover, state, seen, prune };
}

test('npm\'s leftover goes only at a look an hour after this runtime first saw it – never by its own (old) time', async (t) => {
  const rig = await leftoverRig(t);
  const old = await rig.leftover('.claude-code-x3kbzff3');
  const t0 = rig.state.now;
  assert.deepEqual(await rig.prune(), [], 'first seen: kept, although its time is a week old');
  rig.state.now = t0 + 30 * 60_000;
  assert.deepEqual(await rig.prune(), [], 'half an hour later: kept');
  rig.state.now = t0 + PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [old]);
  assert.equal(await exists(old), false);
  assert.deepEqual(await fsp.readdir(rig.scope), ['claude-code'], 'gone whole, nothing left aside; the package stays');
  assert.equal(await fsp.readFile(path.join(rig.pkg, 'bin', 'claude.exe'), 'utf8'), 'new');
  assert.equal(rig.seen.size, 0);
});

test('npm\'s leftover: the hour starts anew when the folder or the package beside it changed (an update or rollback in flight)', async (t) => {
  const rig = await leftoverRig(t);
  const t0 = rig.state.now;
  const dir = await rig.leftover('.claude-code-ab12cd34');
  assert.deepEqual(await rig.prune(), []);
  await fsp.rm(dir, { recursive: true });
  await rig.leftover('.claude-code-ab12cd34', t0 - 3_600_000); // npm moved another copy aside under the same name
  rig.state.now = t0 + 30 * 60_000;
  assert.deepEqual(await rig.prune(), [], 'another folder: seen anew');
  rig.state.now = t0 + PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [], 'only half an hour since it was seen');
  await fsp.utimes(rig.pkg, new Date(), new Date(Date.now() + 1_000)); // the package was replaced or touched
  rig.state.now = t0 + 30 * 60_000 + PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [], 'the package changed: seen anew');
  rig.state.now = t0 + 30 * 60_000 + 2 * PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [dir]);
});

test('npm\'s leftover is kept while npm installs, the list is unknown, the package is missing or does not answer, or it runs', async (t) => {
  const rig = await leftoverRig(t);
  const t0 = rig.state.now;
  const dir = await rig.leftover('.claude-code-x3kbzff3');
  assert.deepEqual(await rig.prune(), []);
  rig.state.now = t0 + PRUNE_AFTER_MS;

  rig.state.procs = [{ name: 'node.exe', exe: 'C:\\Program Files\\nodejs\\node.exe', line: NPM_INSTALL }];
  assert.deepEqual(await rig.prune(), [], 'npm installs it right now');
  rig.state.procs = [{ name: 'node', exe: '/usr/bin/node', line: '/usr/bin/node /usr/lib/node_modules/npm/bin/npm-cli.js update --global' }];
  assert.deepEqual(await rig.prune(), [], 'any global npm install');
  rig.state.procs = [{ name: 'node.exe' }];
  assert.deepEqual(await rig.prune(), [], 'a Node.js process whose command line is hidden may be npm');
  rig.state.procs = undefined;
  assert.deepEqual(await rig.prune(), [], 'the process list is unknown');
  rig.state.procs = [{ name: 'node.exe', exe: 'C:\\Program Files\\nodejs\\node.exe', line: '"C:\\Program Files\\nodejs\\node.exe" C:\\work\\app\\node_modules\\npm\\bin\\npm-cli.js run build' }, { name: 'code.exe', line: 'code.exe --npm' }];
  rig.state.busy = true;
  assert.deepEqual(await rig.prune(), [], 'npm at other work does not hold it, but something runs from it');
  rig.state.busy = false;

  const pkgAside = `${rig.pkg}-moved`;
  await fsp.rename(rig.pkg, pkgAside);
  assert.deepEqual(await rig.prune(), [], 'the package is missing: npm is at it');
  await fsp.rename(pkgAside, rig.pkg);
  assert.deepEqual(await rig.prune(), [], 'back again: seen anew');
  rig.state.now = t0 + 2 * PRUNE_AFTER_MS;
  rig.state.works = false;
  assert.deepEqual(await rig.prune(), [], 'the package does not answer: the leftover may be what npm restores');
  rig.state.now = t0 + 2 * PRUNE_AFTER_MS + 30 * 60_000;
  rig.state.works = true;
  assert.deepEqual(await rig.prune(), [], 'and the hour starts anew');
  assert.ok(await exists(dir));
  rig.state.now = t0 + 3 * PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [dir]);
});

test('npm\'s leftovers: only its own pattern beside the package; another name, a file, another package stay', async (t) => {
  const rig = await leftoverRig(t);
  const t0 = rig.state.now;
  const mine = await rig.leftover('.claude-code-Ab12Cd34');
  const others = [await rig.leftover('.claude-code-ab12cd345'), await rig.leftover('.claude-code-ab12-d34'), await rig.leftover('.agent-sdk-ab12cd34'), await rig.leftover('claude-code-ab12cd34')];
  await fsp.writeFile(path.join(rig.scope, '.claude-code-ffffffff'), 'a file');
  const aside = path.join(rig.scope, '.claude-code-x3kbzff3.trash-0123abcd');
  await fsp.mkdir(aside);
  rig.state.busy = true;
  assert.deepEqual(await rig.prune(), []);
  assert.ok(await exists(aside), 'left aside earlier, but something runs from it');
  rig.state.busy = false;
  rig.state.now = t0 + PRUNE_AFTER_MS;
  assert.deepEqual(await rig.prune(), [mine]);
  assert.equal(await exists(aside), false, 'what an earlier removal left aside goes once nothing runs from it');
  for (const dir of others) assert.ok(await exists(dir), path.basename(dir));
  assert.ok(await exists(path.join(rig.scope, '.claude-code-ffffffff')));
});
