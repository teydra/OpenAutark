// Which bash works on this Windows PC (task_ss5jx8n6, 02.12.2026: on teydra-server, Windows 11 26300, Smart App Control
// blocks PortableGit's sh.exe and bash.exe – the process starts and ends at once with exit 0xC0E90002 = 3236495362, a
// CodeIntegrity status, no error and no output; customers with Smart App Control meet the same).
// Agents and engines run their commands in PowerShell already (tools/builtin/files.ts windowsShell; Claude Code turns
// have no native Bash – claude/lean.ts CORE_TOOLS; Codex threads no native shell – codex/helper-thread.ts). Bash is what an
// agent reaches for itself for a POSIX script; what runs it here is decided once per process start:
// - Git Bash where one is found (CLAUDE_CODE_GIT_BASH_PATH, the Git of a git.exe on PATH, %ProgramFiles%\Git,
//   %LOCALAPPDATA%\Programs\Git – the places Claude Code looks too) and `bash -c "exit 0"` ends with 0;
// - else WSL's bash (`wsl.exe -d <distro> -e bash`) where `wsl.exe -l -q` names a Linux distribution (Docker's own
//   distributions are no shell);
// - else none: PowerShell stays the only shell.
// The answer goes into the agents' shell line (context/environment.ts windowsShellLine) where Git Bash is blocked or fails,
// and into SystemInfo.posixShell, from which Settings › General names a PC without any bash (ui/settings/bash-view.ts).
// Owns: the CodeIntegrity exit code, the Git Bash and WSL lookup, the one probe per process and its cached answer.
// Never: changes a security setting, installs anything, or starts Git Bash more than once per process (the probe is
// memoized; on teydra-server every Git Bash start costs a kernel token).

import { spawn } from '../../host/child-process.ts';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { PosixShellState } from '../../shared/model/system.ts';

/** STATUS_CODE_INTEGRITY… as an exit code: Smart App Control / App Control blocked the program (or a DLL it loads). */
export const CODE_INTEGRITY_BLOCK = 0xC0E90002; // 3236495362; signed -1058471934 (PowerShell's $LASTEXITCODE)

/** Whether an exit code is the CodeIntegrity block – unsigned (Node) or signed (PowerShell) alike. */
export function isCodeIntegrityBlock(status: number | null | undefined): boolean {
  return typeof status === 'number' && Number.isInteger(status) && status >>> 0 === CODE_INTEGRITY_BLOCK;
}

export interface PosixShell extends PosixShellState {
  /** The program and its first arguments a POSIX script goes after (`-c <script>`); none for kind 'none'. */
  command?: string[];
}

/** One run of a program to its end: its exit code (null: it did not start or was stopped) and its output. */
export type ProbeRun = (file: string, args: string[], timeoutMs: number) => Promise<{ status: number | null; stdout: Buffer }>;

export interface ProbeDeps {
  env?: NodeJS.ProcessEnv; // default process.env
  platform?: NodeJS.Platform; // default process.platform
  run?: ProbeRun; // default: child_process.spawn, hidden, no shell
  exists?: (file: string) => boolean; // default: a file is there
}

const PROBE_MS = 15_000;

const isFile = (file: string): boolean => { try { return statSync(file).isFile(); } catch { return false; } };

/** The value of `name` in `env` under any spelling (Windows: Path, ProgramFiles …). */
function envGet(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((entry) => entry.toUpperCase() === name.toUpperCase());
  return key ? env[key] : undefined;
}

/**
 * The Git Bash Claude Code would take: CLAUDE_CODE_GIT_BASH_PATH when it is an absolute path to a file, else the Git root
 * of a git.exe on PATH (<root>\cmd, <root>\bin or <root>\mingw64\bin) with its bin\bash.exe, else %ProgramFiles%\Git,
 * %ProgramFiles(x86)%\Git and the per-user %LOCALAPPDATA%\Programs\Git. Never WSL's bash in system32. undefined: none.
 */
export function gitBashPath(env: NodeJS.ProcessEnv, exists: (file: string) => boolean = isFile): string | undefined {
  const own = envGet(env, 'CLAUDE_CODE_GIT_BASH_PATH')?.trim().replace(/^"(.*)"$/, '$1');
  if (own && path.win32.isAbsolute(own) && exists(own)) return own;
  const system = (envGet(env, 'SystemRoot') ?? 'C:\\Windows').toLowerCase();
  const entries = (envGet(env, 'PATH') ?? '').split(';').map((part) => part.trim().replace(/^"(.*)"$/, '$1')).filter((dir) => dir && !dir.toLowerCase().startsWith(system));
  for (const dir of entries) {
    if (!exists(path.win32.join(dir, 'git.exe'))) continue;
    const up = path.win32.dirname(dir);
    for (const root of [up, path.win32.dirname(up)]) {
      const bash = path.win32.join(root, 'bin', 'bash.exe');
      if (exists(bash)) return bash;
    }
  }
  const roots = [envGet(env, 'ProgramFiles'), envGet(env, 'ProgramFiles(x86)'), envGet(env, 'LOCALAPPDATA') && path.win32.join(envGet(env, 'LOCALAPPDATA')!, 'Programs')];
  return roots.filter((root): root is string => Boolean(root)).map((root) => path.win32.join(root, 'Git', 'bin', 'bash.exe')).find((file) => exists(file));
}

/** The Linux distributions `wsl.exe -l -q` names (its output is UTF-16LE), Docker Desktop's own left out. */
export function wslDistros(stdout: Buffer): string[] {
  const text = stdout.length >= 2 && stdout[1] === 0 ? stdout.toString('utf16le') : stdout.toString('utf8');
  return text.replace(/\0/g, '').split(/\r?\n/).map((line) => line.trim()).filter((name) => name && !/^docker-desktop/i.test(name));
}

const defaultRun: ProbeRun = (file, args, timeoutMs) => new Promise((resolve) => {
  const chunks: Buffer[] = [];
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs });
  } catch {
    resolve({ status: null, stdout: Buffer.alloc(0) });
    return;
  }
  child.stdout?.on('data', (chunk: Buffer) => { if (chunks.length < 64) chunks.push(chunk); });
  child.once('error', () => resolve({ status: null, stdout: Buffer.concat(chunks) }));
  child.once('close', (code) => resolve({ status: code, stdout: Buffer.concat(chunks) }));
});

/**
 * Finds what runs bash on this PC (Windows only; elsewhere sh is the system's own and nothing is probed): Git Bash once
 * (`bash -c "exit 0"`), and WSL's distribution list where Git Bash is missing, blocked or fails.
 */
export async function probePosixShell(deps: ProbeDeps = {}): Promise<PosixShell | undefined> {
  if ((deps.platform ?? process.platform) !== 'win32') return undefined;
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  const exists = deps.exists ?? isFile;
  const bash = gitBashPath(env, exists);
  let gitBash: PosixShellState['gitBash'] = 'missing';
  if (bash) {
    const { status } = await run(bash, ['-c', 'exit 0'], PROBE_MS);
    if (status === 0) return { kind: 'git-bash', gitBash: 'ok', command: [bash] };
    gitBash = isCodeIntegrityBlock(status) ? 'blocked' : 'failed';
  }
  const wsl = path.win32.join(envGet(env, 'SystemRoot') ?? 'C:\\Windows', 'System32', 'wsl.exe');
  if (exists(wsl)) {
    const listed = await run(wsl, ['-l', '-q'], PROBE_MS);
    const distro = listed.status === 0 ? wslDistros(listed.stdout)[0] : undefined;
    if (distro) return { kind: 'wsl', gitBash, distro, command: [wsl, '-d', distro, '-e', 'bash'] };
  }
  return { kind: 'none', gitBash };
}

let probing: Promise<PosixShell | undefined> | undefined;
let known: PosixShell | undefined;

/** Starts the one probe of this process (later calls get the same promise); its answer is posixShell() from then on. */
export function startPosixShellProbe(deps: ProbeDeps = {}): Promise<PosixShell | undefined> {
  probing ??= probePosixShell(deps).then((answer) => { known = answer; return answer; }, () => undefined);
  return probing;
}

/** This process's answer; undefined until the probe ended, off Windows, and where none was started (tests, CLI). */
export function posixShell(): PosixShell | undefined {
  return known;
}

/** Tests only: forgets this process's answer. */
export function resetPosixShell(): void {
  probing = undefined;
  known = undefined;
}

/** The answer as the UI sees it – kind, Git Bash state and distribution, never a path of this PC. */
export function posixShellState(shell: PosixShell | undefined = known): PosixShellState | undefined {
  return shell ? { kind: shell.kind, gitBash: shell.gitBash, ...(shell.distro ? { distro: shell.distro } : {}) } : undefined;
}

/** SystemInfo's part: `{ posixShell }` once probed, else nothing (no key). */
export function posixShellInfo(): { posixShell?: PosixShellState } {
  const state = posixShellState();
  return state ? { posixShell: state } : {};
}

/**
 * The agents' sentence about bash where Git Bash is blocked or fails ('' otherwise – a PC whose Git Bash works, or that
 * has none, keeps its line as it was): WSL's bash with its command, or PowerShell only.
 */
export function bashSentence(shell: PosixShell | undefined = known): string {
  if (!shell || (shell.gitBash !== 'blocked' && shell.gitBash !== 'failed')) return '';
  const why = shell.gitBash === 'blocked' ? 'Git Bash is blocked here by Smart App Control (exit 0xC0E90002)' : 'Git Bash does not start here';
  if (shell.kind === 'wsl' && shell.distro) return `${why}; bash runs in WSL instead – \`wsl.exe -d ${shell.distro} -e bash -c '…'\`, where C:\\ is /mnt/c.`;
  return `${why} and WSL has no Linux distribution, so no bash runs on this PC – my commands are PowerShell.`;
}
