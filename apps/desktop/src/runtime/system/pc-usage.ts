// What all of Autark holds on this PC, every company together (18.12.2026, the memory budget – system/pc-memory.ts asks at
// most once a minute, and only while turns work). Measured on teydra-server: 94 processes, 4.8 GB, two thirds of it engines and
// what they started; no single process shows it, so the list of all processes is read once and summed along the trees.
// - Windows: the private bytes (commit) of each process – what the PC runs out of; elsewhere the resident memory (ps).
// - A company is its main process and everything below it. The person's browsers stay out, also one an agent opened
//   (supervisor.ts treeWithoutBrowsers): they are not Autark's memory, and closing them is the person's decision.
// - A command is what an engine started, or the shell tool (tools/builtin/files.ts – on Windows below the app's broker).
// Owns: that list, its parsing and the sums. Never: ends or signals a process.

import path from 'node:path';
import { execFile } from '../../host/child-process.ts';
import { treeWithoutBrowsers } from './supervisor.ts';

export interface UsageRow { pid: number; parent: number; name: string; bytes: number; created?: number }

/** The command that takes most: its top process, the biggest program in it, and the engine it runs under (none: the shell tool). */
export interface HeavyCommand { runtime: number; engine?: number; pid: number; name: string; bytes: number }
export interface PcUsage { bytes: number; heavy?: HeavyCommand }

const WINDOWS_LIST = "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,PrivatePageCount,Name | ForEach-Object { '{0} {1} {2} {3} {4}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.PrivatePageCount, $_.Name }";
const APP = /^(autark|electron)/i;
const BROKER = /^autarkdesktopbroker/i;
const SHELL = /^(pwsh|powershell|cmd|sh|bash|dash|zsh)(\.exe)?$/i;

export function parseUsage(text: string, platform: NodeJS.Platform): UsageRow[] {
  return text.split(/\r?\n/).flatMap((line): UsageRow[] => {
    if (platform === 'win32') {
      const found = /^\s*(\d+) (\d+) (\d+) (\d+) (.*\S)/.exec(line);
      return found ? [{ pid: Number(found[1]), parent: Number(found[2]), created: Number(found[3]), bytes: Number(found[4]), name: found[5]! }] : [];
    }
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*\S)/.exec(line);
    return found ? [{ pid: Number(found[1]), parent: Number(found[2]), bytes: Number(found[3]) * 1024, name: path.posix.basename(found[4]!) }] : [];
  });
}

/** What the companies with these runtime processes hold together, and the heaviest command among theirs. */
export function usageOf(list: readonly UsageRow[], runtimes: readonly number[]): PcUsage {
  const rows = new Map(list.map((row) => [row.pid, row]));
  const childrenOf = (parent: UsageRow) => list.filter((row) => row.parent === parent.pid && row.pid !== parent.pid && (row.created ?? 0) >= (parent.created ?? 0));
  const held = new Set<number>();
  let heavy: HeavyCommand | undefined;
  for (const pid of runtimes) {
    const runtime = rows.get(pid);
    if (!runtime) continue;
    let top = runtime; // the app's main process is above its runtime; headless there is only the runtime
    for (let above = rows.get(top.parent); above && APP.test(above.name) && (above.created ?? 0) <= (top.created ?? 0) && above !== runtime; above = rows.get(top.parent)) top = above;
    for (const own of treeWithoutBrowsers(list, top.pid)) held.add(own);
    for (const child of childrenOf(runtime)) {
      const below = childrenOf(child);
      const isCommand = SHELL.test(child.name) || (BROKER.test(child.name) && below.some((row) => SHELL.test(row.name)));
      if (!isCommand && (BROKER.test(child.name) || APP.test(child.name))) continue;
      for (const command of isCommand ? [child] : below) {
        const tree = treeWithoutBrowsers(list, command.pid).flatMap((own) => rows.get(own) ?? []);
        const bytes = tree.reduce((sum, row) => sum + row.bytes, 0);
        if (!tree.length || bytes <= (heavy?.bytes ?? 0)) continue;
        const biggest = tree.reduce((most, row) => (row.bytes > most.bytes ? row : most));
        heavy = { runtime: pid, ...(isCommand ? {} : { engine: child.pid }), pid: command.pid, name: biggest.name, bytes };
      }
    }
  }
  return { bytes: [...held].reduce((sum, pid) => sum + (rows.get(pid)?.bytes ?? 0), 0), ...(heavy ? { heavy } : {}) };
}

/** One reading of the whole PC; undefined when the list could not be read. */
export function readUsage(runtimes: readonly number[], platform: NodeJS.Platform = process.platform): Promise<PcUsage | undefined> {
  const [command, args] = platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST]] as const
    : ['ps', ['-A', '-o', 'pid=,ppid=,rss=,comm=']] as const;
  return new Promise((resolve) => {
    execFile(command, [...args], { encoding: 'utf8', timeout: 20_000, windowsHide: true, maxBuffer: 4 * 1024 ** 2 }, (error, stdout) => {
      const list = error ? [] : parseUsage(String(stdout), platform);
      resolve(list.length ? usageOf(list, runtimes) : undefined);
    });
  });
}
