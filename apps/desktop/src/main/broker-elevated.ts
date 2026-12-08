// Owns: the elevated start of Autark.exe (`--broker-elevated --user-sid=S-1-…`), the program Windows' prompt for the
// desktop broker names (install.ps1 -PromptApp, 01.12.2026: so the prompt says Autark, not Windows PowerShell). It runs
// the shipped install.ps1 once, elevated, and ends with the script's exit code. Autark.exe is the signed binary every
// install already has, so no new one has to be signed.
// Never: opens a window, takes the single-instance lock (index.ts ends the process before it), takes a script or program
// path from the command line, starts anything but the shipped script with System32's PowerShell, or detaches it.

import { spawnSync, type SpawnSyncOptions } from '../host/child-process.ts';
import { brokerScript, powershellEnv, powershellPath, scriptArgs, spawnOptions } from './broker-setup.ts';

/** install.ps1 (New-ElevationStart) writes these two; nothing else is read from the command line. */
export const ELEVATED_FLAG = '--broker-elevated';
export const SID_FLAG = '--user-sid=';

/** The elevated script's limit: installing the broker takes seconds, and the caller waits for this process. */
const LIMIT_MS = 10 * 60_000;

/** `userSid`: the person the broker serves; null when the argument is missing or not a SID. */
export interface ElevatedBrokerRequest { userSid: string | null }

/** The request in this start's arguments; null: an ordinary start. */
export function elevatedBrokerRequest(argv: readonly string[]): ElevatedBrokerRequest | null {
  if (!argv.includes(ELEVATED_FLAG)) return null;
  const sid = argv.find((arg) => arg.startsWith(SID_FLAG))?.slice(SID_FLAG.length);
  return { userSid: sid && /^S-1-\d+(-\d+)+$/.test(sid) ? sid : null };
}

export interface ElevatedBrokerDeps {
  platform: string;
  packaged: boolean;
  /** The app root (…\resources\app.asar). */
  root: string;
  /** This Autark.exe: the script's -AppExe (firewall rule). */
  exe: string;
  env: NodeJS.ProcessEnv;
  run?(command: string, args: string[], options: SpawnSyncOptions): { status: number | null };
}

/** Runs the script and answers the exit code this process ends with (1: not run, or ended without one). */
export function runElevatedBrokerSetup(request: ElevatedBrokerRequest, deps: ElevatedBrokerDeps): number {
  if (deps.platform !== 'win32' || !deps.packaged || !request.userSid) return 1;
  const script = brokerScript(deps.root);
  const args = [...scriptArgs(script), '-Elevated', '-UserSid', request.userSid, '-AppExe', deps.exe];
  const run = deps.run ?? ((command, list, options) => spawnSync(command, list, options));
  try {
    return run(powershellPath(deps.env), args, { ...spawnOptions(powershellEnv(deps.env)), timeout: LIMIT_MS }).status ?? 1;
  } catch {
    return 1; // nothing to show here: the caller reports the setup as failed
  }
}
