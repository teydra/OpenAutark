// adb's server as a program on this PC: does it answer, which process holds its port, and ending that process.
// On 23.12.2026 it hung: its port still took connections, but no command got an answer. So a connection says nothing about its
// health; `host:version` does – a request the server answers by itself, without a phone, also while it moves a large file.
// Owns: that question, the port's holder (Windows: PowerShell, Linux: /proc, macOS: lsof; on a phone the server's own command
// line, because Android shows an app no list of sockets) and the end of exactly that process.
// Never: decides when it is ended (adb-repair.ts), or ends a program that is not adb.

import net from 'node:net';
import path from 'node:path';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { execFile } from '../../host/child-process.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { adbServerAt, SOCKET_FILE, type AdbServerAt } from './adb-exec.ts';

/** `silent`: something takes the connection and does not answer as adb does. `none`: nobody takes it. */
export type ServerSays = 'answers' | 'silent' | 'none';
/** The process that holds the server's port; `created`: its start on Windows, so that a reused pid is not ended. */
export interface ServerHolder { pid: number; name: string; created?: number }

/** What adb-repair.ts needs from the server; tests give a fake one, so that no test reaches the real port. */
export interface AdbServer {
  /** Where it listens, in words for a message ("port 5037"). */
  where: string;
  says(timeoutMs: number): Promise<ServerSays>;
  holder(): Promise<ServerHolder | undefined>;
  /** Ends exactly this process; false: it could not be ended. */
  end(holder: ServerHolder): Promise<boolean>;
}

/** The adb server the commands of this process go to. */
export function adbServer(supervisor: Pick<Supervisor, 'endListed'>, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): AdbServer {
  const at = adbServerAt(env);
  return {
    where: 'path' in at ? 'its socket file' : `port ${at.port}`,
    says: (timeoutMs) => askServer(at, timeoutMs),
    holder: () => serverHolder(at, platform),
    end: async (holder) => isAdb(holder) && (await supervisor.endListed([holder])) > 0,
  };
}

/** Asks the server its version. A server that hangs takes the connection, because the system does that for it, and stays silent.
 *  A timer runs before what has arrived is read. So one that comes late says that this process stood still (a PC short of memory),
 *  not that the server did: then it waits a little longer, a few times at most, and a healthy server is not taken for a hung one. */
export function askServer(at: AdbServerAt, timeoutMs: number): Promise<ServerSays> {
  return new Promise((resolve) => {
    let taken = false;
    let said = '';
    let timer: ReturnType<typeof setTimeout>;
    let more = 8;
    const socket = net.connect(at);
    const end = (says: ServerSays) => { clearTimeout(timer); socket.destroy(); resolve(says); };
    const wait = (ms: number): void => {
      const due = performance.now() + ms;
      timer = setTimeout(() => { if (performance.now() - due > 100 && more-- > 0) wait(250); else end('silent'); }, ms);
    };
    wait(timeoutMs);
    socket.once('connect', () => { taken = true; socket.write('000chost:version'); });
    socket.on('data', (chunk: Buffer) => {
      said += chunk.toString('latin1');
      if (said.length >= 4) end(/^(OKAY|FAIL)/.test(said) ? 'answers' : 'silent');
    });
    socket.on('error', () => end(taken ? 'silent' : 'none'));
    socket.once('close', () => end(taken ? 'silent' : 'none'));
  });
}

/** Only adb itself, under its own name: another program on that port is somebody's, also when it does not answer. */
export function isAdb(holder: ServerHolder): boolean {
  return /^adb(\.exe)?$/i.test(holder.name);
}

export async function serverHolder(at: AdbServerAt, platform: NodeJS.Platform = process.platform): Promise<ServerHolder | undefined> {
  try {
    if ('path' in at) return await holderByCommand(`${SOCKET_FILE}${at.path}`);
    if (platform === 'win32') return parseWindowsHolder(await output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsHolder(at.port)]));
    if (platform === 'darwin') return parseLsof(await output('/usr/sbin/lsof', ['-nP', `-iTCP:${at.port}`, '-sTCP:LISTEN', '-Fpc']));
    return await holderByPort(at.port);
  } catch { return undefined; }
}

/** Far above the slowest look measured (11 s on a loaded PC): giving up leaves the hung server where it is. */
const LOOKUP_MS = 30_000;
function output(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', timeout: LOOKUP_MS, windowsHide: true }, (_error, stdout) => resolve(String(stdout ?? '')));
  });
}

/** One line per listener: pid, start (as supervisor.ts endListed compares it; 0: not ours to see), address, name. Through netstat:
 *  on a PC short of memory this takes about 4 s, Get-NetTCPConnection took 9 (medians of six in alternation, 23.12.2026). The word
 *  for "listening" is in the system's language, so a listener is known by its other end, port 0. */
function windowsHolder(port: number): string {
  return `foreach ($line in (& (Join-Path $env:SystemRoot 'System32\\netstat.exe') -ano)) {
  if ($line -notmatch '^\\s*TCP\\s+(\\S+):${port}\\s+\\S+:0\\s.*\\s(\\d+)\\s*$') { continue }
  $at = $Matches[1].Trim('[', ']'); $made = 0
  try {
    $process = [Diagnostics.Process]::GetProcessById([int]$Matches[2])
    try { $made = ([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds() } catch { }
    '{0} {1} {2} {3}' -f $process.Id, $made, $at, $process.ProcessName
  } catch { }
}`;
}

/** Two programs can hold one port at different addresses: 127.0.0.1, where adb is asked, goes to the one that names it. */
export function parseWindowsHolder(text: string): ServerHolder | undefined {
  const rows = text.split(/\r?\n/).flatMap((line) => {
    const found = /^\s*(\d+) (\d+) (\S+) (.*\S)/.exec(line);
    return found ? [{ at: found[3]!, holder: { pid: Number(found[1]), created: Number(found[2]), name: found[4]! } }] : [];
  });
  return ['127.0.0.1', '0.0.0.0', '::'].flatMap((at) => rows.filter((row) => row.at === at))[0]?.holder;
}

/** lsof -F: a line `p<pid>` and below it `c<command>`. */
export function parseLsof(text: string): ServerHolder | undefined {
  const found = /^p(\d+)\r?\nc(.+)$/m.exec(text);
  return found ? { pid: Number(found[1]), name: found[2]!.trim() } : undefined;
}

/** The inodes of the sockets that listen at this port on 127.0.0.1 or on every address, from /proc/net/tcp or tcp6. */
export function listeningInodes(table: string, port: number): string[] {
  const local = `:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  return table.split('\n').flatMap((line) => {
    const parts = line.trim().split(/\s+/);
    const at = parts[1] ?? '';
    return parts[3] === '0A' && at.endsWith(local) && /^(0100007F|0+|0{16}FFFF00000100007F)$/.test(at.slice(0, -local.length)) ? [parts[9]!] : [];
  });
}

async function holderByPort(port: number): Promise<ServerHolder | undefined> {
  const tables = await Promise.all(['/proc/net/tcp', '/proc/net/tcp6'].map((file) => readFile(file, 'utf8').catch(() => '')));
  const sockets = new Set(tables.flatMap((table) => listeningInodes(table, port)).map((inode) => `socket:[${inode}]`));
  if (!sockets.size) return undefined;
  return await eachProcess(async (pid) => {
    const files = await readdir(`/proc/${pid}/fd`); // another user's process: refused, and it could not be ended either
    for (const file of files) {
      if (sockets.has(await readlink(`/proc/${pid}/fd/${file}`).catch(() => ''))) return await programOf(pid);
    }
    return undefined;
  });
}

/** Its file's name; a program may call its process anything. Replaced by an update while it runs, Linux adds "(deleted)". */
async function programOf(pid: number): Promise<string> {
  const file = await readlink(`/proc/${pid}/exe`).catch(() => '');
  return file ? path.posix.basename(file.replace(/ \(deleted\)$/, '')) : (await readFile(`/proc/${pid}/comm`, 'utf8')).trim();
}

/** The server adb started for this socket: `adb -L <socket> fork-server server …`. A phone's Android starts it through its loader, so
 *  adb's own path may stand second. */
async function holderByCommand(socket: string): Promise<ServerHolder | undefined> {
  return await eachProcess(async (pid) => {
    const words = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0');
    if (!words.includes('fork-server') || words[words.indexOf('-L') + 1] !== socket) return undefined;
    return words.slice(0, words.indexOf('-L')).map((word) => path.posix.basename(word)).find((name) => /^(lib)?adb(\.so)?$/.test(name)) ? 'adb' : undefined;
  });
}

/** The first process `named` gives a name for. */
async function eachProcess(named: (pid: number) => Promise<string | undefined>): Promise<ServerHolder | undefined> {
  for (const entry of await readdir('/proc')) {
    const pid = Number(entry);
    if (!Number.isInteger(pid) || pid === process.pid) continue;
    const name = await named(pid).catch(() => undefined); // gone meanwhile, or not ours to read
    if (name) return { pid, name };
  }
  return undefined;
}
