// What is left of a plan, asked from the plan's own CLI (2.1.118) – for the ACP plans whose CLI reports it; ACP itself has no
// message for it. The answer becomes the same AccountLimits as Codex' and Claude Code's, read with the account check
// (engine.ts checkAccount), only of a login known to be signed in, and at most every QUOTA_EVERY_MS. Which plans:
// shared/model/plan-roles.ts readsUsage.
//   Google Antigravity: `agy usage --json` (from 1.5.22): the quota of the signed-in plan, without a conversation or a model
//     call (its CHANGELOG; antigravity.google/docs/cli/commands/usage). An older CLI does not know the command.
//   Grok Build: the extension method `x.ai/billing` of its agent process, the only one that needs it (xai-org/grok-build,
//     extensions/billing.rs); ACP writes an extension with "_" in front. A CLI without it answers "method not found".
//   Kimi Code: ACP has only a session's tokens. `kimi web --json` (from 2.7.0) serves its own API on this PC, opens no browser
//     and says on its first line where, with a password for this one run; GET /api/v1/oauth/usage has the plan's quota.
//   Copilot CLI: `--headless --stdio` is the server its SDK starts (JSON-RPC with Content-Length); `account.getQuota` needs no
//     session. `account.getCurrentAuth` could name the reset, but may carry the token, so it is never asked.
//   Gemini CLI: its quota shows only on its interactive /stats screen (0.74.1), so it has no reading here.
// Quiet: a CLI that is too old, fails, takes too long or answers something else gives no reading, and the last one stays.
// Owns: how each CLI is asked, from which version on, how often, and the limits in time and size. Never: reads a login or a
// token from a file, logs an answer, calls a provider's address itself, estimates a value (accounts/limits.ts reads the answer).

import type { AccountLimits } from '../../../shared/model/providers.ts';
import { runCli, type CliResult } from '../../accounts/cli.ts';
import type { Executable } from '../../accounts/executables.ts';
import { normalizeAntigravityUsage, normalizeCopilotQuota, normalizeGrokBilling, normalizeKimiUsage } from '../../accounts/limits.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import { isRecord } from '../shared.ts';
import type { AcpConnection } from './protocol.ts';
import type { AcpPlanProvider } from './providers.ts';

/** `kimi web` needed 9.5 s to its first line on a loaded PC (2.10.2). */
export const QUOTA_TIMEOUT_MS = 30_000;
/** Most of these readings start a process: not with every check, but before a reading counts as old (monitor.ts, 7 min). */
export const QUOTA_EVERY_MS = 5 * 60_000;
/** A Kimi server that did not answer may be renewing its sign-in: it gets this long to save it (as Claude's, accounts/cli.ts). */
const KIMI_GRACE_MS = 60_000;
const MAX_BYTES = 64 * 1024;

export interface QuotaDeps {
  supervisor: Supervisor;
  /** The neutral folder every probe of a CLI runs in. */
  cwd: string;
  /** The environment the CLI's launches get (childEnv: without API keys). */
  env: NodeJS.ProcessEnv;
  now?: () => number;
}

/** What one login's readings remember across its agent's starts. */
export interface QuotaMemory { askedAt?: number; known?: boolean }

/** The login's agent process, started when it does not run. */
export type QuotaAgent = () => Promise<Pick<AcpConnection, 'request'>>;
/** `fresh`: a check the person asked for (a sign-in) is not held back by the last reading. */
export type QuotaReader = (agent: QuotaAgent, fresh?: boolean) => Promise<AccountLimits | undefined>;

interface Cli { exe: Executable; deps: QuotaDeps; owner: string; agent: QuotaAgent; run(args: string[], more?: Parameters<typeof runCli>[3]): Promise<CliResult> }

interface QuotaSource {
  /** The first version that can be asked this way; an older one could open its sign-in or its screen instead. */
  since?: readonly [number, number, number];
  ask(cli: Cli): Promise<unknown>;
  read(value: unknown, now: number): AccountLimits | undefined;
}

const SOURCES: Readonly<Partial<Record<AcpPlanProvider, QuotaSource>>> = {
  antigravity: { since: [1, 5, 22], ask: askAntigravity, read: normalizeAntigravityUsage },
  'grok-cli': { ask: async (cli) => (await cli.agent()).request('_x.ai/billing', {}, QUOTA_TIMEOUT_MS), read: normalizeGrokBilling },
  'kimi-cli': { since: [2, 7, 0], ask: askKimi, read: normalizeKimiUsage },
  copilot: { since: [1, 0, 80], ask: askCopilot, read: normalizeCopilotQuota },
};

/** Whether `text` (`--version`) names `since` or a later version. */
export function atLeast(text: string, since: readonly number[]): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
  if (!found) return false;
  for (const [at, part] of since.entries()) if (found[at] !== part) return found[at] > part;
  return true;
}

function parsed(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

async function askAntigravity(cli: Cli): Promise<unknown> {
  const { code, stdout } = await cli.run(['usage', '--json']);
  return code === 0 ? parsed(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)) : undefined;
}

/** A JSON-RPC message as the headless Copilot server reads it. */
export const frame = (message: unknown): string => { const body = JSON.stringify(message); return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`; };

/** The answer to request 1 among `Content-Length` frames; undefined while it is not there whole. */
export function framedAnswer(stdout: string): Record<string, unknown> | undefined {
  let rest = Buffer.from(stdout);
  for (;;) {
    const head = /Content-Length: *(\d+)[^]*?\r\n\r\n/i.exec(rest.toString('latin1'));
    if (!head) return undefined;
    const from = head.index + head[0].length, to = from + Number(head[1]);
    if (rest.length < to) return undefined;
    const message = parsed(rest.subarray(from, to).toString('utf8'));
    if (isRecord(message) && message.id === 1 && message.method === undefined) return message;
    rest = rest.subarray(to);
  }
}

async function askCopilot(cli: Cli): Promise<unknown> {
  const { stdout } = await cli.run(['--headless', '--no-auto-update', '--stdio'], {
    stdin: frame({ jsonrpc: '2.0', id: 1, method: 'account.getQuota', params: {} }), until: (text) => framedAnswer(text) !== undefined,
  });
  return framedAnswer(stdout)?.result;
}

/** `text` as an address of this PC, else undefined: the password goes nowhere else. */
function loopback(text: unknown): URL | undefined {
  const url = typeof text === 'string' && URL.canParse(text) ? new URL(text) : undefined;
  return url?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ? url : undefined;
}

async function askKimi(cli: Cli): Promise<unknown> {
  const { exe, deps, owner } = cli;
  const lease = deps.supervisor.spawn({ command: exe.command, args: [...exe.prefixArgs, 'web', '--json', '--port', '0'], owner, kind: 'light', env: deps.env, cwd: deps.cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  let answered = false;
  try {
    const ready = parsed(await firstLine(lease.child));
    const origin = isRecord(ready) ? loopback(ready.origin) : undefined;
    if (!origin || !isRecord(ready) || typeof ready.token !== 'string') return undefined;
    const response = await fetch(new URL('/api/v1/oauth/usage', origin), { headers: { Authorization: `Bearer ${ready.token}` }, redirect: 'error', signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS) });
    const text = await response.text();
    answered = true; // what it renews is saved before it answers
    return response.ok ? parsed(text) : undefined;
  } finally { void (answered ? lease.release() : lease.releaseAfter(KIMI_GRACE_MS)); }
}

/** A process's first line; '' when it ends or takes too long before one is whole. */
function firstLine(child: ReturnType<Supervisor['spawn']>['child']): Promise<string> {
  return new Promise((resolve) => {
    let text = '';
    const finish = (line: string) => { clearTimeout(timer); resolve(line); };
    const timer = setTimeout(() => finish(''), QUOTA_TIMEOUT_MS);
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (text.length < MAX_BYTES) text += chunk.toString();
      if (text.includes('\n')) finish(text.slice(0, text.indexOf('\n')));
    });
    child.once('error', () => finish(''));
    child.once('close', () => finish(''));
  });
}

/** Reads what is left of the plan `exe` is signed in to; undefined where the provider's CLI offers nothing for it. */
export function quotaReader(provider: AcpPlanProvider, exe: Executable, deps: QuotaDeps, memory: QuotaMemory = {}): QuotaReader | undefined {
  const source = SOURCES[provider];
  if (!source) return undefined;
  const owner = `acp-quota:${provider}`;
  const run: Cli['run'] = (args, more) => runCli(deps.supervisor, exe, args, { env: deps.env, cwd: deps.cwd, timeoutMs: QUOTA_TIMEOUT_MS, maxBytes: MAX_BYTES, owner, ...more });
  const now = deps.now ?? Date.now;
  return async (agent, fresh) => {
    if (!fresh && memory.askedAt !== undefined && now() - memory.askedAt < QUOTA_EVERY_MS) return undefined;
    memory.askedAt = now();
    // once it can be asked, a later version can too
    if (source.since) memory.known ||= atLeast((await run(['--version'])).stdout, source.since);
    return source.since && !memory.known ? undefined : source.read(await source.ask({ exe, deps, owner, agent, run }), now());
  };
}
