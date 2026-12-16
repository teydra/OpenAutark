// The command runner of shell.exec (files.ts): one shell command on this PC in a
// folder the caller resolved, with a time limit, an output cap and the run's abort. B-080: the shell is
// the caller's ShellSpawn – files.ts defaultShell: PowerShell on Windows (7 where found, else 5.1), sh on macOS and Linux.
// B-080 wave 3: output is decoded as UTF-8 per stream across reads.
// Time limit: the call's `timeoutSeconds`, else DEFAULT_COMMAND_SECONDS; then the app ends the command's own process tree
// by PID – never by program name, other runs use the same executables (feedback 0B998EAF: a dev server held the pipes 4.8 h).
// B-044: `env` adds variables; a value may hold secret://<id> handles, resolved at spawn by the vault
// (secrets/handles.ts – owner 29.10.2026: every stored secret works in a command, any length – card data, CVCs and
// 2FA codes included). The output has each value the command received masked by its handle (its raw and encoded
// forms, any length – a short value that shows withholds the whole output; handles.ts maskValues), then passes the
// leak redactor like every tool output (tools/outputs.ts).
// B-072: the command starts in the engines' env (engines/wf-shim.ts agentEnv): `wf` is the app's client first on
// PATH (on Windows never system32's WF.msc) and AUTARK_DATA names this data folder; B-080: Codex's rg last on PATH
// (Windows) and PYTHONUTF8=1 come from the same env. B-085: AUTARK_AGENT = the calling agent (its `wf` writes as it),
// never for a linked PC's call (that agent is not one of this runtime's).
// 16.12.2026: `background` (runInBackground) returns at once and wakes the agent on its task when the command ends;
// one kv row per running one, so a restart before its end wakes the agent once with "outcome unknown" (recoverBackground).
// Owns: the env checks, the spawn, the collection and the exit text. Never: logs the env or a value.

import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { agentEnv, asAgent } from '../../engines/wf-shim.ts';
import { ENV_NAME, MAX_ENV, handlesIn, judgeHandles, resolveMasked, withHandles } from '../../secrets/handles.ts';
import type { ActionDescription } from '../types.ts';
import type { ShellSpawn } from './files.ts';
import { maskKeyShapes } from '../../secrets/redact.ts';
import { ShellOutput, WITHHELD } from './shell-output.ts';

/** How long a command runs without its own `timeoutSeconds`, and the most one may ask for. */
export const DEFAULT_COMMAND_SECONDS = 600;
export const MAX_COMMAND_SECONDS = 3600;

/** What the result says when the limit ended the command (B-072: the app stopped it, nobody declined it). */
export function commandCapNote(seconds: number): string {
  return `The app stopped the command after its time limit of ${seconds} s and ended its process tree – nobody declined it. What it did until then stays done: I check that before running it again. A longer job: a larger timeoutSeconds (up to ${MAX_COMMAND_SECONDS}), or start it detached, write its log to a file and read that.`;
}

/** The `env` argument of a command tool. */
export const ENV_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: { type: 'string', maxLength: 8000 },
  description: `Up to ${MAX_ENV} variables; a value can hold "secret://<id>" (e.g. "Bearer secret://<id>"), replaced only as the command starts – the value never reaches me and output showing it is masked. On Windows the command reads it as $env:NAME.`,
});

/** The env as given, checked (names, count); throws bad_request. */
export function checkEnv(env: Record<string, string> | undefined): Record<string, string> {
  const entries = Object.entries(env ?? {});
  if (entries.length > MAX_ENV) throw new WorkforceError('bad_request', `At most ${MAX_ENV} environment variables.`);
  for (const [name] of entries) if (!ENV_NAME.test(name)) throw new WorkforceError('bad_request', `"${name.slice(0, 40)}" is not an environment variable name (letters, digits, "_").`);
  return Object.fromEntries(entries);
}

/** A command call's action with its env secrets (the 'secret' category); a secret the env cannot take throws. */
export function commandAction(ctx: ToolContext, action: ActionDescription, env: Record<string, string> | undefined): ActionDescription {
  const ids = handlesIn(Object.values(checkEnv(env)));
  if (!ids.length) return action;
  const judged = judgeHandles(ctx, ids);
  if ('problem' in judged) throw new WorkforceError('forbidden', judged.problem);
  return withHandles(action, judged, 'in its environment', true);
}

/** Background commands running now, as "<agentId> <taskId>" (the turn-end check: something will still wake that task). */
const background = new Map<string, number>();
export function backgroundRunning(agentId: string, taskId?: string): boolean {
  return (background.get(`${agentId} ${taskId ?? ''}`) ?? 0) > 0;
}

const BACKGROUND_NS = 'shell.background';
type BackgroundRow = { agentId: string; command: string; taskId?: string; conversationId?: string };

/** At start (tasks/ownership.ts recover): each background command the last run of Autark did not see end wakes its agent
 *  once – its outcome is unknown, never rerun blindly – and its row goes. Returns how many woke. */
export function recoverBackground(s: Pick<RuntimeServices, 'db' | 'wakes'> & Partial<Pick<RuntimeServices, 'log'>>): number {
  const kv = new KvRepo(s.db);
  let woken = 0;
  for (const { key, value } of kv.list<BackgroundRow>(BACKGROUND_NS)) {
    try {
      if (value?.agentId) {
        s.wakes.wake({ agentId: value.agentId, reason: 'retry', ...(value.taskId ? { taskId: value.taskId } : value.conversationId ? { conversationId: value.conversationId } : {}),
          note: `Autark restarted while my background command "${value.command}" ran; its outcome is unknown – I check its result before running it again.` });
        woken++;
      }
      kv.delete(BACKGROUND_NS, key);
    } catch (error) { s.log?.warn('background command not recovered', { error: String(error) }); }
  }
  return woken;
}

/** Starts the command without waiting; when it ends, its agent is woken on the task it came from with the exit code and
 *  last lines. Same limits as a waited command, not ended with the turn. No polling. */
export function runInBackground(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string> }): ToolOutput {
  const agentId = ctx.agent.id;
  const taskId = ctx.taskId ?? ctx.split?.parentTaskId;
  const key = `${agentId} ${taskId ?? ''}`;
  background.set(key, (background.get(key) ?? 0) + 1);
  const target = taskId ? { taskId } : ctx.conversationId ? { conversationId: ctx.conversationId } : {};
  const command = input.command.slice(0, 120);
  // One kv row while it runs: a restart before it ends wakes its agent once (recoverBackground) instead of never.
  const row = `${key} ${randomUUID()}`;
  const kv = ctx.services.db ? new KvRepo(ctx.services.db) : undefined;
  try { kv?.set(BACKGROUND_NS, row, { agentId, command, ...target }, Date.now()); } catch (error) { ctx.services.log?.warn('background command not recorded', { error: String(error) }); }
  const ended = (text: string) => {
    const left = (background.get(key) ?? 1) - 1;
    if (left > 0) background.set(key, left); else background.delete(key);
    const lines = text.split('\n');
    const tail = [lines[0], ...lines.slice(1).slice(-20)].join('\n').slice(-2000);
    try {
      // 'schedule': automatic, as a watch's wake – it counts against the task's brake
      ctx.services.wakes.wake({ agentId, reason: 'schedule', ...target, note: `My background command "${command}" ended – ${tail}` });
      kv?.delete(BACKGROUND_NS, row); // only after the wake is stored: a wake lost in shutdown leaves the row for the next start
    } catch (error) { ctx.services.log?.warn('background command wake failed', { error: String(error) }); }
  };
  void runCommand(shell, { ...ctx, signal: new AbortController().signal }, input)
    .then((out) => ended(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')), () => ended('Could not run the command.'));
  return { content: [{ type: 'text', text: `Started in the background. When it ends I am woken${taskId ? ` on ${taskId}` : ''} with its exit code and last lines – no need to check on it.` }] };
}

export async function runCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string> }): Promise<ToolOutput> {
  const { values: extra, mask } = await resolveMasked(ctx, checkEnv(input.env)); // at spawn, never earlier
  if (ctx.signal.aborted) return { content: [{ type: 'text', text: 'Stopped before the command started.' }], isError: true };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  let timedOut = false;
  let finish: (code: number | null) => void = () => {};
  const abort = () => { if (!done) { controller.abort(); finish(null); } };
  const seconds = Math.max(1, Math.min(input.timeoutSeconds ?? DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS));
  const streams = [new ShellOutput(), new ShellOutput()];
  const redact = (value: string) => maskKeyShapes(ctx.services.secrets.redact(mask(value)));
  // Bounded per pipe: whole up to its half of MAX_CAPTURE, beyond it start and end (shell-output.ts).
  const take = (index: number, text: string) => streams[index].append(text);
  // Separate pipes: interleaved stderr must not split a match in stdout (or vice versa).
  const decoders = [new StringDecoder('utf8'), new StringDecoder('utf8')];
  const collect = (index: number) => (chunk: Buffer | string) => take(index, typeof chunk === 'string' ? chunk : decoders[index].write(chunk));
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      finish = (exitCode) => {
        if (done) return;
        done = true;
        resolve(exitCode);
      };
      const data = ctx.services.paths?.data;
      const agent = ctx.fromPc ? undefined : ctx.agent?.id; // B-085: a linked PC's agent is no agent of this runtime
      const child = shell(input.command, { cwd: input.cwd, signal: controller.signal, env: { ...(data ? agentEnv(data, { agent }) : asAgent(process.env, agent)), ...extra } });
      child.stdout?.on('data', collect(0));
      child.stderr?.on('data', collect(1));
      child.stdout?.on('error', abort);
      child.stderr?.on('error', abort);
      child.on('error', () => { if (controller.signal.aborted) finish(null); else { done = true; reject(new Error('Could not run the command.')); } });
      child.on('close', finish);
      ctx.signal.addEventListener('abort', abort, { once: true });
      if (ctx.signal.aborted) abort();
      else timer = setTimeout(() => { timedOut = true; abort(); }, seconds * 1000);
    });
    decoders.forEach((decoder, index) => take(index, decoder.end()));
    const completed = code !== null && !controller.signal.aborted;
    const stopped = timedOut && !handlesIn(Object.values(input.env ?? {})).length; // a value of its env cut at the end could show
    const parts = streams.map((stream) => (stopped ? stream.stopped(redact) : stream.safe(completed, redact)));
    const body = parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n'));
    const note = timedOut ? `${commandCapNote(seconds)}\n` : '';
    return { content: [{ type: 'text', text: `${note}exit ${timedOut ? 'timeout' : code ?? 'killed'}\n${body}` }], isError: timedOut || code !== 0 };
  } catch {
    return { content: [{ type: 'text', text: 'Could not run the command.' }], isError: true };
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', abort);
  }
}
