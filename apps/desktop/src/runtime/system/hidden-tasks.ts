// No empty console window from agents' scheduled jobs (5A3, CEO: "an empty PowerShell window keeps popping up … is this on
// customer PCs? then fix it"). The app's own children already start hidden (host/child-process.ts). The window came from
// Windows Task Scheduler tasks agents made themselves: a task that runs powershell.exe, pwsh.exe, cmd.exe, python.exe … as
// its program opens a console for each run – "-WindowStyle Hidden" only hides it after it flashed. Wrapped as
// `conhost.exe --headless <program> <args>` it runs exactly the same, without any window (Windows 10 1809+ / 11).
// A task counts only when it plainly wants no window: its arguments say -WindowStyle Hidden / -NonInteractive, or it runs
// a file inside the Autark Companies data folder (an agent's script). The person's own tasks with a visible console, Microsoft's
// and anything already headless stay as they are. Every change goes to logs/hidden-tasks.md with the old action, so it can be put back.
// Owns: which tasks count, the new action and that sweep. Never: a task under \Microsoft\, one that runs as another user or
// without the person logged on (no window there), a task's triggers, or deleting a task.

import { appendFile } from 'node:fs/promises';
import { execFile } from '../../host/child-process.ts';

/** Programs that open a console window of their own when Task Scheduler starts them. */
const CONSOLE = /^(powershell|pwsh|cmd|python\d*(\.\d+)?|py|node|wsl|bash|cscript)(\.exe)?$/i;
const WANTS_HIDDEN = /-w(indowstyle)?\s+hidden\b|-noninteractive\b/i;
const AGENT_FILE = /autark companies[\\/]/i;
const HEADLESS = /^conhost(\.exe)?$/i;
/** A sweep per runtime at most this often (cheap, but it starts a PowerShell). */
export const SWEEP_MS = 6 * 60 * 60_000;

export interface TaskAction { path: string; name: string; execute: string; arguments: string; workingDirectory?: string; logonType?: string; userId?: string }

const baseName = (file: string): string => file.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop() ?? '';

/** The action this task should run instead, or undefined when it stays as it is. */
export function headlessAction(task: TaskAction, user: string): { execute: string; arguments: string } | undefined {
  if (task.path.toLowerCase().startsWith('\\microsoft\\')) return undefined;
  if (task.logonType && !/interactive/i.test(task.logonType)) return undefined; // S4U / password: no desktop, no window
  if (task.userId && user && !task.userId.toLowerCase().endsWith(user.toLowerCase())) return undefined;
  const exe = task.execute.trim();
  if (!exe || HEADLESS.test(baseName(exe))) return undefined;
  if (!CONSOLE.test(baseName(exe))) return undefined;
  if (!WANTS_HIDDEN.test(task.arguments) && !AGENT_FILE.test(task.arguments) && !AGENT_FILE.test(exe)) return undefined;
  const program = exe.startsWith('"') ? exe : `"${exe}"`;
  return { execute: 'C:\\Windows\\System32\\conhost.exe', arguments: `--headless ${program}${task.arguments ? ` ${task.arguments}` : ''}` };
}

const LIST = String.raw`$ErrorActionPreference='SilentlyContinue'
Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' -and $_.Actions.Count -eq 1 -and $_.Actions[0].Execute } | ForEach-Object {
  [pscustomobject]@{ path = $_.TaskPath; name = $_.TaskName; execute = [string]$_.Actions[0].Execute; arguments = [string]$_.Actions[0].Arguments;
    workingDirectory = [string]$_.Actions[0].WorkingDirectory; logonType = [string]$_.Principal.LogonType; userId = [string]$_.Principal.UserId }
} | ConvertTo-Json -Compress -Depth 3`;

const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const setScript = (task: TaskAction, next: { execute: string; arguments: string }): string => [
  "$ErrorActionPreference='Stop'",
  `$a = New-ScheduledTaskAction -Execute ${quote(next.execute)} -Argument ${quote(next.arguments)}${task.workingDirectory ? ` -WorkingDirectory ${quote(task.workingDirectory)}` : ''}`,
  `Set-ScheduledTask -TaskPath ${quote(task.path)} -TaskName ${quote(task.name)} -Action $a | Out-Null`,
].join('\n');

export interface HiddenTasksDeps {
  /** Runs a Windows PowerShell script (hidden), its stdout. */
  powershell(script: string): Promise<string>;
  user: string;
  note(line: string): Promise<void>;
}

const encode = (script: string): string => Buffer.from(script, 'utf16le').toString('base64');

export const realPowershell = (script: string): Promise<string> => new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encode(script)], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
    if (error) reject(error); else resolve(String(stdout));
  });
});

/** One sweep: the tasks that count get their headless action; the names it changed. Never throws. */
export async function hideConsoleTasks(deps: HiddenTasksDeps): Promise<string[]> {
  let tasks: TaskAction[];
  try {
    const raw = (await deps.powershell(LIST)).trim();
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    tasks = (Array.isArray(parsed) ? parsed : [parsed]) as TaskAction[];
  } catch { return []; }
  const changed: string[] = [];
  for (const task of tasks) {
    const next = headlessAction(task, deps.user);
    if (!next) continue;
    try {
      await deps.powershell(setScript(task, next));
      changed.push(`${task.path}${task.name}`);
      await deps.note(`- ${new Date().toISOString()} ${task.path}${task.name}: was \`${task.execute} ${task.arguments}\`, now runs through conhost --headless (no window)\n`).catch(() => undefined);
    } catch { /* not this user's to change, or gone: stays as it is */ }
  }
  return changed;
}

/** logs/hidden-tasks.md: one line per changed task with its old action. */
export const noteTo = (file: string) => (line: string): Promise<void> => appendFile(file, line, 'utf8');
