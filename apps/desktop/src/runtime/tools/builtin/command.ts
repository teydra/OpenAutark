// The command runner of shell.exec (files.ts): one shell command on this PC in a
// folder the caller resolved, with a time limit, an output cap and the run's abort. B-080: the shell is
// the caller's ShellSpawn – files.ts defaultShell: PowerShell on Windows (7 where found, else 5.1), sh on macOS and Linux.
// B-080 wave 3: output is decoded as UTF-8 per stream across reads.
// Time limit: the call's `timeoutSeconds`, else DEFAULT_COMMAND_SECONDS (a background command's are longer: 6.1.5); then the app ends the command's own process tree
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
// `background: true` is background.ts, which runs its commands through runCommand here.
// 20.12.2026 (owner: no agent hangs 40 min in one call): a waited command gets a soft wait by its kind (command-kinds.ts);
// still running then, it is held under a run_ id and the call answers "Timeout reached" with its output so far – its
// agent waits on (wait, seconds) or stops it; the hard limit above still ends it.
// 23.12.2026 (2.1.189): or it hands it to the background (background.ts toBackground, takeHeld here): until then such a
// command died with the turn, so its agent sat in one wait after another, up to an hour each. From then on neither the
// turn's end nor the old limit ends it. While one waits for memory inside its call, the call's step says so (ctx.waiting).
// A held command belongs to whoever of its agent started it – the main turn or one part: nobody else moves it or reads its end.
// 23.12.2026 (2.1.131): a build, a test or a type check (heavy-command.ts) may wait here until memory is back
// (agents/heavy-queue.ts). Its time limit begins when it starts; an abort or a stop ends the wait and it never starts.
// Owns: the env checks, the spawn, the collection and the exit text. Never: logs the env or a value.

import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { ToolContext, ToolOutput, ActionDescription } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { agentEnv, asAgent } from '../../engines/wf-shim.ts';
import { ENV_NAME, MAX_ENV, handlesIn, judgeHandles, resolveMasked, withHandles } from '../../secrets/handles.ts';
import type { ShellSpawn } from './files.ts';
import { COMMAND_ENDED, PROGRAM_MARK, endsItself } from '../../system/phone-programs.ts';
import { maskKeyShapes } from '../../secrets/redact.ts';
import { commandKind, KIND_WORDS, SOFT_SECONDS, softSeconds, type CommandKind } from './command-kinds.ts';
import { isHeavyCommand } from './heavy-command.ts';
import { HEAVY_MAX_MS, type HeavyQueue } from '../../agents/heavy-queue.ts';
import { waitWords } from '../../../shared/text/wait-words.ts';
import { safeRedact } from '../outputs.ts';
import { startsWork } from '../work-task.ts';

/** How long a command runs without its own `timeoutSeconds`, and the most one may ask for. */
export const DEFAULT_COMMAND_SECONDS = 600;
export const MAX_COMMAND_SECONDS = 3600;
/** The same for a background command (6.1.5): no turn waits on it, and what it waits for – a queue of checks, a training run – takes hours. */
export const DEFAULT_BACKGROUND_SECONDS = 3600;
export const MAX_BACKGROUND_SECONDS = 24 * 3600;
/** A background log line longer than this is written in parts (each masked as a whole). */
const LOG_LINE = 64 * 1024;

/** What the result says when the limit ended the command (B-072: the app stopped it, nobody declined it). */
function commandCapNote(seconds: number, background: boolean): string {
  return `The app stopped the command after its time limit of ${seconds} s and ended its process tree – nobody declined it. What it did until then stays done: I check that before running it again. A longer job: ${background ? `a larger timeoutSeconds (up to ${MAX_BACKGROUND_SECONDS})` : `a larger timeoutSeconds (up to ${MAX_COMMAND_SECONDS}), or background: true (up to ${MAX_BACKGROUND_SECONDS})`}.`;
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

/** A waited command past its soft wait (20.12.2026): it runs on under its id until its agent waits it out or stops it, its
 *  hard limit ends it, or the abort of the call it came from does (the end of the turn, the person's Stop). Its end waits
 *  HELD_KEEP_MS to be read. `splitId`: the part that started it; `given`: when it was given; `reading`: how many calls wait for its end now. */
type Held = Run & { agentId: string; db: ToolContext['services']['db']; splitId?: string; taskId?: string; drop?: number; command: string; words: CommandWords; given: number; reading: { now: number }; kind: CommandKind; soft: number; limit: Limit; fromPc: boolean; ended?: number; free: () => void };
/** The two lines of a wait on a command, its secrets masked: `runs` while it runs, `queued` while it waits for memory. */
export type CommandWords = { runs: string; queued: string };
/** Masked before they are made: the words cut a command, and half a key is no longer known as one. */
export function commandWords(ctx: ToolContext, command: string, why?: string): CommandWords {
  const [safe, said] = [command, why ?? ''].map((value) => safeRedact(ctx.services.secrets, value));
  return { runs: waitWords(safe, said), queued: waitWords(safe, undefined, true) };
}
/** What ends a command and hears its lines; both change when it moves to the background. `moved` (set while it runs) puts the change to work. */
type Limit = { seconds: number; log?: (masked: string) => void; moved?: () => void };
/** A command: `done` is its result once it ends, `sofar` its masked output until now, `stop` ends it, `started` is when it
 *  started (undefined: it still waits for memory – `turn` resolves when its turn comes, with nothing when it never does). */
type Run = { done: Promise<ToolOutput>; sofar: () => string; stop: () => void; started: () => number | undefined; turn?: Promise<unknown> };
const held = new Map<string, Held>();
const HELD_KEEP_MS = 10 * 60_000;
/** Ends one held command of this agent by its id; false when none such runs. */
export function stopHeld(id: string, agentId: string): boolean {
  const one = held.get(id);
  if (!one || one.agentId !== agentId || one.ended !== undefined) return false;
  held.delete(id);
  one.stop();
  return true;
}
/** The words of a wait on a held command of this agent; `queued`: it waits for memory. */
export function heldCommand(id: string, agentId: string): { words: CommandWords; queued: boolean } | undefined {
  const one = held.get(id);
  return one?.agentId === agentId ? { words: one.words, queued: one.started() === undefined } : undefined;
}
/** Whether a held command still waits for memory, as its wait would say now: it has not started. */
export function heldWaits(id: string): boolean {
  const one = held.get(id);
  return one !== undefined && one.ended === undefined && one.started() === undefined;
}
/** The refusal when another one of this agent – its main turn, another part – started this held command: its end is read there. */
export function heldElsewhere(id: string, ctx: ToolContext): ToolOutput | undefined {
  const one = held.get(id);
  if (!one || one.agentId !== (ctx.agent?.id ?? '') || one.splitId === ctx.split?.splitId) return undefined;
  return textResult(`${id} is a command of ${!one.splitId ? 'my main turn' : ctx.split ? 'another part of me' : 'a part of me'}, not mine here: it is waited for and moved to the background only there, and its end is read there.`, true);
}
/** A wait that begins while its command waits for memory names the command itself once it runs. Returns the call that ends the wait. */
export function sayTurn(ctx: ToolContext, one: { words: CommandWords; turn?: Promise<unknown> }, queued: boolean): () => void {
  let over = false;
  if (queued) void one.turn?.then((came) => { if (came && !over) ctx.waiting?.(one.words.runs); });
  return () => { over = true; };
}
/** Gives a held command that still runs to the background: no turn's end reaches it any more, its limit is `seconds` from
 *  now, and `log` gets its output from the start. Undefined when none such runs here. */
export function takeHeld(id: string, agentId: string): (Pick<Held, 'command' | 'words' | 'given' | 'reading' | 'done' | 'stop' | 'started' | 'turn'> & { move: (seconds: number, log: (masked: string) => void) => void }) | undefined {
  const one = held.get(id);
  if (!one || one.agentId !== agentId || one.ended !== undefined) return undefined;
  held.delete(id);
  return { command: one.command, words: one.words, given: one.given, reading: one.reading, done: one.done, stop: one.stop, started: one.started, turn: one.turn, move: (seconds, log) => { one.free(); one.limit.seconds = seconds; one.limit.log = log; one.limit.moved?.(); } };
}
/** Ends the held commands `which` names that still run – a task's, one company's (background.ts); how many ran. */
export function stopHolds(which: (one: Pick<Held, 'taskId' | 'drop' | 'db'>) => boolean): number {
  const holds = [...held.entries()].filter(([, one]) => which(one) && one.ended === undefined);
  for (const [id, one] of holds) { held.delete(id); one.stop(); }
  return holds.length;
}
export const textResult = (text: string, isError = false): ToolOutput => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

/** The promise's value, or undefined after ms, or 'aborted' when the signal ends the wait first. */
export async function within<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | undefined | 'aborted'> {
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

/** The answer at a soft wait: how long it ran, the ways on – first the one that keeps its agent free –, and its output so far; `structured.held` is its id
 *  (a list reads it: command-batch.ts). */
function question(id: string, one: Held): ToolOutput {
  const now = Date.now();
  const started = one.started();
  if (started === undefined) return { structured: { held: id }, ...textResult([
    `Not started yet: this PC is short of memory, and builds, tests and type checks run one after another until it is back. The command starts by itself, about ${HEAVY_MAX_MS / 60_000} min after I gave it at the latest; its time limit begins then.`,
    one.fromPc ? `shell.exec {wait: "${id}"} waits on, {stop: "${id}"} takes it back. It waits on that PC, also when my turn ends: wait and stop go there with the same device.`
      : `shell.exec {wait: "${id}", background: true} lets it wait and run without me, and its end brings me back; {wait: "${id}"} waits here, {stop: "${id}"} takes it back. The end of my turn takes it back too, unless it is in the background.`,
  ].join('\n')) };
  const left = Math.max(0, Math.round((started + one.limit.seconds * 1000 - now) / 1000));
  return { structured: { held: id }, ...textResult([
    `Timeout reached: the command still runs after ${Math.round((now - started) / 1000)} s – ${KIND_WORDS[one.kind]} gets ${one.soft} s at a time, and nothing was stopped. Do you want to keep waiting?`,
    ...(one.fromPc ? [] : [`If other work of mine can go on, or this takes long: shell.exec {wait: "${id}", background: true} lets it run on without me – I do that work or end my turn, and its end brings me back with the result.`]),
    `If only a little is missing: shell.exec {wait: "${id}", seconds: N} waits here up to N s, {wait: "${id}"} ${one.soft} s again. {stop: "${id}"} ends it.`,
    one.fromPc ? `Its time limit ends it in ${left} s. It runs on that PC: wait and stop go there with the same device.` : `Its time limit ends it in ${left} s; so does the end of my turn. In the background it outlasts both.`,
    'Output so far:',
    one.sofar(),
  ].join('\n')) };
}

/** shell.exec `wait`: waits on a held command of this agent for `seconds` (default its soft wait again) – its end, or the question again. */
export async function waitHeld(id: string, ctx: ToolContext, seconds?: number): Promise<ToolOutput> {
  const one = held.get(id);
  if (!one || one.agentId !== (ctx.agent?.id ?? '')) return textResult(`No command ${id} of mine runs or waits to be read here – it ended and was read, was stopped, or ran on another PC.`, true);
  const elsewhere = heldElsewhere(id, ctx);
  if (elsewhere) return elsewhere;
  const over = sayTurn(ctx, one, one.started() === undefined);
  one.reading.now++; // it may move to the background meanwhile: the end read here comes a second time to nobody
  let end: ToolOutput | undefined | 'aborted';
  try { end = await within(one.done, Math.max(1, Math.min(seconds ?? one.soft, MAX_COMMAND_SECONDS)) * 1000, ctx.signal); } finally { over(); one.reading.now--; }
  if (end === 'aborted') return textResult(`Stopped waiting for ${id}.`, true);
  if (!end) return held.get(id) === one ? question(id, one) : textResult(`${id} has not ended; it went to the background while I waited: I need not wait for it, its end comes to me by itself.`);
  held.delete(id);
  const text = end.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  const started = one.started();
  return { ...end, content: [{ type: 'text', text: `${id} ended${started === undefined ? '' : ` after ${Math.round(((one.ended ?? Date.now()) - started) / 1000)} s`}.\n${text}` }] };
}

/** Runs a command and returns its result. With `soft` (shell.exec's waited calls, a list's commands too), a command still
 *  running at its kind's soft wait (command-kinds.ts) is held under an id and the call answers with the question; background
 *  commands pass none. `waits`: told within this call when a heavy one waits for memory first, with the promise of its turn. */
export async function runCommand(shell: ShellSpawn, call: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; log?: (masked: string) => void; soft?: boolean; why?: string; waits?: (started: () => number | undefined, turn?: Promise<unknown>) => void }): Promise<ToolOutput> {
  const [given, { work, cut, over: ended }] = [Date.now(), startsWork(call)]; // as its task stands now: a drop while it runs ends it
  const env = checkEnv(input.env);
  const [usual, most] = input.log ? [DEFAULT_BACKGROUND_SECONDS, MAX_BACKGROUND_SECONDS] : [DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS]; // only a background command has a log
  const seconds = Math.max(1, Math.min(input.timeoutSeconds ?? usual, most));
  const limit: Limit = { seconds, log: input.log };
  const turn = input.soft ? tied(call.signal) : undefined; // a soft one may leave its turn (takeHeld)
  const ctx = turn ? { ...call, signal: turn.signal } : call;
  const start = async (): Promise<Run | undefined> => {
    const { values: extra, mask } = await resolveMasked(ctx, env); // at spawn, never earlier
    return ctx.signal.aborted || cut() ? undefined : startCommand(shell, ctx, input, limit, extra, mask);
  };
  const notStarted = (why = cut()) => textResult(why ? `Stopped before the command started: its task was ${why}.${goesOn(why)}` : NOT_STARTED, true);
  let answered = false; // the call's step is its own only until it answers
  const working = () => { if (input.soft && !answered) call.waiting?.(undefined); };
  const queue = ctx.services.heavyCommands;
  const run = queue && isHeavyCommand(input.command) ? startInTurn(queue, ctx, !input.log, start, () => notStarted(), working) : await start().catch((error: unknown) => { turn?.free(); throw error; });
  if (!run) { turn?.free(); return notStarted(); }
  if (run.started() === undefined) {
    input.waits?.(run.started, run.turn);
    if (input.soft) call.waiting?.(commandWords(call, input.command).queued);
  }
  // One that waits for memory answers after a build's soft wait too, also when its own limit is shorter.
  const soft = input.soft ? softSeconds(input.command, seconds) ?? (run.started() === undefined ? SOFT_SECONDS.build : undefined) : undefined;
  const early = await (soft === undefined ? run.done : within(run.done, soft * 1000));
  answered = true;
  if (early) { turn?.free(); return early as ToolOutput; }
  const over = ended(); // no list held it until here, so the drop itself did not reach it
  if (over) {
    const [started, sofar] = [run.started(), run.sofar()];
    run.stop(); turn?.free();
    return started === undefined ? notStarted(over) : textResult(`Stopped: its task was ${over} while it ran.${goesOn(over)} Output so far:\n${sofar}`, true);
  }
  const id = `run_${randomUUID().slice(0, 8)}`;
  const one: Held = { agentId: ctx.agent?.id ?? '', db: ctx.services.db, ...(ctx.split ? { splitId: ctx.split.splitId } : {}), ...work, command: input.command, words: commandWords(ctx, input.command, input.why), given, reading: { now: 0 }, kind: commandKind(input.command), soft: soft!, limit, fromPc: Boolean(ctx.fromPc), free: turn!.free, ...run };
  held.set(id, one);
  void run.done.then(() => {
    one.free();
    one.ended = Date.now();
    const timer = setTimeout(() => { if (held.get(id) === one) held.delete(id); }, HELD_KEEP_MS);
    timer.unref?.();
  });
  return question(id, one);
}

/** The turn's abort for one command, until `free` unties it. */
function tied(turn: AbortSignal): { signal: AbortSignal; free: () => void } {
  const own = new AbortController();
  const abort = () => own.abort();
  if (turn.aborted) abort(); else turn.addEventListener('abort', abort, { once: true });
  return { signal: own.signal, free: () => turn.removeEventListener('abort', abort) };
}

const NOT_STARTED = 'Stopped before the command started.';
const goesOn = (over: 'dropped' | 'stopped') => (over === 'dropped' ? ' What I start from now on goes on.' : '');
/** A wait shorter than this is not worth a word in the result. */
const WAIT_SAID_MS = 5000;

/** A heavy command: it starts when the queue lets it, and gives its place back when it ends. `waited`: its agent waits on it
 *  (no background command) – then a turn a person waits on goes ahead. `none`: its result when it never starts. `working`:
 *  told when it starts after a wait. */
function startInTurn(queue: HeavyQueue, ctx: ToolContext, waited: boolean, start: () => Promise<Run | undefined>, none: () => ToolOutput, working: () => void): Run {
  const back = new AbortController();
  const signal = AbortSignal.any([ctx.signal, back.signal]);
  const person = waited && ctx.runId !== undefined && ctx.services.dispatcher?.awaited?.(ctx.runId) === true;
  const asked = Date.now();
  const place = queue.enter({ person, signal });
  let run: Run | undefined;
  const done = (async (): Promise<ToolOutput> => {
    const release = place.release ?? await place.wait;
    if (!release) return none();
    try {
      run = signal.aborted ? undefined : await start();
      if (!run) return none();
      if (signal.aborted) run.stop();
      if (!place.release) working();
      const waitedMs = (run.started() ?? asked) - asked;
      const out = await run.done;
      return waitedMs < WAIT_SAID_MS ? out : { ...out, content: [...out.content, { type: 'text', text: `[It waited ${Math.round(waitedMs / 1000)} s for memory before it started.]` }] };
    } catch (error) {
      return textResult(error instanceof WorkforceError ? error.message : 'Could not run the command.', true); // a secret of its env
    } finally { release(); }
  })();
  return { done, sofar: () => run?.sofar() ?? '(none yet)', stop: () => { back.abort(); run?.stop(); }, started: () => (place.release ? asked : run?.started()), turn: place.wait };
}

/** Spawns the command. */
function startCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; env?: Record<string, string> }, limit: Limit, extra: Record<string, string>, mask: (value: string) => string): Run {
  const controller = new AbortController();
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [done, timedOut, byAndroid] = [false, false, false]; // byAndroid: a phone's system ended it (system/phone-programs.ts)
  let finish: (code: number | null, signal?: NodeJS.Signals | null) => void = () => {};
  const phone = ctx.services.phonePrograms, mark = phone?.commandMark();
  const abort = () => { if (!done) { controller.abort(); finish(null); } };
  const streams = [new ShellOutput(), new ShellOutput()];
  const secretEnv = handlesIn(Object.values(input.env ?? {})).length > 0; // a value of its env cut at the end could show
  const redact = (value: string) => maskKeyShapes(ctx.services.secrets.redact(mask(value)));
  // Bounded per pipe: whole up to its half of MAX_CAPTURE, beyond it start and end (ShellOutput below).
  // Round 18: a background command's log gets whole lines, each masked as the result is, before it is written.
  const open = ['', ''];
  const toLog = (text: string) => { try { limit.log?.(redact(text)); } catch { limit.log?.('[output withheld]\n'); } };
  const logged = (index: number, text: string) => {
    const all = open[index] + text;
    const cut = all.length > LOG_LINE ? all.length : all.lastIndexOf('\n') + 1;
    open[index] = all.slice(cut);
    if (cut) toLog(all.slice(0, cut));
  };
  const take = (index: number, text: string) => { streams[index].append(text); logged(index, text); };
  // Separate pipes: interleaved stderr must not split a match in stdout (or vice versa).
  const decoders = [new StringDecoder('utf8'), new StringDecoder('utf8')];
  const collect = (index: number) => (chunk: Buffer | string) => take(index, typeof chunk === 'string' ? chunk : decoders[index].write(chunk));
  // Output of a command that has not ended, masked as a timed-out one's is: its end may hold a value cut in two.
  const sofar = () => {
    if (secretEnv) return WITHHELD;
    const parts = streams.map((stream) => stream.stopped(redact, 'running'));
    return parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n')) || '(none yet)';
  };
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; abort(); }, limit.seconds * 1000); };
  limit.moved = () => {
    if (!done) arm();
    for (const [index, stream] of streams.entries()) limit.log?.(stream.before(open[index].length, redact)); // what came before its log
  };
  const result = (async (): Promise<ToolOutput> => { try {
    const code = await new Promise<number | null>((resolve, reject) => {
      finish = (exitCode, signal) => {
        if (done) return;
        done = true;
        byAndroid = phone !== undefined && (signal === 'SIGKILL' || exitCode === 137) && !endsItself(input.command) && phone.ended(exitCode, signal);
        resolve(exitCode);
      };
      const data = ctx.services.paths?.data;
      const agent = ctx.fromPc ? undefined : ctx.agent?.id; // B-085: a linked PC's agent is no agent of this runtime
      const child = shell(input.command, { cwd: input.cwd, signal: controller.signal, env: { ...(data ? agentEnv(data, { agent }) : asAgent(process.env, agent)), ...extra, ...(mark ? { [PROGRAM_MARK]: mark } : {}) }, ...(phone ? { killTree: (pid: number, gone?: boolean) => phone.kill(pid, mark, gone) } : {}) });
      child.stdout?.on('data', collect(0));
      child.stderr?.on('data', collect(1));
      child.stdout?.on('error', abort);
      child.stderr?.on('error', abort);
      child.on('error', () => { if (controller.signal.aborted) finish(null); else { done = true; reject(new Error('Could not run the command.')); } });
      child.on('close', finish);
      ctx.signal.addEventListener('abort', abort, { once: true });
      if (ctx.signal.aborted) abort(); else arm();
    });
    decoders.forEach((decoder, index) => take(index, decoder.end()));
    open.forEach((rest) => { if (rest) toLog(rest); });
    const completed = code !== null && !controller.signal.aborted;
    const stopped = timedOut && !secretEnv;
    const parts = streams.map((stream) => (stopped ? stream.stopped(redact) : stream.safe(completed, redact)));
    const body = parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n'));
    const note = timedOut ? `${commandCapNote(limit.seconds, limit.log !== undefined)}\n` : byAndroid ? `${COMMAND_ENDED}\n` : '';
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
  /** What a log that begins late opens with (2.1.189): all but its last `open` characters, a line not whole yet, masked as a
   *  whole; of a pipe that outgrew WHOLE what `stopped` shows. */
  before(open: number, redact: Redactor): string {
    if (this.head !== undefined) return `${this.stopped(redact, 'running') ?? WITHHELD}\n`;
    const whole = this.parts.join('');
    try { return redact(whole.slice(0, whole.length - open)); } catch { return '[output withheld]\n'; }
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
