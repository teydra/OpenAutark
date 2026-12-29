// 22.12.2026: whether something on this PC runs a program from a folder (an own CLI copy, npm's leftover, the PC's CLI),
// for engines/cli-own.ts and engines/cli-update.ts: nothing is removed or replaced while any process runs from it – any
// runtime, the person's own terminal. Windows by the process list and, before a removal, by the file a running program keeps
// busy; Linux by /proc; macOS by ps and lsof. Folders and programs count also by their real path (a link on the way).
// Anything this cannot read counts as running.
// Owns: the process list, the "something runs from here" test. Never: removes, installs or decides anything.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { Supervisor } from '../system/supervisor.ts';
import type { Executable } from '../accounts/executables.ts';
import { runCli } from '../accounts/cli.ts';

/**
 * True when a process runs a program from inside one of these folders or files (any runtime, any user process of this PC).
 * `live`: a copy anything may start right now, not one about to be removed: asking must not get in the way of that start.
 * `was`: the names a renamed folder had before: a process may be listed there still. Only the list is asked for them, because
 * another copy may stand there by now.
 */
export type RunningTest = (roots: string[], live?: boolean, was?: string[]) => Promise<boolean>;

/** A process of this PC: its name, its program file where the system names it, its command line. */
export interface ProcessInfo { name?: string; exe?: string; line?: string }
/** Every process of this PC; undefined when the list cannot be read whole. */
export type Processes = () => Promise<ProcessInfo[] | undefined>;

/** Windows: the files a process runs or loads, which a running one keeps from being opened for writing. */
const PROGRAM = /\.(exe|dll|node)$/i;
const program = (file: string): Executable => ({ command: file, prefixArgs: [], path: file });

/** The program files (.exe, .dll, .node) inside these folders or files; undefined when they cannot be read or are too many. */
async function programsIn(roots: string[], max = 2_000): Promise<string[] | undefined> {
  const found: string[] = [];
  for (const root of roots) {
    const stat = await fsp.stat(root).catch(() => undefined);
    if (!stat) continue;
    if (stat.isFile()) { found.push(root); continue; }
    const entries = await fsp.readdir(root, { recursive: true, withFileTypes: true }).then((all) => all, (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? [] : undefined));
    if (!entries) return undefined;
    for (const entry of entries) {
      if (entry.isFile() && PROGRAM.test(entry.name)) found.push(path.win32.join(entry.parentPath, entry.name));
      if (found.length > max) return undefined;
    }
  }
  return found;
}

/** Windows: one line per process, name|program|command line, then END (no END: the list is not whole). */
const PROCESS_LINES = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}' -f $_.Name, $_.ExecutablePath, ($_.CommandLine -replace '[\\r\\n]+', ' ') }; 'END'";
const LIST_BYTES = 16 * 1024 * 1024;

/**
 * macOS: the files each process runs and loads, by where they lie now (-d txt; -b: it never waits for a disk that hangs).
 * Without root it names this user's processes only: another user's program started by its bare name stays unseen.
 */
const LSOF = ['-nP', '-b', '-w', '-d', 'txt', '-Fpn'];

/** This PC's processes: Windows by PowerShell, Linux from /proc, macOS by ps and lsof (all but /proc through the supervisor). */
export function processes(supervisor: Supervisor, platform: NodeJS.Platform = process.platform): Processes {
  const run = (command: string, args: string[], timeoutMs: number, options: { env?: NodeJS.ProcessEnv; codes?: number[] } = {}) => runCli(supervisor, program(command), args, { timeoutMs, owner: 'cli-prune', maxBytes: LIST_BYTES, env: options.env }).then(
    (result) => ((options.codes ?? [0]).includes(result.code ?? -1) && !result.timedOut && result.stdout.length < LIST_BYTES ? result.stdout : undefined), () => undefined);
  return async () => {
    if (platform === 'win32') {
      const text = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROCESS_LINES], 60_000);
      const lines = text?.split(/\r?\n/) ?? [];
      const end = lines.findIndex((line) => line.trim() === 'END');
      if (end <= 0) return undefined;
      return lines.slice(0, end).flatMap((line) => {
        const first = line.indexOf('|');
        const second = line.indexOf('|', first + 1);
        if (first < 0 || second < 0) return [];
        return [{ name: line.slice(0, first) || undefined, exe: line.slice(first + 1, second) || undefined, line: line.slice(second + 1).trim() || undefined }];
      });
    }
    if (platform === 'linux') {
      const pids = await fsp.readdir('/proc').catch(() => undefined);
      if (!pids) return undefined;
      const list: ProcessInfo[] = [];
      for (const pid of pids) {
        if (!/^\d+$/.test(pid)) continue;
        const exe = await fsp.readlink(`/proc/${pid}/exe`).then((one) => one.replace(/ \(deleted\)$/, ''), () => undefined);
        const line = await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').then((one) => one.split('\0').join(' ').trim(), () => undefined);
        const name = await fsp.readFile(`/proc/${pid}/comm`, 'utf8').then((one) => one.trim(), () => undefined);
        list.push({ name, exe, line });
      }
      return list.length ? list : undefined;
    }
    // ps names a program as it was started: by its bare name ("codex" from Homebrew) without a folder, and by its old path
    // once the folder was renamed. So lsof is asked too. Both write a name like "Jörg" readably only in a UTF-8 locale, which
    // an app started from the Finder does not have (measured on macOS 15, 22.12.2026).
    const env = { ...process.env, LC_ALL: 'en_US.UTF-8' };
    const [comm, command, files] = await Promise.all([
      ...['comm', 'command'].map((field) => run('/bin/ps', ['-axww', '-o', `pid=,${field}=`], 10_000, { env })),
      run('/usr/sbin/lsof', LSOF, 10_000, { env, codes: [0, 1] }), // 1: one process it could not tell about
    ]);
    if (!comm || !command) return undefined;
    const open = files?.split('\n') ?? [];
    if (!open.includes(`p${process.pid}`)) return undefined; // a list without this runtime itself is not whole
    const byPid = new Map<string, ProcessInfo>();
    const each = (text: string, put: (one: ProcessInfo, value: string) => void) => {
      for (const line of text.split('\n')) {
        const parts = /^\s*(\d+)\s+(.*\S)\s*$/.exec(line);
        if (!parts) continue;
        const one = byPid.get(parts[1]!) ?? {};
        put(one, parts[2]!);
        byPid.set(parts[1]!, one);
      }
    };
    each(comm, (one, value) => { one.exe = value; one.name = path.posix.basename(value); });
    each(command, (one, value) => { one.line = value; });
    return [...byPid.values(), ...open.filter((line) => line.startsWith('n/')).map((line) => ({ exe: line.slice(1) }))];
  };
}

/** The folders or files, each also as its real path (a link on the way: /home → /var/home). */
async function withReal(roots: string[]): Promise<string[]> {
  const real = await Promise.all(roots.map((root) => fsp.realpath(root).catch(() => root)));
  return [...new Set([...roots, ...real])];
}

/**
 * Windows: the process list first, by the file each process runs. It cannot tell alone: a process stays listed under the path
 * it was started with, also once its folder was renamed (npm's leftover: its claude.exe still counts under claude-code\bin).
 * So before a removal each program file is asked too: one that runs or is loaded cannot be opened for writing – EBUSY
 * (measured 22.12.2026 with a copy of node.exe: running, 'r+' gives EBUSY; plain read, append and an exclusive read do not).
 * While that open lasts (0.3 ms, for codex.exe up to 0.1 s) Windows refuses to start or load the file. So nothing is opened
 * where the list names a process already, nor for a `live` copy (there only on a PC whose list cannot be read).
 * A file that cannot be written anyway (EPERM, EACCES: read-only, another's folder) says nothing that way, also while it
 * runs; for such files the list decides: a process whose file it does not name, by its name, and for a library one that names
 * these folders on its command line.
 */
async function runsOnWindows(roots: string[], list: Processes, live: boolean, was: string[]): Promise<boolean> {
  const files = await programsIn(roots);
  if (!files) return true;
  if (!files.length && !live) return false;
  const found = await list().catch(() => undefined);
  const lower = (text: string) => text.toLowerCase();
  // Each also by its long real path: a folder named in short form (C:\Users\RUNNER~1\…) is listed by its long one.
  const folders = [...await withReal(roots), ...was].map(lower);
  const inside = (file: string) => folders.some((root) => file === root || file.startsWith(`${root}\\`));
  if (found?.some((one) => one.exe !== undefined && inside(lower(one.exe)))) return true;
  const unnamed = (programs: string[]) => {
    const names = new Set(programs.filter((file) => /\.exe$/i.test(file)).map((file) => lower(path.win32.basename(file))));
    return found?.some((one) => one.exe === undefined && names.has(lower(one.name ?? ''))) ?? true;
  };
  if (live && found) return unnamed(files);
  const blocked: string[] = [];
  for (const file of files) {
    try { await (await fsp.open(file, 'r+')).close(); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EBUSY') return true;
      if (code !== 'ENOENT') blocked.push(file);
    }
  }
  if (!blocked.length) return false;
  if (!found || unnamed(blocked)) return true;
  const library = blocked.some((file) => !/\.exe$/i.test(file));
  return library && found.some((one) => one.line !== undefined && folders.some((root) => lower(one.line!).includes(root)));
}

/**
 * Windows: see runsOnWindows. Linux: a process's /proc/<pid>/exe (always the real path) lies inside a folder; macOS: ps names
 * a program from inside it, or lsof a file it runs or loads. The folders count also by their real path. Before a removal a
 * command line that names a file inside counts too: Kimi Code and Gemini CLI are scripts that node runs, and in a phone's Linux
 * /proc/<pid>/exe can name what started the program (28.12.2026). Anything this cannot read counts as running.
 */
export function runningTest(supervisor: Supervisor, platform: NodeJS.Platform = process.platform, list: Processes = processes(supervisor, platform)): RunningTest {
  return async (roots, live = false, was = []) => {
    if (platform === 'win32') return runsOnWindows(roots, list, live, was);
    const found = await list().catch(() => undefined);
    if (!found) return true;
    const all = [...await withReal(roots), ...was];
    const inside = (file: string) => all.some((root) => file === root || file.startsWith(root.endsWith('/') ? root : `${root}/`));
    return found.some((one) => (one.exe !== undefined && inside(one.exe)) || (!live && platform === 'linux' && all.some((root) => one.line?.includes(`${root}/`))));
  };
}

/** The package a file inside npm's node_modules belongs to (…/node_modules/@openai/codex); undefined outside one. */
function packageOf(file: string): string | undefined {
  const marker = '/node_modules/';
  const at = file.indexOf(marker);
  if (at < 0) return undefined;
  const rest = file.slice(at + marker.length).split('/');
  const depth = rest[0]?.startsWith('@') ? 2 : 1;
  return rest.length > depth ? [file.slice(0, at + marker.length - 1), ...rest.slice(0, depth)].join('/') : undefined;
}

/**
 * True when something on this PC runs this copy of a CLI (any runtime, the person's own terminal): its program, or for a
 * Node.js script (`node …/@openai/codex/bin/codex.js`) any program inside its package, where the native build runs. Off
 * Windows also by its real path: a link (/usr/local/bin/codex) names no process, its target's package does. An unreadable
 * answer counts as not running – this only decides whether to wait.
 */
export async function programRuns(exe: Executable, platform: NodeJS.Platform, running: RunningTest): Promise<boolean> {
  const { dirname, isAbsolute } = platform === 'win32' ? path.win32 : path.posix;
  const script = exe.prefixArgs.find((part) => isAbsolute(part));
  const roots = [script ? dirname(dirname(script)) : exe.command];
  if (platform !== 'win32') {
    const real = await fsp.realpath(script ?? exe.command).catch(() => undefined);
    if (real) roots.push(packageOf(real) ?? (script ? dirname(dirname(real)) : real));
  }
  return running(roots, true).catch(() => false);
}
