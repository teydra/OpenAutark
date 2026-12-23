// What all of Autark holds on this PC, every company together (18.12.2026, the memory budget – system/pc-memory.ts asks at
// most once a minute, and only while turns work). Measured on teydra-server: 94 processes, 4.8 GB, two thirds of it engines and
// what they started; no single process shows it, so the list of all processes is read once and summed along the trees.
// - Windows: the private bytes (commit) of each process – what the PC runs out of; elsewhere the resident memory (ps).
// - A company is its main process and everything below it. The person's browsers stay out, also one an agent opened
//   (supervisor.ts treeWithoutBrowsers): they are not Autark's memory.
// - What may be a command (commandsOf): a direct child of a runtime, or a shell some program below that child started – an
//   engine's shell, the shell below the app's broker (tools/builtin/files.ts). The list shows no more than that: an App's
//   server behind `cmd /c` looks the same. Which of them is a turn's command only the company they belong to knows
//   (agents/runaway.ts).
// - What a process has done so far (2.1.204): its processor time and, on Windows, all data it read, wrote or sent. Whether a
//   command still works shows in what these grew by (agents/quiet-commands.ts, over familyOf).
// Owns: that list, its parsing and the sums. Never: ends or signals a process.

import path from 'node:path';
import { execFile } from '../../host/child-process.ts';
import { treeWithoutBrowsers } from './supervisor.ts';

/** `cpuMs`: its processor time so far (ps on Linux counts whole seconds); `ioBytes`: what it read, wrote and sent so far (Windows only). */
export interface UsageRow { pid: number; parent: number; name: string; bytes: number; created?: number; cpuMs?: number; ioBytes?: number }

/**
 * What may be a command: its top process `pid` (`created`: its start on Windows, which tells a reused pid), the biggest program in
 * it, what it holds, and the runtime's direct child it runs under (`root`; `pid` itself when it is that child).
 */
export interface HeavyCommand { runtime: number; root: number; pid: number; created?: number; name: string; bytes: number }
/** `heavy`: everything that may be a command, biggest first. */
export interface PcUsage { bytes: number; heavy: HeavyCommand[] }

const WINDOWS_LIST = "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,PrivatePageCount,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount,OtherTransferCount,Name | ForEach-Object { '{0} {1} {2} {3} {4} {5} {6}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.PrivatePageCount, [long]($_.KernelModeTime / 10000 + $_.UserModeTime / 10000), [long]($_.ReadTransferCount + $_.WriteTransferCount + $_.OtherTransferCount), $_.Name }";
/** A listing that takes longer is given up. */
export const LIST_TIMEOUT_MS = 20_000;
const APP = /^(autark|electron)/i;
const BROKER = /^autarkdesktopbroker/i;
const SHELL = /^(pwsh|powershell|cmd|sh|bash|dash|zsh)(\.exe)?$/i;

export function parseUsage(text: string, platform: NodeJS.Platform): UsageRow[] {
  return text.split(/\r?\n/).flatMap((line): UsageRow[] => {
    if (platform === 'win32') {
      const found = /^\s*(\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (.*\S)/.exec(line);
      return found ? [{ pid: Number(found[1]), parent: Number(found[2]), created: Number(found[3]), bytes: Number(found[4]), cpuMs: Number(found[5]), ioBytes: Number(found[6]), name: found[7]! }] : [];
    }
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(.*\S)/.exec(line); // time: [[days-]hours:]minutes:seconds
    if (!found) return [];
    const [days, hours, minutes, seconds] = found.slice(4, 8).map((part) => Number(part ?? 0)) as [number, number, number, number];
    return [{ pid: Number(found[1]), parent: Number(found[2]), bytes: Number(found[3]) * 1024, cpuMs: Math.round((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000), name: path.posix.basename(found[8]!) }];
  });
}

/** The processes `row` started that run now; a child older than its parent is another's (a reused pid). */
function childrenOf(list: readonly UsageRow[], row: UsageRow): UsageRow[] {
  return list.filter((child) => child.parent === row.pid && child.pid !== row.pid && (child.created ?? 0) >= (row.created ?? 0));
}

/**
 * The shells a program below `root` started – each is a command with all below it. Shells above the first program are how
 * `root` itself was started, and what runs below a browser is the browser's.
 */
function shellsBelow(list: readonly UsageRow[], root: UsageRow): UsageRow[] {
  const left = new Set(treeWithoutBrowsers(list, root.pid));
  const shells: UsageRow[] = [];
  const open = [{ row: root, program: !SHELL.test(root.name) }];
  for (const { row, program } of open) { // the loop also visits what it adds
    for (const child of childrenOf(list, row)) {
      if (!left.delete(child.pid)) continue;
      const shell = SHELL.test(child.name);
      if (shell && program) shells.push(child);
      else open.push({ row: child, program: program || !shell });
    }
  }
  return shells;
}

/** A command's processes, its top one first, without browsers and what they started. */
export function processesOf(list: readonly UsageRow[], pid: number): UsageRow[] {
  const rows = new Map(list.map((row) => [row.pid, row]));
  return treeWithoutBrowsers(list, pid).flatMap((one) => rows.get(one) ?? []);
}

/**
 * All processes of a started command, by pid: its top one and everything below it, a browser too (it works for the command), and
 * those of `before` (an earlier look) that still run although the process between them and the top is gone. Empty when the top
 * one is not in the list.
 */
export function familyOf(list: readonly UsageRow[], pid: number, before: Iterable<UsageRow> = []): Map<number, UsageRow> {
  const rows = new Map(list.map((row) => [row.pid, row]));
  const top = rows.get(pid);
  const family = new Map<number, UsageRow>();
  if (!top) return family;
  const open = [top, ...[...before].flatMap((old) => { const row = rows.get(old.pid); return row && row.created === old.created ? [row] : []; })];
  for (const row of open) { // the loop also visits what it adds
    if (family.has(row.pid)) continue;
    family.set(row.pid, row);
    open.push(...childrenOf(list, row));
  }
  return family;
}

/** Everything below this runtime that may be a command, biggest first. The broker is never one: what it was given to run is. */
export function commandsOf(list: readonly UsageRow[], runtime: number): HeavyCommand[] {
  const top = list.find((row) => row.pid === runtime);
  if (!top) return [];
  return childrenOf(list, top).filter((root) => BROKER.test(root.name) || !APP.test(root.name)).flatMap((root) => [...(BROKER.test(root.name) ? [] : [root]), ...shellsBelow(list, root)].flatMap((row): HeavyCommand[] => {
    const tree = processesOf(list, row.pid);
    if (!tree.length) return []; // a browser
    const biggest = tree.reduce((most, one) => (one.bytes > most.bytes ? one : most));
    return [{
      runtime, root: root.pid, pid: row.pid, ...(row.created !== undefined ? { created: row.created } : {}),
      name: biggest.name, bytes: tree.reduce((sum, one) => sum + one.bytes, 0),
    }];
  })).sort((a, b) => b.bytes - a.bytes);
}

/** What the companies with these runtime processes hold together, and what among it may be a command. */
export function usageOf(list: readonly UsageRow[], runtimes: readonly number[]): PcUsage {
  const rows = new Map(list.map((row) => [row.pid, row]));
  const held = new Set<number>();
  for (const pid of runtimes) {
    const runtime = rows.get(pid);
    if (!runtime) continue;
    let top = runtime; // the app's main process is above its runtime; headless there is only the runtime
    for (let above = rows.get(top.parent); above && APP.test(above.name) && (above.created ?? 0) <= (top.created ?? 0) && above !== runtime; above = rows.get(top.parent)) top = above;
    for (const own of treeWithoutBrowsers(list, top.pid)) held.add(own);
  }
  return { bytes: [...held].reduce((sum, pid) => sum + (rows.get(pid)?.bytes ?? 0), 0), heavy: runtimes.flatMap((pid) => commandsOf(list, pid)).sort((a, b) => b.bytes - a.bytes) };
}

/** All processes of this PC now; undefined when they could not be listed. */
export function listProcesses(platform: NodeJS.Platform = process.platform): Promise<UsageRow[] | undefined> {
  const [command, args] = platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST]] as const
    : ['ps', ['-A', '-o', 'pid=,ppid=,rss=,time=,comm=']] as const;
  return new Promise((resolve) => {
    execFile(command, [...args], { encoding: 'utf8', timeout: LIST_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 ** 2 }, (error, stdout) => {
      const list = error ? [] : parseUsage(String(stdout), platform);
      resolve(list.length ? list : undefined);
    });
  });
}
