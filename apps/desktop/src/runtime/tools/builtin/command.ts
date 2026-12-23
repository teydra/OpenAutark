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
// 20.12.2026 (owner: no agent hangs 40 min in one call): a waited command gets a soft wait by its kind (command-kinds.ts);
// still running then, it is held under a run_ id and the call answers "Timeout reached" with its output so far – its
// agent waits on (wait, seconds) or stops it; the hard limit above still ends it.
// 23.12.2026 (2.1.131): a build, a test or a type check (heavy-command.ts) may wait here until memory is back
// (agents/heavy-queue.ts). Its time limit begins when it starts; an abort or a stop ends the wait and it never starts.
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
import { commandKind, KIND_WORDS, SOFT_SECONDS, softSeconds, type CommandKind } from './command-kinds.ts';
import { isHeavyCommand } from './heavy-command.ts';
import { HEAVY_MAX_MS, type HeavyQueue } from '../../agents/heavy-queue.ts';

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
/** Ends one background or held command of this agent by its id; false when none such runs. It wakes nobody when it ends. */
export function stopBackground(id: string, agentId: string): boolean {
  const one = held.get(id);
  if (one && one.agentId === agentId && one.ended === undefined) { held.delete(id); one.stop(); return true; }
  const run = background.get(id);
  if (!run || run.agentId !== agentId) return false;
  run.stopped = 'I stopped it';
  run.controller.abort();
  return true;
}
/** The person stopped the task or it was dropped (tasks/ownership.ts): its background and held commands end, waking nobody. */
export function stopBackgroundOf(taskId: string, why: string): number {
  const runs = [...background.values()].filter((run) => run.taskId === taskId);
  for (const run of runs) { run.stopped = why; run.controller.abort(); }
  const holds = [...held.entries()].filter(([, one]) => one.taskId === taskId && one.ended === undefined);
  for (const [id, one] of holds) { held.delete(id); one.stop(); }
  return runs.length + holds.length;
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
    .then((out) => ended(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')), (error: unknown) => {
      ctx.services.log?.warn('background command failed', { id, error: String(error) });
      ended('Could not run the command.');
    });
  return { content: [{ type: 'text', text: `Started in the background as ${id}; its output goes to ${file} (files.read follows it). When it ends I am woken${taskId ? ` on ${taskId}` : ''} with its exit code and last lines – no need to check on it. shell.exec with stop: "${id}" ends it.` }] };
}

/** A waited command past its soft wait (20.12.2026): it runs on under its id until its agent waits it out or stops it, its
 *  hard limit ends it, or the abort of the call it came from does (the end of the turn, the person's Stop). Its end waits
 *  HELD_KEEP_MS to be read. */
type Held = Run & { agentId: string; taskId?: string; kind: CommandKind; soft: number; seconds: number; fromPc: boolean; ended?: number };
/** A command: `done` is its result once it ends, `sofar` its masked output until now, `stop` ends it, `started` is when it
 *  started (undefined: it still waits for memory). */
type Run = { done: Promise<ToolOutput>; sofar: () => string; stop: () => void; started: () => number | undefined };
const held = new Map<string, Held>();
const HELD_KEEP_MS = 10 * 60_000;
const textResult = (text: string, isError = false): ToolOutput => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

/** The promise's value, or undefined after ms, or 'aborted' when the signal ends the wait first. */
async function within<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | undefined | 'aborted'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  try {
    return await Promise.race([promise, new Promise<undefined | 'aborted'>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
      onAbort = () => resolve('aborted');
      if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
    })]);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

/** The answer at a soft wait: how long it ran, the three ways on, and its output so far; `structured.held` is its id
 *  (a list reads it: command-batch.ts). */
function question(id: string, one: Held): ToolOutput {
  const now = Date.now();
  const started = one.started();
  if (started === undefined) return { structured: { held: id }, ...textResult([
    `Not started yet: this PC is short of memory, and builds, tests and type checks run one after another until it is back. The command starts by itself, about ${HEAVY_MAX_MS / 60_000} min after I gave it at the latest; its time limit begins then.`,
    `shell.exec {wait: "${id}"} waits on, {stop: "${id}"} takes it back. The end of my turn takes it back too; one given with background: true waits and runs without me.`,
  ].join('\n')) };
  const left = Math.max(0, Math.round((started + one.seconds * 1000 - now) / 1000));
  return { structured: { held: id }, ...textResult([
    `Timeout reached: the command still runs after ${Math.round((now - started) / 1000)} s – ${KIND_WORDS[one.kind]} gets ${one.soft} s at a time, and nothing was stopped. Do you want to keep waiting?`,
    `shell.exec {wait: "${id}", seconds: N} waits up to N more seconds; {wait: "${id}"} waits ${one.soft} s again; {stop: "${id}"} ends it.`,
    one.fromPc ? `Its time limit ends it in ${left} s. It runs on that PC: wait and stop go there with the same device.` : `Its time limit ends it in ${left} s; so does the end of my turn.`,
    'Output so far:',
    one.sofar(),
  ].join('\n')) };
}

/** shell.exec `wait`: waits on a held command of this agent for `seconds` (default its soft wait again) – its end, or the question again. */
export async function waitHeld(id: string, ctx: ToolContext, seconds?: number): Promise<ToolOutput> {
  const one = held.get(id);
  if (!one || one.agentId !== (ctx.agent?.id ?? '')) return textResult(`No command ${id} of mine runs or waits to be read here – it ended and was read, was stopped, or ran on another PC.`, true);
  const end = await within(one.done, Math.max(1, Math.min(seconds ?? one.soft, MAX_COMMAND_SECONDS)) * 1000, ctx.signal);
  if (end === 'aborted') return textResult(`Stopped waiting for ${id}.`, true);
  if (!end) return question(id, one);
  held.delete(id);
  const text = end.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  const started = one.started();
  return { ...end, content: [{ type: 'text', text: `${id} ended${started === undefined ? '' : ` after ${Math.round(((one.ended ?? Date.now()) - started) / 1000)} s`}.\n${text}` }] };
}

/** Runs a command and returns its result. With `soft` (shell.exec's waited calls, a list's commands too), a command still
 *  running at its kind's soft wait (command-kinds.ts) is held under an id and the call answers with the question; background
 *  commands pass none. */
export async function runCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; log?: (masked: string) => void; soft?: boolean }): Promise<ToolOutput> {
  const env = checkEnv(input.env);
  const seconds = Math.max(1, Math.min(input.timeoutSeconds ?? DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS));
  const start = async (): Promise<Run | undefined> => {
    const { values: extra, mask } = await resolveMasked(ctx, env); // at spawn, never earlier
    return ctx.signal.aborted ? undefined : startCommand(shell, ctx, input, seconds, extra, mask);
  };
  const queue = ctx.services.heavyCommands;
  const run = queue && isHeavyCommand(input.command) ? startInTurn(queue, ctx, !input.log, start) : await start();
  if (!run) return textResult(NOT_STARTED, true);
  // One that waits for memory answers after a build's soft wait too, also when its own limit is shorter.
  const soft = input.soft ? softSeconds(input.command, seconds) ?? (run.started() === undefined ? SOFT_SECONDS.build : undefined) : undefined;
  if (soft === undefined) return run.done;
  const early = await within(run.done, soft * 1000);
  if (early) return early as ToolOutput;
  const id = `run_${randomUUID().slice(0, 8)}`;
  const taskId = ctx.taskId ?? ctx.split?.parentTaskId;
  const one: Held = { agentId: ctx.agent?.id ?? '', ...(taskId ? { taskId } : {}), kind: commandKind(input.command), soft, seconds, fromPc: Boolean(ctx.fromPc), ...run };
  held.set(id, one);
  void run.done.then(() => {
    one.ended = Date.now();
    const timer = setTimeout(() => { if (held.get(id) === one) held.delete(id); }, HELD_KEEP_MS);
    timer.unref?.();
  });
  return question(id, one);
}

const NOT_STARTED = 'Stopped before the command started.';
/** A wait shorter than this is not worth a word in the result. */
const WAIT_SAID_MS = 5000;

/** A heavy command: it starts when the queue lets it, and gives its place back when it ends. `waited`: its agent waits on it
 *  (no background command) – then a turn a person waits on goes ahead. */
function startInTurn(queue: HeavyQueue, ctx: ToolContext, waited: boolean, start: () => Promise<Run | undefined>): Run {
  const back = new AbortController();
  const signal = AbortSignal.any([ctx.signal, back.signal]);
  const person = waited && ctx.runId !== undefined && ctx.services.dispatcher?.awaited?.(ctx.runId) === true;
  const asked = Date.now();
  const place = queue.enter({ person, signal });
  let run: Run | undefined;
  const done = (async (): Promise<ToolOutput> => {
    const release = place.release ?? await place.wait;
    if (!release) return textResult(NOT_STARTED, true);
    try {
      run = signal.aborted ? undefined : await start();
      if (!run) return textResult(NOT_STARTED, true);
      if (signal.aborted) run.stop();
      const waitedMs = (run.started() ?? asked) - asked;
      const out = await run.done;
      return waitedMs < WAIT_SAID_MS ? out : { ...out, content: [...out.content, { type: 'text', text: `[It waited ${Math.round(waitedMs / 1000)} s for memory before it started.]` }] };
    } catch (error) {
      return textResult(error instanceof WorkforceError ? error.message : 'Could not run the command.', true); // a secret of its env
    } finally { release(); }
  })();
  return { done, sofar: () => run?.sofar() ?? '(none yet)', stop: () => { back.abort(); run?.stop(); }, started: () => (place.release ? asked : run?.started()) };
}

/** Spawns the command. */
function startCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; env?: Record<string, string>; log?: (masked: string) => void }, seconds: number, extra: Record<string, string>, mask: (value: string) => string): Run {
  const controller = new AbortController();
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  let timedOut = false;
  let finish: (code: number | null) => void = () => {};
  const abort = () => { if (!done) { controller.abort(); finish(null); } };
  const streams = [new ShellOutput(), new ShellOutput()];
  const secretEnv = handlesIn(Object.values(input.env ?? {})).length > 0; // a value of its env cut at the end could show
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
  // Output of a command that has not ended, masked as a timed-out one's is: its end may hold a value cut in two.
  const sofar = () => {
    if (secretEnv) return WITHHELD;
    const parts = streams.map((stream) => stream.stopped(redact, 'running'));
    return parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n')) || '(none yet)';
  };
  const result = (async (): Promise<ToolOutput> => { try {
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
    const stopped = timedOut && !secretEnv;
    const parts = streams.map((stream) => (stopped ? stream.stopped(redact) : stream.safe(completed, redact)));
    const body = parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n'));
    const note = timedOut ? `${commandCapNote(seconds)}\n` : '';
    return { content: [{ type: 'text', text: `${note}exit ${timedOut ? 'timeout' : code ?? 'killed'}\n${body}` }], isError: timedOut || code !== 0 };
  } catch {
    return { content: [{ type: 'text', text: 'Could not run the command.' }], isError: true };
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', abort);
  } })();
  return { done: result, sofar, stop: abort, started: () => startedAt };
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
   *  it was printing may stand cut in two and unrecognised (a call with an env secret keeps WITHHELD: command.ts).
   *  20.12.2026: 'running' – the same cut for a held command's output so far. */
  stopped(redact: Redactor, state: 'stopped' | 'running' = 'stopped'): string | null {
    const safe = this.safe(true, redact);
    const cut = Math.min(STOP_CUT, safe?.length ?? 0);
    const note = state === 'running' ? `… [still running: its last ${cut} characters not shown yet]` : `… [stopped here: its last ${cut} characters left out]`;
    return safe === null || !safe ? safe : `${first(safe, Math.max(0, safe.length - STOP_CUT))}\n${note}`;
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
