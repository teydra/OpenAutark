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
// Round 18: each has an id; its agent stops it by id, the person's Stop or a drop of its task stops it too (no wake then),
// and its output, masked line by line, goes to a log file named in the start result.
// Owns: the env checks, the spawn, the collection and the exit text. Never: logs the env or a value.

import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { ToolContext, ToolOutput, ActionDescription } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { agentEnv, asAgent } from '../../engines/wf-shim.ts';
import { ENV_NAME, MAX_ENV, handlesIn, judgeHandles, resolveMasked, withHandles } from '../../secrets/handles.ts';
import type { ShellSpawn } from './files.ts';
import { maskKeyShapes } from '../../secrets/redact.ts';

/** How long a command runs without its own `timeoutSeconds`, and the most one may ask for. */
export const DEFAULT_COMMAND_SECONDS = 600;
export const MAX_COMMAND_SECONDS = 3600;
/** A background log line longer than this is written in parts (each masked as a whole). */
const LOG_LINE = 64 * 1024;

/** What the result says when the limit ended the command (B-072: the app stopped it, nobody declined it). */
function commandCapNote(seconds: number): string {
  return `The app stopped the command after its time limit of ${seconds} s and ended its process tree – nobody declined it. What it did until then stays done: I check that before running it again. A longer job: a larger timeoutSeconds (up to ${MAX_COMMAND_SECONDS}), or start it detached, write its log to a file and read that.`;
}

/** The `env` argument of a command tool. */
export const ENV_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: { type: 'string', maxLength: 8000 },
  description: `Up to ${MAX_ENV} variables. A value can hold "secret://<id>" (e.g. "Bearer secret://<id>"): it is filled in only as the command starts, so the secret never reaches me and output showing it is masked. On Windows the command reads it as $env:NAME.`,
});

/** The env as given, checked (names, count); throws bad_request. */
function checkEnv(env: Record<string, string> | undefined): Record<string, string> {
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

/** Background commands running now, by their id (round 18: each can be stopped – by its agent, the person's Stop, a drop). */
type Running = { agentId: string; taskId?: string; controller: AbortController; stopped?: string };
const background = new Map<string, Running>();
/** The turn-end check: something will still wake that task. */
export function backgroundRunning(agentId: string, taskId?: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId && run.taskId === taskId);
}
/** Whether any background command of this agent runs, on whatever task. */
export function anyBackground(agentId: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId);
}
/** Ends one background command of this agent by its id; false when none such runs. It wakes nobody when it ends. */
export function stopBackground(id: string, agentId: string): boolean {
  const run = background.get(id);
  if (!run || run.agentId !== agentId) return false;
  run.stopped = 'I stopped it';
  run.controller.abort();
  return true;
}
/** The person stopped the task or it was dropped (tasks/ownership.ts): its background commands end, waking nobody. */
export function stopBackgroundOf(taskId: string, why: string): number {
  const runs = [...background.values()].filter((run) => run.taskId === taskId);
  for (const run of runs) { run.stopped = why; run.controller.abort(); }
  return runs.length;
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
  const id = `bg_${randomUUID().slice(0, 8)}`;
  const run: Running = { agentId, ...(taskId ? { taskId } : {}), controller: new AbortController() };
  background.set(id, run);
  const target = taskId ? { taskId } : ctx.conversationId ? { conversationId: ctx.conversationId } : {};
  const command = input.command.slice(0, 120);
  // Round 18: its output, masked line by line before the write, goes to a log file files.read can follow while it runs.
  const dir = path.join(ctx.services.paths?.data ?? os.tmpdir(), 'logs', 'background');
  const file = path.join(dir, `${id}.log`);
  let writing = mkdir(dir, { recursive: true }).then(() => writeFile(file, `$ ${command}\n`)).catch(() => {});
  const log = (text: string) => { writing = writing.then(() => appendFile(file, text)).catch(() => {}); };
  // One kv row while it runs: a restart before it ends wakes its agent once (recoverBackground) instead of never.
  const row = `${agentId} ${taskId ?? ''} ${id}`;
  const kv = ctx.services.db ? new KvRepo(ctx.services.db) : undefined;
  try { kv?.set(BACKGROUND_NS, row, { agentId, command, ...target }, Date.now()); } catch (error) { ctx.services.log?.warn('background command not recorded', { error: String(error) }); }
  const ended = (text: string) => {
    background.delete(id);
    const lines = text.split('\n');
    log(`\n[ended: ${run.stopped ?? lines[0]}]\n`);
    const tail = [lines[0], ...lines.slice(1).slice(-20)].join('\n').slice(-2000);
    try {
      // 'schedule': automatic, as a watch's wake – it counts against the task's brake. A stopped one wakes nobody:
      // its agent or the person ended it on purpose, and a wake would restart work the person stopped.
      if (!run.stopped) ctx.services.wakes.wake({ agentId, reason: 'schedule', ...target, note: `My background command "${command}" (${id}) ended – ${tail}` });
      kv?.delete(BACKGROUND_NS, row); // only after the wake is stored: a wake lost in shutdown leaves the row for the next start
    } catch (error) { ctx.services.log?.warn('background command wake failed', { error: String(error) }); }
  };
  void runCommand(shell, { ...ctx, signal: run.controller.signal }, { ...input, log })
    .then((out) => ended(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')), () => ended('Could not run the command.'));
  return { content: [{ type: 'text', text: `Started in the background as ${id}; its output goes to ${file} (files.read follows it). When it ends I am woken${taskId ? ` on ${taskId}` : ''} with its exit code and last lines – no need to check on it. shell.exec with stop: "${id}" ends it.` }] };
}

export async function runCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; log?: (masked: string) => void }): Promise<ToolOutput> {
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
  // Bounded per pipe: whole up to its half of MAX_CAPTURE, beyond it start and end (ShellOutput below).
  // Round 18: a background command's log gets whole lines, each masked as the result is, before it is written.
  const open = ['', ''];
  const toLog = (text: string) => { try { input.log?.(redact(text)); } catch { input.log?.('[output withheld]\n'); } };
  const logged = (index: number, text: string) => {
    const all = open[index] + text;
    const cut = all.length > LOG_LINE ? all.length : all.lastIndexOf('\n') + 1;
    open[index] = all.slice(cut);
    if (cut) toLog(all.slice(0, cut));
  };
  const take = (index: number, text: string) => { streams[index].append(text); if (input.log) logged(index, text); };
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
    open.forEach((rest) => { if (rest) toLog(rest); });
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

// Owns: bounded per-pipe capture and fail-closed release after redaction. Never: exposes partial raw output.
// A pipe's output is kept whole up to WHOLE characters and masked as a whole. Beyond that (0.3.19, Noah's review 24.11.2026:
// a long build log lost its error at the end) only its first and its last EDGE characters are kept; each is masked as a
// whole, and then MARGIN characters are cut off at its inner edge – where the middle was left out, a stored value or a key
// shape may be cut in two and its part not recognised. MARGIN is longer than any stored value in any spelling the masker
// knows: a value has at most 4096 characters (secrets/groups.ts) of at most 3 UTF-8 bytes each, so its URL-encoded form –
// the longest – at most 36 864 characters, its hex form at most 24 576, its grouped form at most four times its length; a
// PEM key is a few KB. MARGIN must stay above 36 864. The outer ends are the output's own start and end; what remains of
// each side is SIDE characters, so one overflowing pipe fits MAX_RESULT with its note on the middle. Every visible cut
// keeps whole characters: a half of a surrogate pair is no valid UTF-8, and a strict provider could refuse the text.
/** Store only bounded output. Never give a redactor a raw prefix/tail as if it were the full value. */
const MAX_CAPTURE = 1024 * 1024; // both pipes together, kept whole (half each)
const WHOLE = MAX_CAPTURE / 2;
export const MAX_RESULT = 64 * 1024;
const SIDE = 30 * 1024;
export const MARGIN = 48 * 1024;
export const EDGE = SIDE + MARGIN;
export const WITHHELD = '[command output withheld]';
export const STOP_CUT = 512; // longer than an API key or token; a longer stored value cut at the very end could still show its start
type Redactor = (text: string) => string;
const high = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xd800 && c <= 0xdbff; };
const low = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xdc00 && c <= 0xdfff; };
/** The first n characters of text, one less where the cut would leave the high half of a surrogate pair. */
const first = (text: string, n: number) => text.slice(0, n > 0 && n < text.length && high(text, n - 1) ? n - 1 : n);
/** text from index k on, one later where the cut would leave the low half of a surrogate pair. */
const from = (text: string, k: number) => text.slice(k > 0 && k < text.length && low(text, k) ? k + 1 : k);

export class ShellOutput {
  private parts: string[] = [];
  private length = 0;
  private total = 0;
  private head: string | undefined; // set once the pipe outgrew WHOLE: its first EDGE characters
  private tail: string[] = []; // then: its newest chunks, at least the last EDGE and at most about twice that
  private tailLength = 0;
  append(text: string) {
    if (!text) return;
    this.total += text.length;
    if (this.head === undefined) {
      if (this.length + text.length <= WHOLE) { this.parts.push(text); this.length += text.length; return; }
      const whole = this.parts.join('') + text;
      this.head = whole.slice(0, EDGE);
      this.parts = [];
      this.length = 0;
      this.tail = [whole.slice(-EDGE)];
      this.tailLength = this.tail[0].length;
      return;
    }
    this.tail.push(text);
    this.tailLength += text.length;
    if (this.tailLength > 2 * EDGE) { this.tail = [this.tail.join('').slice(-EDGE)]; this.tailLength = EDGE; }
  }
  safe(completed: boolean, redact: Redactor): string | null {
    if (!completed) return null;
    try {
      if (this.head === undefined) return redact(this.parts.join(''));
      const head = redact(this.head);
      const tail = redact(this.tail.join('').slice(-EDGE));
      const start = first(head, Math.min(SIDE, Math.max(0, head.length - MARGIN)));
      const end = from(tail, Math.max(MARGIN, tail.length - SIDE));
      return `${start}\n… [output too long: ${this.total} characters, the middle left out] …\n${end}`;
    } catch { return null; }
  }
  /** 16.12.2026: a command its time limit stopped – masked as a whole, then its last STOP_CUT characters dropped, where a value
   *  it was printing may stand cut in two and unrecognised (a call with an env secret keeps WITHHELD: command.ts). */
  stopped(redact: Redactor): string | null {
    const safe = this.safe(true, redact);
    return safe === null || !safe ? safe : `${first(safe, Math.max(0, safe.length - STOP_CUT))}\n… [stopped here: its last ${Math.min(STOP_CUT, safe.length)} characters left out]`;
  }
  /** A masked text within max (MAX_RESULT; a batch's command its share: command-batch.ts): its start and its end (where a
   *  failure shows) around the cut. Only ever a masked text. */
  static cap(safe: string, max = MAX_RESULT): string {
    if (safe.length <= max) return safe;
    const half = Math.floor(max / 2);
    return `${first(safe, half)}\n… [output capped] …\n${from(safe, safe.length - half)}`;
  }
  view(completed: boolean, redact: Redactor): string {
    const safe = this.safe(completed, redact);
    return safe === null ? WITHHELD : ShellOutput.cap(safe);
  }
}
