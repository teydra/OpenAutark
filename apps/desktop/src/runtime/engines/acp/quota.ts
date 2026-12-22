// What is left of a plan, asked from the plan's own CLI (2.1.118) – for the ACP plans whose CLI reports it by a command of its
// own; ACP has no message for it. The answer becomes the same AccountLimits as Codex' and Claude Code's, read with the
// account check (engine.ts checkAccount), so as rarely as theirs and only once the check showed that the CLI is signed in.
//   Google Antigravity: `agy usage --json` (from 1.5.22): the quota of the signed-in plan, without a conversation or a model
//   call (its CHANGELOG; antigravity.google/docs/cli/commands/usage). An older CLI does not know the command and is not asked.
//   Gemini CLI: its quota shows only on its interactive /stats screen (0.74.1), so it has no reading here.
// Quiet: a CLI that is too old, fails, takes too long or answers something else gives no reading, and the last one stays.
// Owns: which command asks, from which version on, and its limits in time and size. Never: reads a login or a token, calls a
// provider's address itself, estimates a value (accounts/limits.ts reads the answer).

import type { AccountLimits } from '../../../shared/model/providers.ts';
import { runCli } from '../../accounts/cli.ts';
import type { Executable } from '../../accounts/executables.ts';
import { normalizeAntigravityUsage } from '../../accounts/limits.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { AcpPlanProvider } from './providers.ts';

interface QuotaCommand {
  /** The first version that knows the command. */
  since: readonly [number, number, number];
  args: readonly string[];
  read(value: unknown, now: number): AccountLimits | undefined;
}

const COMMANDS: Readonly<Partial<Record<AcpPlanProvider, QuotaCommand>>> = {
  antigravity: { since: [1, 5, 22], args: ['usage', '--json'], read: normalizeAntigravityUsage },
};

export const QUOTA_TIMEOUT_MS = 30_000;

export interface QuotaDeps {
  supervisor: Supervisor;
  /** The neutral folder every probe of a CLI runs in. */
  cwd: string;
  /** The environment the CLI's launches get (childEnv: without API keys). */
  env: NodeJS.ProcessEnv;
  now?: () => number;
}

/** Whether `text` (`--version`) names `since` or a later version. */
export function atLeast(text: string, since: readonly number[]): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
  if (!found) return false;
  for (const [at, part] of since.entries()) if (found[at] !== part) return found[at] > part;
  return true;
}

/** The answer of a CLI as JSON; undefined for anything else. */
function parsed(stdout: string): unknown {
  try { return JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)) as unknown; } catch { return undefined; }
}

/** Reads what is left of the plan `exe` is signed in to; undefined where the provider's CLI has no command for it. */
export function quotaReader(provider: AcpPlanProvider, exe: Executable, deps: QuotaDeps): (() => Promise<AccountLimits | undefined>) | undefined {
  const command = COMMANDS[provider];
  if (!command) return undefined;
  const run = (args: readonly string[]) =>
    runCli(deps.supervisor, exe, [...args], { env: deps.env, cwd: deps.cwd, timeoutMs: QUOTA_TIMEOUT_MS, maxBytes: 64 * 1024, owner: `acp-quota:${provider}` });
  let known = false; // it knows the command: a later version still does
  return async () => {
    known ||= atLeast((await run(['--version'])).stdout, command.since);
    if (!known) return undefined;
    const { code, stdout } = await run(command.args);
    return code === 0 ? command.read(parsed(stdout), (deps.now ?? Date.now)()) : undefined;
  };
}
