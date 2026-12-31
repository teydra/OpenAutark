// Windows shell ownership via the app's signed desktop broker, launched directly (never through its service).
// The broker's stdin is a lifetime pipe: the OS closes it if this runtime dies. The shell itself gets NUL.
// On every system it also knows the shell tool's commands that run now (18.12.2026): the memory guard ends only a turn's own
// command (agents/runaway.ts), and in a process list this runtime's other children look the same.
// The wrapper also holds back a command that would use up the PC's memory (31.12.2026; ShellJob.cs says how and why).
// Owns: discovering the wrapper, negotiating its version, what a command leaves the others, bounding pipe drain and that list. Never: touches the installed broker service.
import { spawnSync, type ChildProcess } from '../../host/child-process.ts';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPENT_BYTES } from '../agents/runaway.ts';

const ROLE = 'shell-job-v2';
const CAPABILITY = 'autark-shell-job-v2';
const BROKER = path.join('resources', 'broker', 'AutarkDesktopBroker.exe');

let packagedBroker: string | undefined;
const supported = new Map<string, boolean>();

/**
 * A command with everything below it grows only while Windows has more commit left than `keep`, where the memory guard gives no
 * grace either (agents/runaway.ts), and past half of the PC's RAM only while that much RAM is free too. `least` it may always hold: PowerShell with git, gh or a small script stays below it.
 */
const COMMAND_MEMORY = { least: SPENT_BYTES / 2, keep: SPENT_BYTES };

/** So begins what the wrapper says on stderr when Windows refused a command memory (ShellJob.cs TellRefused). */
export const MEMORY_REFUSED = '[Autark] Windows refused this command more memory';

export function shellJobArgs(file: string, args: string[], memory = COMMAND_MEMORY): string[] {
  return [ROLE, String(memory.least), String(memory.keep), file, ...args];
}

/** Packaged runtime modules are in app.asar/app. Windows source builds opt in for tests. */
export function shellJobBroker(): string | undefined {
  packagedBroker ??= brokerPath(fileURLToPath(import.meta.url), process.env.AUTARK_SHELL_JOB_TEST === '1');
  return packagedBroker && hasShellJobRole(packagedBroker) ? packagedBroker : undefined;
}

export function brokerPath(moduleFile: string, testBuild: boolean): string {
  const asar = /^(.*?[\\/])app\.asar[\\/]/i.exec(moduleFile);
  if (asar) return path.join(asar[1]!, 'app.asar.unpacked', BROKER);
  return testBuild ? path.resolve(import.meta.dirname, '../../../', BROKER) : '';
}

/** Missing/older resource: leave shell.exec available, but don't retry a command once it may have started. */
function hasShellJobRole(file: string): boolean {
  if (!existsSync(file)) return false;
  if (!supported.has(file)) {
    const probe = spawnSync(file, [ROLE, '--capability'], {
      cwd: path.dirname(file), windowsHide: true, encoding: 'utf8', timeout: 3000, maxBuffer: 4096,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    supported.set(file, probe.status === 0 && probe.stdout?.trim() === CAPABILITY);
  }
  return supported.get(file) === true;
}

/** The turn that started a command. Empty: an agent of another PC or company did, so no turn here. */
export interface ShellOwner { agentId?: string; runId?: string }
const running = new Map<number, ShellOwner>();

/** The shell tool started this process for a command of `owner`; it counts until it exits. */
export function keepShellCommand(child: ChildProcess, owner: ShellOwner = {}): void {
  const { pid } = child;
  if (!pid) return; // it did not start
  running.set(pid, owner);
  child.once('exit', () => { running.delete(pid); });
}

export const shellCommands = (): ReadonlyMap<number, ShellOwner> => running;

/**
 * Even a redirected Start-Process can inherit copies of the shell's pipes. Once the owning wrapper
 * exits, give the streams 1.5 s to deliver buffered output; then close our readers so Node emits
 * 'close' with the wrapper's exit code. Later output from deliberately detached work is not collected.
 */
export function drainJobOutput(child: ChildProcess): void {
  child.once('exit', () => {
    const drain = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, 1500);
    drain.unref?.();
    child.once('close', () => clearTimeout(drain));
  });
}
