// One headless run of Google's Antigravity CLI (`agy -p`) for what its ACP chat session does not do: make a picture
// (agy-image.ts) and hear a recording (agy-stt.ts, ACP answers audio: false). The official CLI is called with the
// person's own sign-in; its token is never read or lifted (antigravity.google/terms allows calling the CLI, not that).
// What the model can do is fixed per run, because its words may come from anyone (an agent's prompt, a voice message):
// a folder of its own holds a custom agent whose tool list is all the model has (seen with agy 1.5.26, 08.12.2026: an
// unknown agent name is an error, not a fall back to the full agent; the default agent read a file outside its folder
// although headless); commands, writes, web and MCP are denied for the session as well; and a tool step the caller does
// not allow stops the process and fails the run, so nothing it saw reaches an answer.
// The run's folder and the CLI's own record of the conversation (it keeps a copy of a heard recording) are removed.
// Owns: the run, the watch over its tool steps, the user-safe errors and the clean-up. Never: reads the CLI's token or
// settings, passes an API key (childEnv strips them), uses a shell, or returns the CLI's raw error text.

import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { accountCharge } from '../../../shared/model/charge.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { withinPlan } from '../../accounts/paid-lock.ts';
import { runCli } from '../../accounts/cli.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import { childEnv } from '../../engines/codex/server.ts';
import { ACP_PROVIDERS } from '../../engines/acp/providers.ts';

export interface AgyCall {
  /** The run's own agent: `tools` is every tool its model has. */
  agent: { name: string; tools: readonly string[]; instructions: string };
  prompt: string;
  /** A file the run reads, copied into its folder under the name `as`. */
  file?: { from: string; as: string };
  timeoutMs: number;
  signal?: AbortSignal;
  /** Whether the run may take this tool step (`dir`: the run's folder). Any other step stops it. */
  allows(tool: string, parameters: Record<string, unknown>, dir: string): boolean;
}

export interface AgyDone {
  /** The model's final answer. */
  response: string;
  /** The tool steps it finished. */
  used: readonly string[];
  /** The CLI's folder of this conversation (where a made image lies), removed after `read`. */
  brain: string;
}

/** Runs one call and hands what came back to `read` while its files are still there. */
export type AgyCli = <T>(call: AgyCall, read: (done: AgyDone) => T | Promise<T>) => Promise<T>;

export interface AgyDeps {
  supervisor: Supervisor;
  finder: Pick<ExecutableFinder, 'find'>;
  temp: string;
  /** The vault's redactor: the prompt goes to a model like every engine's input (engines/redacted.ts). */
  redact?: (text: string) => string;
  /** The CLI's own folder (default ~/.gemini/antigravity-cli; tests). */
  home?: string;
  env?: NodeJS.ProcessEnv;
}

const SETTINGS = JSON.stringify({ permissions: { deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] } });
/** The whole event stream of a run; a longer one loses its result line and fails. */
const MAX_OUTPUT = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NAME = 'Google Antigravity';

/** The signed-in Antigravity account that may serve now ("Connected" in Settings); undefined: none, or no CLI runner. */
export function agyAccount(s: Pick<RuntimeServices, 'accounts'> & Partial<Pick<RuntimeServices, 'settings' | 'clock' | 'agy'>>): Account | undefined {
  if (!s.agy) return undefined;
  let accounts: Account[];
  try { accounts = s.accounts.candidates('acp'); } catch { return undefined; }
  return withinPlan(s.settings, accounts, s.clock?.now() ?? Date.now())
    .find((account) => account.provider === 'antigravity' && account.enabled && account.state === 'ok' && accountCharge(account) === 'plan');
}

interface Event {
  event?: string;
  conversation_id?: string;
  step_update?: { step_type?: string; tool_name?: string; state?: string; tool_info?: { parameters?: Record<string, unknown> } };
  result?: { conversation_id?: string; status?: string; response?: string; error?: string };
}

/** Reads the NDJSON stream as it grows; `read` answers true once a step is not allowed. */
function watch(call: AgyCall, dir: string) {
  const state = { at: 0, conversation: undefined as string | undefined, strayed: false, used: [] as string[], result: undefined as Event['result'] };
  const read = (stdout: string): boolean => {
    for (let end = stdout.indexOf('\n', state.at); end >= 0; end = stdout.indexOf('\n', state.at)) {
      const line = stdout.slice(state.at, end);
      state.at = end + 1;
      let event: Event;
      try { event = JSON.parse(line) as Event; } catch { continue; }
      const id = event.conversation_id ?? event.result?.conversation_id;
      if (id && UUID.test(id)) state.conversation ??= id;
      if (event.event === 'result') state.result = event.result;
      const step = event.event === 'step_update' ? event.step_update : undefined;
      if (!step || !(step.tool_name || step.step_type === 'tool' || step.step_type === 'subagent')) continue;
      const tool = step.tool_name ?? step.step_type!;
      if (!call.allows(tool, step.tool_info?.parameters ?? {}, dir)) state.strayed = true;
      else if (step.state === 'DONE') state.used.push(tool);
    }
    return state.strayed;
  };
  return { state, read };
}

/** The CLI's reason as one of our own sentences. */
function failure(said: string): WorkforceError {
  if (/quota|rate.?limit|resource.?exhausted|limit (reached|exceeded)/i.test(said)) return new WorkforceError('rate_limited', `${NAME}'s usage limit is reached. Try again after it resets.`);
  if (/authenticat|not signed in|sign.?in|log.?in|credential/i.test(said)) return new WorkforceError('unavailable', `${NAME} asks for a sign-in. Sign in again in Settings › Models.`);
  return new WorkforceError('unavailable', `${NAME} could not do it.`);
}

const agentFile = ({ name, tools, instructions }: AgyCall['agent']) =>
  `---\nname: ${name}\ndescription: One task of Autark.\ntools:\n${tools.map((tool) => `  - ${tool}\n`).join('')}---\n${instructions}\n`;

export function agyCli(deps: AgyDeps): AgyCli {
  const home = deps.home ?? path.join(os.homedir(), '.gemini', 'antigravity-cli');
  const remove = (target: string) => rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  return async (call, read) => {
    const exe = await deps.finder.find('agy');
    if (!exe) throw new WorkforceError('unavailable', `${NAME} is not installed on this PC.`);
    if (call.signal?.aborted) throw new WorkforceError('cancelled', 'Stopped.');
    const dir = path.join(deps.temp, 'agy', randomUUID());
    const stream = watch(call, dir);
    try {
      await mkdir(path.join(dir, '.agents', 'agents'), { recursive: true });
      await writeFile(path.join(dir, '.agents', 'agents', `${call.agent.name}.md`), agentFile(call.agent));
      if (call.file) await copyFile(call.file.from, path.join(dir, call.file.as));
      const args = [
        '--output-format', 'stream-json', '--disable-slash-commands', '--agent', call.agent.name, '--effort', 'low', '--settings', SETTINGS,
        '--print-timeout', `${Math.ceil(call.timeoutMs / 1000)}s`, '-p', deps.redact?.(call.prompt) ?? call.prompt,
      ];
      const env = childEnv(deps.env ?? process.env, { ...ACP_PROVIDERS.antigravity.env });
      const run = await runCli(deps.supervisor, exe, args, { env, cwd: dir, timeoutMs: call.timeoutMs, maxBytes: MAX_OUTPUT, owner: 'agy-media', signal: call.signal, until: stream.read });
      stream.read(`${run.stdout}\n`);
      const { strayed, result, used, conversation } = stream.state;
      if (call.signal?.aborted) throw new WorkforceError('cancelled', 'Stopped.');
      if (strayed) throw new WorkforceError('unavailable', `${NAME} started something else than asked, so it was stopped.`);
      if (run.timedOut) throw new WorkforceError('timeout', `${NAME} did not answer within ${Math.round(call.timeoutMs / 1000)} s.`);
      if (result?.status !== 'SUCCESS' || !conversation) throw failure(`${result?.error ?? ''}\n${run.stderr}`);
      return await read({ response: result.response ?? '', used, brain: path.join(home, 'brain', conversation) });
    } finally {
      await remove(dir);
      const { conversation } = stream.state; // a plain id (UUID), never a path
      if (conversation) {
        await remove(path.join(home, 'brain', conversation));
        for (const suffix of ['.db', '.db-wal', '.db-shm']) await remove(path.join(home, 'conversations', `${conversation}${suffix}`));
      }
    }
  };
}
