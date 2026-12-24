// Visible terminal windows for interactive CLI sign-ins (Copilot CLI's /login, `kimi login`, `grok login`),
// one launch per OS:
//   Windows – a hidden PowerShell starts a visible PowerShell window and waits for that window
//             process to close (not for a browser it opened). Both scripts are fixed and
//             -EncodedCommand; the CLI path, its command line and the title travel only in
//             environment variables, so no script holds them. The CLI is started as a .NET process:
//             Windows PowerShell 5.1 switches the console's colour codes off for what it starts with `&`,
//             and the window then showed them as text (08.12.2026, `grok login`).
//   macOS   – Terminal through osascript (`do script`); Terminal's shell does not inherit our
//             environment, so the account's own variables are written into the command, single-quoted,
//             and it starts in the home folder, so the command first changes into `cwd` (quoted).
//             osascript returns at once – the caller re-checks later (the window stays open).
//   Linux   – the first of x-terminal-emulator, gnome-terminal, konsole, xterm on PATH runs
//             `sh -c` with the command as separate arguments; it waits for Enter before closing.
// A program that says what we need only on its console (`claude --cloud`: the session it made) is started with `keep`: its
// last lines go to a file, and the window closes by itself when they hold what was wanted. Windows reads the console's own
// buffer afterwards, macOS and Linux run it under `script`. Those lines hold what the person typed there too, as the
// console showed it: whoever asks for them takes what it needs and deletes the file (cloud/claude/channel.ts).
// A window nobody asked for just now (`quiet`: a further cloud machine that an agent starts, 6.1.12) stays minimised on
// Windows, and comes to the front by itself, without taking the keyboard, when the program in it has not ended after a few
// seconds or ended without what was wanted: then somebody has to look. Where Windows cannot be asked for that, and on macOS
// and Linux, it opens in sight like any other.
// Owns: building and starting the launch (a light supervisor lease that ends when the window
// closes – on macOS and gnome-terminal when the launcher returns). Never: reads or keeps
// a console without `keep`, logs the command or its environment, or builds a shell string from unquoted input.

import * as path from 'node:path';
import { promises as fsp, constants as fsConstants } from 'node:fs';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import type { Executable } from './executables.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { quoteArg } from '../../shared/windows-args.ts';

export interface TerminalRequest {
  exe: Executable;
  /** CLI arguments after the executable's own prefix, e.g. ['login']. */
  args: string[];
  /** The complete child environment (keys already stripped, the account's variables included). */
  env: NodeJS.ProcessEnv;
  /** The account's own variables (KIMI_CODE_HOME, GROK_HOME …): written into the command where the terminal does not inherit `env`. */
  extra: Record<string, string>;
  title: string;
  /** Folder the launcher and the window it opens start in (macOS: `cd` first) – never the workspace. */
  cwd?: string;
  /** Write the end of what the program showed to `file` once it ended (macOS and Linux: an empty one when the window was closed first); no wait for Enter when `done` (a pattern .NET and grep -E read alike) is in it. */
  keep?: { file: string; done: string };
  /** Windows: stay minimised while the program needs nobody; it has this long (ms) until the window comes to the front. */
  quiet?: number;
  /** Called right before the window opens, with no wait in between; when it throws, none opens. */
  before?: () => void;
}

export interface TerminalLaunch { command: string; args: string[]; env: NodeJS.ProcessEnv }

export interface TerminalDeps {
  supervisor: Supervisor;
  platform: NodeJS.Platform;
  /** Resolves when `file` exists and is executable (Linux terminal lookup on PATH). */
  access(file: string): Promise<void>;
}

export const CLOSE_PROMPT = 'Press Enter to close this window';
const LINUX_TERMINALS = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xterm'];

/** PowerShell -EncodedCommand: base64 of UTF-16LE. */
export const encodePowerShell = (script: string) => Buffer.from(script, 'utf16le').toString('base64');

/** POSIX single quotes ('it'\''s'). */
export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/** Rows of the console kept (TerminalRequest.keep): the program's last words, not its whole screen. */
const KEPT_ROWS = 40;

/** Windows' own calls for a quiet window. Loaded by the launcher first: only where that works is the window minimised. */
const NATIVE = `Add-Type -Namespace Autark -Name Window -MemberDefinition '${[
  '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow();',
  '[DllImport("user32.dll")] public static extern System.IntPtr GetAncestor(System.IntPtr window, uint which);',
  '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr window, int how);',
  '[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr window, System.IntPtr after, int x, int y, int width, int height, uint how);',
  '[DllImport("user32.dll")] public static extern bool FlashWindow(System.IntPtr window, bool on);',
].join(' ')}'`;
/** Above the other windows, but not active: what the person types elsewhere must never answer a question here. The root owner is the window of Windows Terminal, where that draws the console. */
const SHOW_SCRIPT = [
  'function Show-Quiet {',
  '  if (-not $env:WORKFORCE_TERMINAL_QUIET) { return }',
  '  try {',
  `    ${NATIVE}`,
  '    $mine = [Autark.Window]::GetAncestor([Autark.Window]::GetConsoleWindow(), 3)',
  '    [Autark.Window]::ShowWindow($mine, 4) | Out-Null', // SW_SHOWNOACTIVATE
  '    foreach ($place in -1, -2) { [Autark.Window]::SetWindowPos($mine, [IntPtr]$place, 0, 0, 0, 0, 0x13) | Out-Null }', // topmost and back; no move, no size, not active
  '    [Autark.Window]::FlashWindow($mine, $true) | Out-Null',
  '  } catch { }',
  '  $env:WORKFORCE_TERMINAL_QUIET = $null',
  '}',
];

/** The visible window: runs the CLI with the command line from the environment, keeps its last lines when asked to, then waits for Enter. */
const WINDOW_SCRIPT = [
  ...SHOW_SCRIPT,
  '$Host.UI.RawUI.WindowTitle = $env:WORKFORCE_TERMINAL_TITLE',
  '$cli = New-Object Diagnostics.ProcessStartInfo $env:WORKFORCE_TERMINAL_EXE',
  '$cli.Arguments = $env:WORKFORCE_TERMINAL_ARGS',
  '$cli.UseShellExecute = $false', // same window, same console mode
  '$run = [Diagnostics.Process]::Start($cli)',
  'if ($env:WORKFORCE_TERMINAL_QUIET -and -not $run.WaitForExit([int]$env:WORKFORCE_TERMINAL_QUIET)) { Show-Quiet }',
  '$run.WaitForExit()',
  'if ($env:WORKFORCE_TERMINAL_KEEP) {',
  '  $ui = $Host.UI.RawUI; $width = $ui.BufferSize.Width; $last = $ui.CursorPosition.Y',
  `  $cells = $ui.GetBufferContents((New-Object Management.Automation.Host.Rectangle 0, ([Math]::Max(0, $last - ${KEPT_ROWS})), ($width - 1), $last))`,
  "  $text = ''",
  '  for ($y = 0; $y -lt $cells.GetLength(0); $y++) {',
  "    $row = ''; for ($x = 0; $x -lt $cells.GetLength(1); $x++) { $row += $cells[$y, $x].Character }",
  '    $row = $row.TrimEnd(); $text += $row; if ($row.Length -lt $width) { $text += [char]10 }', // a full row goes on in the next
  '  }',
  '  [IO.File]::WriteAllText("$env:WORKFORCE_TERMINAL_KEEP.tmp", $text)',
  '  Move-Item -LiteralPath "$env:WORKFORCE_TERMINAL_KEEP.tmp" -Destination $env:WORKFORCE_TERMINAL_KEEP -Force',
  '  if ($text -match $env:WORKFORCE_TERMINAL_DONE) { exit }',
  '}',
  'Show-Quiet',
  "Write-Host ''",
  `Read-Host '${CLOSE_PROMPT}' | Out-Null`,
].join('\n');

/**
 * The hidden launcher: opens the window above and returns when that window closed. Not
 * `Start-Process -Wait`: Windows PowerShell 5.1 then waits for every process the window started
 * too, such as a browser `auth login` opened for OAuth, so the sign-in would seem open until the
 * browser closes.
 */
const LAUNCH_SCRIPT = [
  "$shell = Join-Path $PSHOME 'powershell.exe'",
  `$call = '-NoProfile','-EncodedCommand','${encodePowerShell(WINDOW_SCRIPT)}'`, // once: a command line holds 32,767 characters
  // 7: minimised and not active. Start-Process -WindowStyle Minimized gives the small window the keyboard (tried on 23.12.2026).
  `if ($env:WORKFORCE_TERMINAL_QUIET) { try { ${NATIVE}; [void](New-Object -ComObject WScript.Shell).Run("""$shell"" $call", 7, $true); exit } catch { } }`,
  '$window = Start-Process -FilePath $shell -ArgumentList $call -WindowStyle Normal -PassThru',
  '$window.WaitForExit()',
].join('\n');

/** `sh -c` bodies: run "$@", then wait for Enter so the person can read the result; the second keeps what `script` wrote to $1.tmp. */
const SH_WAIT = `printf '\\n%s ' ${shellQuote(`${CLOSE_PROMPT}.`)}; read -r _`;
const SH_SCRIPT = `"$@"; ${SH_WAIT}`;
const SH_CLOSED = 'if grep -Eqs "$want" "$keep.tmp"; then mv "$keep.tmp" "$keep"; else rm -f "$keep.tmp"; : > "$keep"; fi; exit 1'; // a closed window ends the shell with HUP
const SH_KEEP = `keep=$1; want=$2; shift 2; trap '${SH_CLOSED}' HUP TERM; "$@"; trap - HUP TERM; mv "$keep.tmp" "$keep"; grep -Eq "$want" "$keep" && exit 0; ${SH_WAIT}`;

/** The program as it runs in a POSIX terminal: as given, or under `script` when its last lines are to be kept. */
function posixCommand(platform: NodeJS.Platform, program: string[], keep: TerminalRequest['keep']): string[] {
  if (!keep) return program;
  const log = `${keep.file}.tmp`;
  const script = platform === 'darwin' ? ['script', '-q', log, ...program] : ['script', '-q', '-c', program.map(shellQuote).join(' '), log];
  return ['sh', '-c', SH_KEEP, 'sh', keep.file, keep.done, ...script];
}

/** How to open `request` in a visible terminal on `platform`; `terminal` is the Linux emulator found on PATH. */
export function terminalLaunch(platform: NodeJS.Platform, request: TerminalRequest, terminal?: string): TerminalLaunch {
  const argv = [...request.exe.prefixArgs, ...request.args];
  if (platform === 'win32') {
    const root = request.env.SystemRoot ?? request.env.SYSTEMROOT ?? 'C:\\Windows';
    return {
      command: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(LAUNCH_SCRIPT)],
      env: { ...request.env, WORKFORCE_TERMINAL_EXE: request.exe.command, WORKFORCE_TERMINAL_ARGS: argv.map(quoteArg).join(' '), WORKFORCE_TERMINAL_TITLE: request.title, ...(request.keep ? { WORKFORCE_TERMINAL_KEEP: request.keep.file, WORKFORCE_TERMINAL_DONE: request.keep.done } : {}), ...(request.quiet ? { WORKFORCE_TERMINAL_QUIET: String(request.quiet) } : {}) },
    };
  }
  const program = ['env', ...Object.entries(request.extra).map(([key, value]) => `${key}=${value}`), request.exe.command, ...argv];
  const command = posixCommand(platform, program, request.keep);
  if (platform === 'darwin') {
    const typed = command.map(shellQuote).join(' ');
    const line = request.cwd ? `cd ${shellQuote(request.cwd)} && ${typed}` : typed; // Terminal's shell starts in the home folder
    return {
      command: '/usr/bin/osascript',
      args: ['-e', 'on run argv', '-e', 'tell application "Terminal"', '-e', 'activate', '-e', 'do script (item 1 of argv)', '-e', 'end tell', '-e', 'end run', line],
      env: request.env,
    };
  }
  if (!terminal) throw new WorkforceError('unavailable', 'No terminal app was found to open the sign-in. Install a terminal (for example xterm) and try again.');
  const run = request.keep ? command : ['sh', '-c', SH_SCRIPT, 'sh', ...command];
  const name = path.posix.basename(terminal);
  const args = name === 'gnome-terminal' ? ['--', ...run] // newer versions dropped --title
    : name === 'konsole' ? ['-e', ...run]
      : ['-T', request.title, '-e', ...run]; // x-terminal-emulator (Debian policy: -T and -e) and xterm
  return { command: terminal, args, env: request.env };
}

/** The first Linux terminal emulator on PATH. */
export async function findTerminal(env: NodeJS.ProcessEnv, access: TerminalDeps['access']): Promise<string | undefined> {
  const dirs = (env.PATH ?? '').split(':').filter((dir) => path.posix.isAbsolute(dir));
  for (const name of LINUX_TERMINALS) {
    for (const dir of dirs) {
      const file = path.posix.join(dir, name);
      try { await access(file); return file; } catch { /* next */ }
    }
  }
  return undefined;
}

/** Opens `request` in a visible terminal window; the lease ends when the window (or its launcher) is gone. */
export async function openTerminal(deps: Pick<TerminalDeps, 'supervisor'> & Partial<TerminalDeps>, request: TerminalRequest, owner: string): Promise<Lease> {
  const platform = deps.platform ?? process.platform;
  const access = deps.access ?? ((file: string) => fsp.access(file, fsConstants.X_OK));
  const terminal = platform === 'win32' || platform === 'darwin' ? undefined : await findTerminal(request.env, access);
  request.before?.();
  const launch = terminalLaunch(platform, request, terminal);
  return deps.supervisor.spawn({ command: launch.command, args: launch.args, owner, kind: 'light', cwd: request.cwd, env: launch.env, stdio: ['ignore', 'ignore', 'ignore'] });
}
