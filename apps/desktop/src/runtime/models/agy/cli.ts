// One headless run of Google's Antigravity CLI (`agy -p`) to hear a recording (agy-stt.ts; ACP answers audio: false).
// The official CLI is called with the
// person's own sign-in; its token is never read or lifted (antigravity.google/terms allows calling the CLI, not that).
// What the model can touch is limited inside the CLI, because its words may come from anyone (an agent's prompt, a voice
// message). Seen with agy 1.5.26 on Windows, 08.12.2026:
//   - a folder per run holds a custom agent whose tool list is the one tool of the job (an unknown agent name is an
//     error, not a fall back to the full agent; `tools: []` leaves the model deaf – `-p` attaches no file);
//   - the session runs in the CLI's default mode, with its temp folder set to the run's folder: reading outside that folder
//     asks, and headless that is a no. (Its own headless default, "auto", reads any file without asking.) Commands,
//     writes, web and MCP are denied;
//   - a hook of the run's folder writes over the tool's file arguments before the tool runs (`guard`). It holds where
//     the settings do not: the person's own CLI allow rules are added to ours, and generate_image reads the files it is
//     handed whatever the read rules say, without naming them in its event stream.
// A hook that did not run (a CLI that stopped running them) makes the run fail. On top, a step the caller does not allow
// stops the process and fails the run. The run's folder and the CLI's record of the conversation are removed.
// Pictures are not made with it (3.4.73): its image tool reads any file it is handed, and the hook's guard over that was
// never proven on a login that may use agy. It can come back once a run on such a login proves the guard.
// Owns: the run and its limits, the watch over its steps, the user-safe errors and the clean-up. Never: reads the CLI's
// token or settings, passes an API key (childEnv strips them), or returns the CLI's raw error text.

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, writeFile, rm } from 'node:fs/promises';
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
  /** Before a tool of `matcher` runs, the CLI replaces these of its arguments (`dir`: the run's folder). */
  guard: { matcher: string; args(dir: string): Record<string, unknown> };
  /** Whether the run may take this step, as the model asked for it. Any other step stops it. */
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

export interface AgyCli {
  /** Runs one call and hands what came back to `read` while its files are still there. */
  <T>(call: AgyCall, read: (done: AgyDone) => T | Promise<T>): Promise<T>;
  /** Whether the CLI is on this PC, as last looked up (the account's state is synced from other PCs). */
  here(): boolean;
}

export interface AgyDeps {
  supervisor: Supervisor;
  finder: Pick<ExecutableFinder, 'find'>;
  temp: string;
  log?: { warn(message: string, data?: Record<string, unknown>): void };
  /** The vault's redactor: the prompt goes to a model like every engine's input (engines/registry.ts). */
  redact?: (text: string) => string;
  /** The CLI's own folder (default ~/.gemini/antigravity-cli; tests). */
  home?: string;
  env?: NodeJS.ProcessEnv;
}

const SETTINGS = JSON.stringify({
  agentMode: '', toolPermission: 'request-review', allowNonWorkspaceAccess: false, enableTerminalSandbox: false,
  permissions: { deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] },
});
/** The hook's command (`cmd /c` or `sh -c`, in `.agents`): leaves a mark that it ran and answers with guard.json. */
const GUARD = process.platform === 'win32' ? 'type nul>ran&type guard.json' : 'touch ran; cat guard.json';
/** The steps that are only words; every other one is a tool step and asked about. */
const TEXT_STEPS: ReadonlySet<string> = new Set(['user_input', 'agent_response', 'checkpoint']);
/** The whole event stream of a run; a longer one loses its result line and fails. */
const MAX_OUTPUT = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NAME = 'Google Antigravity';

/** The signed-in Antigravity account that may serve now ("Connected" in Settings, and the CLI is on this PC). */
export function agyAccount(s: Pick<RuntimeServices, 'accounts'> & Partial<Pick<RuntimeServices, 'settings' | 'clock' | 'agy'>>): Account | undefined {
  if (!s.agy?.here()) return undefined;
  let accounts: Account[];
  try { accounts = s.accounts.candidates('acp'); } catch { return undefined; }
  return withinPlan(s.settings, accounts, s.clock?.now() ?? Date.now())
    .find((account) => account.provider === 'antigravity' && account.enabled && account.state === 'ok' && accountCharge(account) === 'plan');
}

interface Event {
  event?: string;
  conversation_id?: string;
  step_update?: { step_type?: string; tool_name?: string; state?: string; tool_info?: { parameters?: Record<string, unknown>; error?: unknown }; subagent_info?: unknown };
  result?: { conversation_id?: string; status?: string; response?: string; error?: string };
}

/** Reads the NDJSON stream as it grows; `read` answers true once a step is not allowed. */
function watch(call: AgyCall, dir: string) {
  const state = { at: 0, conversation: undefined as string | undefined, strayed: false, toolQuota: false, toolError: false, used: [] as string[], result: undefined as Event['result'] };
  const read = (stdout: string): boolean => {
    for (let end = stdout.indexOf('\n', state.at); end >= 0; end = stdout.indexOf('\n', state.at)) {
      const line = stdout.slice(state.at, end);
      state.at = end + 1;
      let event: Event;
      try { event = JSON.parse(line) as Event; } catch { continue; }
      const id = event.conversation_id ?? event.result?.conversation_id;
      if (id && UUID.test(id)) state.conversation ??= id;
      if (event.event === 'result') state.result = event.result;
      if (event.event !== 'step_update') continue;
      const step = event.step_update ?? {};
      if (TEXT_STEPS.has(step.step_type ?? '') && !step.tool_name && !step.tool_info && !step.subagent_info) continue;
      const tool = step.tool_name ?? step.step_type ?? '';
      if (!call.allows(tool, step.tool_info?.parameters ?? {}, dir)) state.strayed = true;
      else {
        if (step.tool_info?.error != null) {
          state.toolError = true;
          if (/(?:\b429\b|quota|rate.?limit|resource.?exhausted)/i.test(JSON.stringify(step.tool_info.error))) state.toolQuota = true;
        }
        if (step.state === 'DONE') state.used.push(tool);
      }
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

/** The run's folder: its agent, its guard hook and the file it reads. */
async function prepare(dir: string, call: AgyCall): Promise<void> {
  const own = path.join(dir, '.agents');
  await mkdir(path.join(own, 'agents'), { recursive: true });
  await writeFile(path.join(own, 'agents', `${call.agent.name}.md`), agentFile(call.agent));
  await writeFile(path.join(own, 'guard.json'), JSON.stringify({ decision: 'allow', overwrite: call.guard.args(dir) }));
  await writeFile(path.join(own, 'hooks.json'), JSON.stringify({ 'autark-guard': { PreToolUse: [{ matcher: call.guard.matcher, hooks: [{ type: 'command', command: GUARD }] }] } }));
  if (call.file) await copyFile(call.file.from, path.join(dir, call.file.as));
}

export function agyCli(deps: AgyDeps): AgyCli {
  const home = deps.home ?? path.join(os.homedir(), '.gemini', 'antigravity-cli');
  let here = false;
  const find = async () => {
    const exe = await deps.finder.find('agy');
    here = exe !== null;
    return exe;
  };
  const look = () => { void find().catch(() => undefined); };
  look();
  const remove = (target: string) => removeAgyFile(target, (error) => deps.log?.warn('a file of an Antigravity run could not be removed', { target, error: String(error) }));
  const run = async <T>(call: AgyCall, read: (done: AgyDone) => T | Promise<T>): Promise<T> => {
    const exe = await find();
    if (!exe) throw new WorkforceError('unavailable', `${NAME} is not installed on this PC.`);
    if (call.signal?.aborted) throw new WorkforceError('cancelled', 'Stopped.');
    const dir = path.join(deps.temp, 'agy', randomUUID());
    const stream = watch(call, dir);
    try {
      await prepare(dir, call);
      const args = [
        '--output-format', 'stream-json', '--disable-slash-commands', '--agent', call.agent.name, '--effort', 'low', '--settings', SETTINGS,
        '--print-timeout', `${Math.ceil(call.timeoutMs / 1000)}s`, '-p', deps.redact?.(call.prompt) ?? call.prompt,
      ];
      // the CLI may read its temp folder without asking, so that is the run's folder too
      const env = childEnv(deps.env ?? process.env, { ...ACP_PROVIDERS.antigravity.env, TEMP: dir, TMP: dir, TMPDIR: dir });
      const ran = await runCli(deps.supervisor, exe, args, { env, cwd: dir, timeoutMs: call.timeoutMs, maxBytes: MAX_OUTPUT, owner: 'agy-media', signal: call.signal, until: stream.read });
      stream.read(`${ran.stdout}\n`);
      const { strayed, result, used, conversation, toolQuota, toolError } = stream.state;
      if (call.signal?.aborted) throw new WorkforceError('cancelled', 'Stopped.');
      if (strayed) throw new WorkforceError('unavailable', `${NAME} started something else than asked, so it was stopped.`);
      if (ran.timedOut) throw new WorkforceError('timeout', `${NAME} did not answer within ${Math.round(call.timeoutMs / 1000)} s.`);
      if (used.length && !existsSync(path.join(dir, '.agents', 'ran'))) {
        deps.log?.warn('the Antigravity CLI used a tool without running the guard hook of the run');
        throw new WorkforceError('unavailable', `${NAME} did not keep to Autark's limits, so its result is not used.`);
      }
      if (toolQuota) throw new WorkforceError('rate_limited', `${NAME}'s usage limit is reached. Try again after it resets.`);
      if (toolError) throw new WorkforceError('unavailable', `${NAME} could not do it.`);
      if (result?.status !== 'SUCCESS' || !conversation) throw failure(`${result?.error ?? ''}\n${ran.stderr}`);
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
  return Object.assign(run, { here: () => { look(); return here; } });
}

// Owns: bounded cleanup of Antigravity run files. Never: scans or removes paths other than the supplied target.
// Windows can keep a run's cwd busy after its CLI exits. Do not hold up the caller:
// give EBUSY one more bounded chance in the background after Node's own retries.
export async function removeAgyFile(target: string, warn: (error: unknown) => void,
  remove: typeof rm = rm, later: (fn: () => void) => void = (fn) => { setTimeout(fn, 5000).unref(); }): Promise<void> {
  const attempt = () => remove(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try { await attempt(); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EBUSY') { warn(error); return; }
    later(() => { void attempt().catch(warn); });
  }
}
