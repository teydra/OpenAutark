// The two one-shot calls to Claude Code that a cloud machine needs (measured with 2.1.354 and 2.1.358, docs of the lab in CHANNEL-B):
//   claude -p --cloud <session>     hands a message over; its text goes in on stdin, where no other process reads it
//   claude -p --teleport <session>  copies the session's transcript to this PC; its prompt is a command that calls no model (LOOK)
// A failed send says why as JSON on stdout, a failed read as text on stderr; classify() sorts both into one CloudError.
// Owns: these command lines, their environment and time limits, the sorting, and that no copied transcript stays here.
// Never: opens a login file, or repeats a call by itself.

import { mkdir } from 'node:fs/promises';
import type { Account } from '../../../shared/model/providers.ts';
import { CLAUDE_EXIT_GRACE_MS, runCli, type CliResult } from '../../accounts/cli.ts';
import { loginDir } from '../../accounts/cli-homes.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import { homeEnv } from '../../accounts/sign-in-flows.ts';
import { childEnv } from '../../engines/codex/server.ts';
import { findTranscript, nodeFiles } from '../../engines/claude/files.ts';
import { deleteLeft } from '../../engines/claude/stale.ts';
import { NO_CLI_CRON } from '../../engines/claude/status.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import { CloudError } from '../channel.ts';

export interface CloudCliDeps {
  supervisor: Supervisor;
  finder: Pick<ExecutableFinder, 'find'>;
  /** An empty folder of its own: neither the machine's repository nor anything of the company is there to be read. */
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

/** Measured: 4 to 17 s a call, 10 s for a message of 7.4 MB. */
const CALL_MS = 120_000;
/** Shows the model's name and nothing else: 13 s for a whole look, 2 MB read (24.12.2026), and 2.1.345 and 2.1.354 answer it alike. "/cost" stood here, and since Claude Code
 *  2.1.358 that first reads every session saved under the plan: 3.6 GB and 80 s a look, so machines that were fine counted as not reachable. */
const LOOK = '/model';
/** Older than any look that still runs: its copy is left over, for a look that was cut off never named it. */
const LEFT_MS = 5 * (CALL_MS + CLAUDE_EXIT_GRACE_MS);
const ANSWER_BYTES = 1024 * 1024;
const DETAIL = 300;

/** The account's environment. What marks a process as part of another Claude session, or names another key, stays out. */
export function cloudEnv(account: Pick<Account, 'provider' | 'home'>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(base).filter(([name]) => !/^(CLAUDECODE$|CLAUDE_CODE_|ANTHROPIC_)/i.test(name)));
  return childEnv(clean, { ...NO_CLI_CRON, ...homeEnv(account) });
}

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
const JUST_PASSED_MS = 60 * 60_000;

/**
 * When a used-up plan is free again: "resets 4pm (…)", "will reset at 4pm (…)" or "resets Dec 28, 4:30pm (…)", in this PC's own time.
 * A time that has just passed is no answer: this PC's clock is a little ahead of Claude's, so it is not tomorrow's.
 */
export function resetsAt(text: string, now: number): number | undefined {
  const match = /resets? (?:at )?(?:([A-Za-z]{3})[a-z]* (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (!match) return undefined;
  const at = new Date(now);
  if (match[1]) { const month = MONTHS.indexOf(match[1].toLowerCase()) / 3; if (!Number.isInteger(month) || month < 0) return undefined; at.setMonth(month, Number(match[2])); }
  at.setHours((Number(match[3]) % 12) + (match[5].toLowerCase() === 'pm' ? 12 : 0), Number(match[4] ?? 0), 0, 0);
  if (at.getTime() <= now && now - at.getTime() < JUST_PASSED_MS) return undefined;
  if (at.getTime() <= now) { if (match[1]) at.setFullYear(at.getFullYear() + 1); else at.setDate(at.getDate() + 1); }
  return at.getTime();
}

/** One fault for what the CLI said. A reason nobody has seen yet stays in its own words. */
export function classify(text: string, now: number): CloudError {
  const said = text.trim().split('\n').at(-1)?.trim().replace(/^Error: /, '').slice(0, DETAIL) || 'Claude Code gave no reason.';
  if (/sign-in|auth login|failed to authenticate|\/login|not logged in/i.test(text)) return new CloudError('signed_out', said);
  if (/session not found|invalid session id|is archived/i.test(text)) return new CloudError('gone', said);
  if (/hit your .*limit|limit reached/i.test(text)) return new CloudError('limit', said, { freeAt: resetsAt(text, now) });
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|fetch failed|network error/i.test(text)) return new CloudError('offline', said);
  return new CloudError('other', said);
}

const json = (text: string): Record<string, unknown> | undefined => {
  try { const value: unknown = JSON.parse(text); return value && typeof value === 'object' ? value as Record<string, unknown> : undefined; } catch { return undefined; }
};

/** One call about a machine at a time: a message and a look never overtake each other. */
async function call(deps: CloudCliDeps, account: Account, group: string, args: string[], stdin: string): Promise<CliResult> {
  const exe = await deps.finder.find('claude');
  if (!exe) throw new CloudError('other', 'Claude Code is not installed on this PC.', { unsent: true });
  await mkdir(deps.cwd, { recursive: true });
  const result = await runCli(deps.supervisor, exe, args, {
    env: cloudEnv(account, deps.env), cwd: deps.cwd, stdin, endInput: true, timeoutMs: CALL_MS, maxBytes: ANSWER_BYTES, owner: `cloud:${account.id}`, group, graceMs: CLAUDE_EXIT_GRACE_MS,
  });
  if (result.timedOut) throw new CloudError('offline', 'Claude Code did not answer in 2 minutes.', { why: 'slow' });
  return result;
}

export async function sendText(deps: CloudCliDeps, account: Account, group: string, session: string, text: string): Promise<void> {
  const result = await call(deps, account, group, ['-p', '--cloud', session, '--output-format', 'json'], text);
  const answer = json(result.stdout);
  if (answer?.ok !== true) throw classify(typeof answer?.error === 'string' ? answer.error : result.stderr, Date.now());
}

/** Deletes the copies that looks from `cwd` left behind in `home`, none that a look may still write; how many sessions went. */
export const clearLeft = (home: string, cwd: string): ReturnType<typeof deleteLeft> => deleteLeft(nodeFiles, home, cwd, Date.now() - LEFT_MS);

/** The session's transcript as it is now. The copy Claude Code makes of it among this account's sessions goes again, and so do
 *  copies that earlier looks left behind (left.ts: those that no later look comes for). */
export async function readText(deps: CloudCliDeps, account: Account, group: string, session: string): Promise<string> {
  const home = loginDir(account, deps.env);
  if (home) await clearLeft(home, deps.cwd);
  const result = await call(deps, account, group, ['-p', '--teleport', session, '--output-format', 'json'], LOOK);
  const id = json(result.stdout)?.session_id;
  if (typeof id !== 'string' || !home) throw classify(result.stderr, Date.now());
  const file = await findTranscript(nodeFiles, home, id);
  if (!file) throw new CloudError('other', 'Claude Code left no transcript to read.');
  try { return Buffer.from(await nodeFiles.readFile(file)).toString('utf8'); } finally {
    // The folder first: a transcript that stays, because another program holds it, is found again by the next clearLeft.
    try { await nodeFiles.rmDir(file.slice(0, -'.jsonl'.length)); await nodeFiles.rm(file); } catch { /* what was read counts all the same */ }
  }
}
