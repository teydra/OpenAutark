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
// How long a call stays with its command, and what becomes of one that takes longer, is no matter of the command: every tool call
// goes on by itself then (waits/late.ts). Here it only says what runs (`ctx.late`), and its output moves to a log (Limit.moved).
// 23.12.2026 (2.1.131): a build, a test or a type check (heavy-command.ts) may wait here until memory is back
// (agents/heavy-queue.ts). Its time limit begins when it starts; an abort or a stop ends the wait and it never starts.
// 23.12.2026 (2.1.204): one without a sign of work (agents/quiet-commands.ts) is not stopped, but its agent hears so (command-news.ts). The usual limit, which nobody chose, ends only such a one.
// 6.1.14: from that silence until its next output the end of what it wrote shows too (shell-output.ts atRest): there stands the question it hangs on.
// Owns: the env checks, the spawn, the collection and the exit text. Never: logs the env or a value.

import { StringDecoder } from 'node:string_decoder';
import type { ToolContext, ToolOutput, ActionDescription } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { agentEnv, asAgent } from '../../engines/wf-shim.ts';
import { ENV_NAME, MAX_ENV, handlesIn, judgeHandles, resolveMasked, withHandles } from '../../secrets/handles.ts';
import type { ShellSpawn } from './files.ts';
import { MEMORY_REFUSED } from '../../system/shell-job.ts';
import { COMMAND_ENDED, PROGRAM_MARK, endsItself } from '../../system/phone-programs.ts';
import { maskKeyShapes } from '../../secrets/redact.ts';
import { isHeavyCommand } from './heavy-command.ts';
import type { HeavyQueue } from '../../agents/heavy-queue.ts';
import { waitWords } from '../../../shared/text/wait-words.ts';
import type { Watched } from '../../agents/quiet-commands.ts';
import { safeRedact } from '../outputs.ts';
import { startsWork } from '../work-task.ts';
import { commandCapNote, News } from './command-news.ts';
import { ShellOutput, logCut, logEnd, maskAfter, openKey, WITHHELD } from './shell-output.ts';

/** How long a command runs without its own `timeoutSeconds` – one that still shows signs of work then goes on –, and the most there is.
 *  No turn waits on it (waits/late.ts), and what it waits for, a queue of checks or a training run, takes hours. */
export const DEFAULT_COMMAND_SECONDS = 3600;
export const MAX_COMMAND_SECONDS = 24 * 3600;
/** What a longer job takes, in the note of one its limit ended. */
const LONGER = `a larger timeoutSeconds (up to ${MAX_COMMAND_SECONDS})`;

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

/** The two lines of a wait on a command, its secrets masked: `runs` while it runs, `queued` while it waits for memory. */
// The job list gets only the agent's explanation, never waitWords' fallback (a fragment of the command).
export type CommandWords = { runs: string; queued: string; label?: string };
/** Masked before they are made: the words cut a command, and half a key is no longer known as one. */
export function commandWords(ctx: ToolContext, command: string, why?: string): CommandWords {
  const [safe, said] = [command, why ?? ''].map((value) => safeRedact(ctx.services.secrets, value));
  const explanation = said.replace(/\s+/g, ' ').trim();
  const label = explanation === safe.replace(/\s+/g, ' ').trim() ? '' : explanation.slice(0, 200);
  return { runs: waitWords(safe, said), queued: waitWords(safe, undefined, true), ...(label ? { label } : {}) };
}
/** What ends a command and hears its lines; `log` comes when its call is over and it goes on by itself: `moved` (set while it runs) brings in what came before.
 *  `most`: nobody chose `seconds`, so while it shows signs of work it goes on up to this. `news`: what its agent hears of it meanwhile. */
type Limit = { seconds: number; most?: number; log?: (masked: string) => void; moved?: () => void; news: News };
/** A command: `done` is its result once it ends, `sofar` its masked output until now, `stop` ends it, `started` is when it
 *  started (undefined: it still waits for memory – `turn` resolves when its turn comes, with nothing when it never does; `ahead`: how many wait before it). */
type Run = { done: Promise<ToolOutput>; sofar: () => string; stop: () => void; started: () => number | undefined; spawned: () => boolean; turn?: Promise<unknown>; ahead?: () => number };
/** A wait that begins while its command waits for memory names the command itself once it runs. Returns the call that ends the wait. */
export function sayTurn(ctx: ToolContext, one: { words: CommandWords; turn?: Promise<unknown> }, queued: boolean): () => void {
  let over = false;
  if (queued) void one.turn?.then((came) => { if (came && !over) ctx.waiting?.(one.words.runs); });
  return () => { over = true; };
}
export const textResult = (text: string, isError = false): ToolOutput => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

/** Runs a command to its end and returns its result; what runs it tells its call at once (`ctx.late`). `log`: its lines go there from the start. */
export async function runCommand(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; log?: (masked: string) => void; why?: string }): Promise<ToolOutput> {
  const { cut } = startsWork(ctx); // as its task stands now: a drop while it runs ends it
  const env = checkEnv(input.env);
  const seconds = Math.max(1, Math.min(input.timeoutSeconds ?? DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS));
  const limit: Limit = { seconds, ...(input.timeoutSeconds === undefined ? { most: MAX_COMMAND_SECONDS } : {}), log: input.log, news: ctx.late?.news ?? new News() };
  const start = async (signal = ctx.signal): Promise<Run | undefined> => {
    const { values: extra, mask } = await resolveMasked(ctx, env); // at spawn, never earlier
    return signal.aborted || cut() ? undefined : startCommand(shell, ctx, input, limit, extra, mask);
  };
  const notStarted = () => notStartedFor(cut());
  const queue = ctx.services.heavyCommands;
  const run = queue && isHeavyCommand(input.command) ? startInTurn(queue, ctx, () => limit.log !== undefined, start, notStarted, () => ctx.waiting?.(undefined)) : await start();
  if (!run) return notStarted();
  const words = commandWords(ctx, input.command, input.why);
  if (run.started() === undefined) ctx.waiting?.(words.queued);
  ctx.late?.began({ ...run, command: input.command, words, move: (log) => { limit.log = log; if (run.started() === undefined) log('[waits for memory; it starts by itself]\n'); limit.moved?.(); } });
  return run.done;
}

/** The result of one that never ran; `why`: its task was dropped or stopped. */
export const notStartedFor = (why?: 'dropped' | 'stopped'): ToolOutput => textResult(why ? `Stopped before the command started: its task was ${why}.${goesOn(why)}` : 'Stopped before the command started.', true);
export const goesOn = (over: 'dropped' | 'stopped') => (over === 'dropped' ? ' What I start from now on goes on.' : '');
/** How many wait before one that waits for memory; nothing for the next one. */
export const aheadText = (ahead?: () => number): string => { const before = ahead?.() ?? 0; return before ? ` ${before} wait${before === 1 ? 's' : ''} before it.` : ''; };
/** A wait shorter than this is not worth a word in the result. */
const WAIT_SAID_MS = 5000;

/** A heavy command: it starts when the queue lets it, and gives its place back when it ends. `alone`: nobody waits on it
 *  now (its call is over); else a turn a person waits on goes ahead. `none`: its result when it never starts. `working`:
 *  told when it starts after a wait. */
function startInTurn(queue: HeavyQueue, ctx: ToolContext, alone: () => boolean, start: (signal: AbortSignal) => Promise<Run | undefined>, none: () => ToolOutput, working: () => void): Run {
  const back = new AbortController();
  const signal = AbortSignal.any([ctx.signal, back.signal]);
  const person = !alone() && ctx.runId !== undefined && ctx.services.dispatcher?.awaited?.(ctx.runId) === true;
  const asked = Date.now();
  const place = queue.enter({ person, alone, signal });
  let run: Run | undefined;
  const done = (async (): Promise<ToolOutput> => {
    const release = place.release ?? await place.wait;
    if (!release) return none();
    try {
      run = signal.aborted ? undefined : await start(signal);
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
  return { done, sofar: () => run?.sofar() ?? '(none yet)', stop: () => { back.abort(); run?.stop(); }, started: () => (place.release ? asked : run?.started()), spawned: () => run !== undefined, turn: place.wait, ahead: place.ahead };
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
  const vault = (value: string) => maskKeyShapes(ctx.services.secrets.redact(value));
  const redact = (value: string) => vault(mask(value));
  // Whether a stored value begins at the end of what came (6.1.14); 1, so the end stays out, where nobody can tell.
  const starts = (raw: string) => { try { return ctx.services.secrets.unfinished?.(raw) ?? 1; } catch { return 1; } };
  // Bounded per pipe: whole up to its half of MAX_CAPTURE, beyond it start and end (shell-output.ts).
  // Round 18: the log of one that goes on by itself gets whole lines, each masked as the result is, before it is written.
  const open = ['', ''], had = ['', '']; // had: the raw end of each pipe's log, for the labels that stand there
  const toLog = (index: number, text: string) => {
    let own = ''; // the env's values are masked part by part: a short one withholds the part it shows in, never a later one
    try { own = mask(text); limit.log?.(maskAfter(had[index], own, vault)); } catch { limit.log?.('[output withheld]\n'); }
    had[index] = logEnd(had[index], own);
  };
  const logged = (index: number, text: string) => {
    if (!limit.log) return; // moved works out what is open once there is one
    const all = open[index] + text;
    const cut = logCut(all, redact, starts);
    open[index] = all.slice(cut);
    if (cut) toLog(index, all.slice(0, cut));
  };
  let watch: Watched | undefined;
  let silent = false; // by the watch's judgement, never because somebody asks; its next output ends it
  const take = (index: number, text: string) => { watch?.output(); streams[index].append(text); logged(index, text); };
  // Separate pipes: interleaved stderr must not split a match in stdout (or vice versa).
  const decoders = [new StringDecoder('utf8'), new StringDecoder('utf8')];
  const collect = (index: number) => (chunk: Buffer | string) => { silent = false; take(index, typeof chunk === 'string' ? chunk : decoders[index].write(chunk)); };
  // Output of a command that has not ended, masked as a timed-out one's is: its end may hold a value cut in two, unless it is silent.
  const sofar = () => {
    if (secretEnv) return WITHHELD;
    const parts = ShellOutput.sofar(streams, redact, starts, 'running', silent);
    return parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n')) || '(none yet)';
  };
  limit.news.open = () => (silent && !done && !secretEnv && !streams.some((stream) => stream.half(starts)) ? streams.map((stream, index) => ((limit.log ? open[index] : stream.waits(redact, starts)) ? stream.atRest(redact, true) ?? WITHHELD : '')).filter(Boolean).join('\n') : '');
  const cut = () => { timedOut = true; abort(); };
  const arm = () => {
    clearTimeout(timer);
    if (!watch) delete limit.most; // nobody could tell whether it works
    const { seconds, most } = limit;
    watch?.limitIn(most === undefined ? undefined : seconds * 1000);
    timer = setTimeout(() => {
      if (!watch || most === undefined) return cut();
      // The rest runs from here, not from the answer: the time it takes to judge comes out of the most there is.
      const mine = timer = setTimeout(() => { limit.seconds = most; delete limit.most; cut(); }, (most - seconds) * 1000);
      void watch.works().then((works) => {
        if (done || timer !== mine) return;
        if (works !== false) delete limit.most; // false: the note says that it was quiet
        if (works === false) silent = true;
        if (!works) return cut();
        limit.seconds = most; limit.news.say({ went: { after: seconds, most } });
      });
    }, seconds * 1000);
  };
  limit.moved = () => {
    for (const [index, stream] of streams.entries()) {
      open[index] = stream.waits(redact, starts);
      limit.log?.(stream.before(open[index].length, redact)); // what came before its log
      had[index] = stream.lead(open[index].length, mask);
    }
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
      const agent = ctx.fromPc || ctx.fromCompany !== undefined ? undefined : ctx.agent?.id; // B-085: an agent of a linked PC or another company is none of this runtime
      const child = shell(input.command, { cwd: input.cwd, signal: controller.signal, owner: ctx.fromPc || ctx.fromCompany ? {} : { agentId: agent, runId: ctx.runId }, env: { ...(data ? agentEnv(data, { agent }) : asAgent(process.env, agent)), ...extra, ...(mark ? { [PROGRAM_MARK]: mark } : {}) }, ...(phone ? { killTree: (pid: number, gone?: boolean) => phone.kill(pid, mark, gone) } : {}) });
      if (child.pid !== undefined) watch = ctx.services.quietCommands?.watch(child.pid, { quiet: (quiet) => { silent = true; limit.news.say({ quiet }); }, again: () => limit.news.again() });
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
    const completed = code !== null && !controller.signal.aborted;
    // Ended from outside, its last line may stop in the middle of a stored value, the rest of it on the other pipe (6.1.22).
    const half = !completed && (secretEnv || open.some((rest) => rest && (starts(rest) > 0 || openKey(rest) > 0)));
    for (const [index, rest] of open.entries()) if (rest) toLog(index, half ? `… [its last ${rest.length} characters not shown: they may be part of a secret]\n` : rest);
    const stopped = timedOut && !secretEnv;
    const parts = stopped ? ShellOutput.sofar(streams, redact, starts, 'stopped', silent) : streams.map((stream) => stream.safe(completed, redact));
    // A command its time limit stopped loses its last characters (ShellOutput.stopped), and with them the wrapper's word on memory.
    const refused = timedOut && streams[1].safe(true, (text) => text)?.includes(MEMORY_REFUSED) ? `${MEMORY_REFUSED}: this PC was almost out of it. I run it in smaller pieces, or again when memory is free.\n` : '';
    const body = parts.some((part) => part === null) ? WITHHELD : ShellOutput.cap(parts.filter(Boolean).join('\n'));
    const note = timedOut ? `${commandCapNote(limit.seconds, LONGER, limit.most !== undefined)}\n` : byAndroid ? `${COMMAND_ENDED}\n` : '';
    return { content: [{ type: 'text', text: `${note}${refused}exit ${timedOut ? 'timeout' : code ?? 'killed'}\n${body}` }], isError: timedOut || code !== 0 };
  } catch {
    return { content: [{ type: 'text', text: 'Could not run the command.' }], isError: true };
  } finally {
    clearTimeout(timer);
    watch?.end();
    ctx.signal.removeEventListener('abort', abort);
  } })();
  return { done: result, sofar, stop: abort, started: () => startedAt, spawned: () => true };
}
