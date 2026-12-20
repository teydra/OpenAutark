// 3#32/#43/#45 + 8-L5 + 2#39 (BUILD-LIST 20.12.2026: "a `programs.limit_memory` tool (job objects / cgroups)", a per-engine
// RAM cap): an agent caps the memory of a process it started – a build, a test run, a dev server, an engine's CLI – so one
// runaway program cannot push the whole PC into waiting on memory. Windows: the process (and every child it starts later)
// goes into a new job object with JOB_OBJECT_LIMIT_JOB_MEMORY; past the cap its allocations fail – Windows ends nothing.
// The job stays with its processes after the helper PowerShell ends. Linux/macOS: prlimit's address-space limit (RLIMIT_AS)
// on that process.
// Only a process that descends from this Autark (the runtime's own process tree) – never the person's programs.
// Owns: the tool's words, the descent check and the platform commands. Never: ends or closes a process, or caps one the
// agents did not start.

import { execFile } from '../../host/child-process.ts';
import { readFileSync } from 'node:fs';
import { WorkforceError } from '../../shared/errors.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { text, type ToolDef } from '../tools/types.ts';

export const MIN_MB = 64;
export const MAX_MB = 1024 * 1024;

const JOB_CS = `using System;using System.Runtime.InteropServices;
public static class AutarkJobLimit{
[StructLayout(LayoutKind.Sequential)]struct Basic{public long A;public long B;public uint LimitFlags;public UIntPtr MinWs;public UIntPtr MaxWs;public uint Active;public UIntPtr Affinity;public uint Priority;public uint Scheduling;}
[StructLayout(LayoutKind.Sequential)]struct Io{public ulong A,B,C,D,E,F;}
[StructLayout(LayoutKind.Sequential)]struct Ext{public Basic B;public Io I;public UIntPtr ProcessMemoryLimit;public UIntPtr JobMemoryLimit;public UIntPtr PeakProcess;public UIntPtr PeakJob;}
[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr CreateJobObject(IntPtr a,string n);
[DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(IntPtr j,int c,ref Ext i,uint l);
[DllImport("kernel32.dll",SetLastError=true)]static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
[DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr OpenProcess(uint a,bool i,int pid);
public static string Limit(int pid,long bytes){
IntPtr p=OpenProcess(0x0101,false,pid);if(p==IntPtr.Zero)return "open "+Marshal.GetLastWin32Error();
IntPtr j=CreateJobObject(IntPtr.Zero,null);if(j==IntPtr.Zero)return "job "+Marshal.GetLastWin32Error();
Ext e=new Ext();e.B.LimitFlags=0x200;e.JobMemoryLimit=new UIntPtr((ulong)bytes);
if(!SetInformationJobObject(j,9,ref e,(uint)Marshal.SizeOf(typeof(Ext))))return "set "+Marshal.GetLastWin32Error();
if(!AssignProcessToJobObject(j,p))return "assign "+Marshal.GetLastWin32Error();
return "ok";}}`;

/** The PowerShell 5.1 script: is `pid` a descendant of `root` (64 steps), then the job object. Prints notmine, ok or the failed step. */
export function windowsScript(pid: number, bytes: number, root: number): string {
  return [
    "$ErrorActionPreference='Stop'",
    '$up=@{};Get-CimInstance Win32_Process|ForEach-Object{$up[[int]$_.ProcessId]=[int]$_.ParentProcessId}',
    `$p=${pid};$mine=$false;for($i=0;$i -lt 64 -and $up.ContainsKey($p);$i++){$p=$up[$p];if($p -eq ${root}){$mine=$true;break}}`,
    "if(-not $mine){'notmine';exit}",
    `Add-Type -TypeDefinition @'\n${JOB_CS}\n'@`,
    `[AutarkJobLimit]::Limit(${pid},${bytes})`,
  ].join('\n');
}

/** Linux: the parent chain from /proc (`read` for tests); true when `root` is an ancestor of `pid`. */
export function descendsFrom(pid: number, root: number, read: (file: string) => string = (file) => readFileSync(file, 'utf8')): boolean {
  let at = pid;
  for (let i = 0; i < 64 && at > 1; i++) {
    let status: string;
    try { status = read(`/proc/${at}/status`); } catch { return false; }
    const parent = Number(/^PPid:\s*(\d+)/m.exec(status)?.[1]);
    if (!Number.isFinite(parent)) return false;
    if (parent === root) return true;
    at = parent;
  }
  return false;
}

export type Run = (file: string, args: string[], timeoutMs: number) => Promise<string>;
const realRun: Run = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024 }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().slice(0, 300))) : resolve(String(stdout).trim())));
});

export interface LimitDeps { platform: NodeJS.Platform; root: number; run?: Run; descends?: (pid: number, root: number) => boolean }

/** Caps `pid`'s memory at `mb` MB; the sentence for the agent. Throws a WorkforceError the agent can act on. */
export async function limitMemory(pid: number, mb: number, deps: LimitDeps): Promise<string> {
  if (!Number.isInteger(pid) || pid <= 4) throw new WorkforceError('bad_request', 'A process id (pid) of a program I started is needed.');
  if (!Number.isFinite(mb) || mb < MIN_MB || mb > MAX_MB) throw new WorkforceError('bad_request', `The cap is ${MIN_MB} MB or more.`);
  if (pid === deps.root) throw new WorkforceError('conflict', "That is Autark's own process; its memory is kept by Autark itself.");
  const run = deps.run ?? realRun, bytes = Math.round(mb) * 1024 * 1024;
  if (deps.platform === 'win32') {
    const encoded = Buffer.from(windowsScript(pid, bytes, deps.root), 'utf16le').toString('base64');
    const out = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], 60_000)).split(/\r?\n/).pop()?.trim() ?? '';
    if (out === 'notmine') throw new WorkforceError('conflict', `Process ${pid} was not started by Autark's agents (or has ended), so it keeps its memory.`);
    if (out !== 'ok') throw new WorkforceError('unavailable', `Windows did not set the cap (${out || 'no answer'}).`);
    return `Process ${pid} and the programs it starts now share at most ${mb} MB; past that their allocations fail – nothing is ended.`;
  }
  if (!(deps.descends ?? descendsFrom)(pid, deps.root)) throw new WorkforceError('conflict', `Process ${pid} was not started by Autark's agents (or has ended), so it keeps its memory.`);
  await run('prlimit', [`--pid=${pid}`, `--as=${bytes}:${bytes}`], 15_000);
  return `Process ${pid} may now reserve at most ${mb} MB of address space (prlimit); past that its allocations fail – nothing is ended.`;
}

export function limitMemoryTool(deps: Omit<LimitDeps, 'root'> & { root?: number } = { platform: process.platform }): ToolDef {
  return defineTool<{ pid: number; mb: number }>({
    name: 'computer.limit_memory',
    description: 'Caps the memory of a process I started on a PC (a build, a test run, a server, an engine CLI) and of what it starts later, so one runaway program does not make the whole PC wait on memory. Past the cap its allocations fail; nothing is ended. Programs Autark\'s agents did not start are refused. The pid comes from my command or computer.memory.',
    inputSchema: {
      type: 'object',
      properties: {
        pid: { type: 'integer', minimum: 5, description: 'The process id.' },
        mb: { type: 'integer', minimum: MIN_MB, maximum: MAX_MB, description: 'The cap in MB, e.g. 4096.' },
      },
      required: ['pid', 'mb'],
      additionalProperties: false,
    },
    category: 'device', remote: true,
    needs: { gate: 'commands', effect: ['pid', 'mb'] },
    describe: (args) => ({ summary: `Cap process ${args.pid} at ${args.mb} MB of memory`, resource: `pid ${args.pid}`, reversible: false, external: false }),
    async run(args, ctx) {
      ctx.status(`capping process ${args.pid}`);
      return text(await limitMemory(args.pid, args.mb, { ...deps, root: deps.root ?? process.pid }));
    },
  });
}
