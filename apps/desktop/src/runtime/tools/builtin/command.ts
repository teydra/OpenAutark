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
// 23.12.2026 (2.1.204): one without a sign of work (agents/quiet-commands.ts) is not stopped, but its agent hears so and a wait on it ends (command-news.ts). The usual limit, which nobody chose, ends only such a one.
// 6.1.14: from that silence until its next output the end of what it wrote shows too (shell-output.ts atRest): there stands the question it hangs on.
// A command that only waits starts no process: the app keeps its time (bare-wait.ts).
// Owns: the env checks, the spawn, the collection and the exit text. Never: logs the env or a value.

import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { ownerKey, type ToolContext, type ToolOutput, type ActionDescription } from '../types.ts';
import { workStopSignal } from '../../agents/work-stop.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { agentEnv, asAgent } from '../../engines/wf-shim.ts';
import { ENV_NAME, MAX_ENV, handlesIn, judgeHandles, resolveMasked, withHandles } from '../../secrets/handles.ts';
import type { ShellSpawn } from './files.ts';
import { MEMORY_REFUSED } from '../../system/shell-job.ts';
import { COMMAND_ENDED, PROGRAM_MARK, endsItself } from '../../system/phone-programs.ts';
import { maskKeyShapes } from '../../secrets/redact.ts';
import { bareWait } from './bare-wait.ts';
import { commandKind, KIND_WORDS, SOFT_SECONDS, softSeconds, type CommandKind } from './command-kinds.ts';
import { isHeavyCommand } from './heavy-command.ts';
import { HEAVY_MAX_MS, type HeavyQueue } from '../../agents/heavy-queue.ts';
import { waitWords } from '../../../shared/text/wait-words.ts';
import type { Watched } from '../../agents/quiet-commands.ts';
import { safeRedact } from '../outputs.ts';
import { startsWork } from '../work-task.ts';
import { AWAY, commandCapNote, limitText, News, within, wordText, type Word } from './command-news.ts';
import { tied } from './command-turn.ts';
import { ShellOutput, logCut, logEnd, maskAfter, openKey, WITHHELD } from './shell-output.ts';

/** How long a command runs without its own `timeoutSeconds`, and the most one may ask for. */
export const DEFAULT_COMMAND_SECONDS = 600;
export const MAX_COMMAND_SECONDS = 3600;
/** The same for a background command (6.1.5): no turn waits on it, and what it waits for – a queue of checks, a training run – takes hours. */
export const DEFAULT_BACKGROUND_SECONDS = 3600;
export const MAX_BACKGROUND_SECONDS = 24 * 3600;
/** What a longer job takes, in the note of one its limit ended. */
const LONGER = { background: `a larger timeoutSeconds (up to ${MAX_BACKGROUND_SECONDS})`, waited: `a larger timeoutSeconds (up to ${MAX_COMMAND_SECONDS}), or background: true (up to ${MAX_BACKGROUND_SECONDS})` };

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
 *  HELD_KEEP_MS to be read. One for another company's agent outlasts its call, whose connection closes with the answer; the
 *  person's "Stop all" ends it. `agentId`: whose it is (ownerKey). `from`: where its agent sits when that is not here. `splitId`: the part that started it; `given`: when it was given; `reading`: how many calls wait for its end now. */
type Held = Run & { conversationId?: string; agentId: string; db: ToolContext['services']['db']; splitId?: string; taskId?: string; drop?: number; command: string; words: CommandWords; given: number; reading: { now: number }; kind: CommandKind; soft: number; limit: Limit; from?: 'pc' | 'company'; ended?: number; free: () => void };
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
/** What ends a command and hears its lines; both change when it moves to the background. `moved` (set while it runs) puts the change to work.
 *  `most`: nobody chose `seconds`, so while it shows signs of work it goes on up to this. `news`: what its agent hears of it meanwhile. */
type Limit = { seconds: number; most?: number; log?: (masked: string) => void; moved?: () => void; news: News };
/** A command: `done` is its result once it ends, `sofar` its masked output until now, `stop` ends it, `started` is when it
 *  started (undefined: it still waits for memory – `turn` resolves when its turn comes, with nothing when it never does; `ahead`: how many wait before it). */
type Run = { done: Promise<ToolOutput>; sofar: () => string; stop: () => void; started: () => number | undefined; spawned: () => boolean; turn?: Promise<unknown>; ahead?: () => number };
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
  if (!one || one.agentId !== ownerKey(ctx) || one.splitId === ctx.split?.splitId) return undefined;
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
export function takeHeld(id: string, agentId: string, db?: Held['db']): (Pick<Held, 'conversationId' | 'command' | 'words' | 'given' | 'reading' | 'done' | 'stop' | 'started' | 'turn' | 'ahead'> & { news: News; move: (seconds: number, log: (masked: string) => void, most?: number) => void }) | undefined {
  const one = held.get(id);
  if (!one || one.agentId !== agentId || one.ended !== undefined || (db && one.db !== db)) return undefined;
  held.delete(id);
  return { conversationId: one.conversationId, command: one.command, words: one.words, given: one.given, reading: one.reading, done: one.done, stop: one.stop, started: one.started, turn: one.turn, ahead: one.ahead, news: one.limit.news, move: (seconds, log, most) => { one.free(); Object.assign(one.limit, { seconds, log, most }); one.limit.moved?.(); } };
}
/** Ends the held commands `which` names that still run – a task's, an agent's, one company's (background.ts); how many ran. */
export function stopHolds(which: (one: Pick<Held, 'agentId' | 'taskId' | 'drop' | 'db'>) => boolean): number {
  const holds = [...held.entries()].filter(([, one]) => which(one) && one.ended === undefined);
  for (const [id, one] of holds) { held.delete(id); one.stop(); }
  return holds.length;
}
export const textResult = (text: string, isError = false): ToolOutput => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

/** The answer at a soft wait: how long it ran, the ways on – first the one that keeps its agent free –, and its output so far; `structured.held` is its id
 *  (a list reads it: command-batch.ts). `words`: what there is to say of it; that it is quiet ended the wait; `called`: that somebody calls its agent did. */
function question(id: string, one: Held, words: Word[] = one.limit.news.take(), called = false): ToolOutput {
  const now = Date.now();
  const started = one.started();
  if (started === undefined) return { structured: { held: id }, ...textResult([
    `Not started yet: this PC is short of memory, and builds, tests and type checks run one after another until it is back. The command starts by itself, about ${HEAVY_MAX_MS / 60_000} min after I gave it at the latest; its time limit begins then.${aheadText(one.ahead)}`,
    one.from ? `shell.exec {wait: "${id}"} waits on, {stop: "${id}"} takes it back. It waits ${AWAY[one.from].where}, also when my turn ends: wait and stop go there with the same ${AWAY[one.from].arg}.`
      : `shell.exec {wait: "${id}", background: true} lets it wait and run without me – there it keeps its place until memory is back, however long that takes –, and its end brings me back; {wait: "${id}"} waits here, {stop: "${id}"} takes it back. The end of my turn takes it back too, unless it is in the background.`,
  ].join('\n')) };
  const left = Math.max(0, Math.round((started + one.limit.seconds * 1000 - now) / 1000));
  const still = `the command still runs after ${Math.round((now - started) / 1000)} s`;
  return { structured: { held: id }, ...textResult([
    called ? `Somebody calls me, so this wait ended early: ${still}, and nothing was stopped. I answer the call first.`
      : words.some((word) => 'quiet' in word) ? `No sign of work: ${still}. Do you want to keep waiting?`
      : `Timeout reached: ${still} – ${KIND_WORDS[one.kind]} gets ${one.soft} s at a time, and nothing was stopped. Do you want to keep waiting?`,
    ...words.map((word) => `It ${wordText(word)}`),
    ...(one.from ? [] : [`If other work of mine can go on, or this takes long: shell.exec {wait: "${id}", background: true} lets it run on without me – I do that work or end my turn, and its end brings me back with the result.`]),
    `If only a little is missing: shell.exec {wait: "${id}", seconds: N} waits here up to N s, {wait: "${id}"} ${one.soft} s again. {stop: "${id}"} ends it.`,
    limitText(left, one.limit.most, one.from),
    'Output so far:',
    one.sofar(),
  ].join('\n')) };
}

/** shell.exec `wait`: waits on a held command of this agent for `seconds` (default its soft wait again) – its end, or the
 *  question again, which comes at once when the command shows no sign of work any more. */
export async function waitHeld(id: string, ctx: ToolContext, seconds?: number): Promise<ToolOutput> {
  const one = held.get(id);
  if (!one || one.agentId !== ownerKey(ctx)) return textResult(`No command ${id} of mine runs or waits to be read here – it ended and was read, was stopped, or ran on another PC.`, true);
  const elsewhere = heldElsewhere(id, ctx);
  if (elsewhere) return elsewhere;
  const over = sayTurn(ctx, one, one.started() === undefined);
  one.reading.now++; // it may move to the background meanwhile: the end read here comes a second time to nobody
  const { end, words } = await one.limit.news.wait(one.done, Math.max(1, Math.min(seconds ?? one.soft, MAX_COMMAND_SECONDS)) * 1000, ctx.letGo ? AbortSignal.any([ctx.signal, ctx.letGo]) : ctx.signal).finally(() => { over(); one.reading.now--; });
  if (end === 'aborted' && ctx.signal.aborted) return textResult(`Stopped waiting for ${id}.`, true);
  if (!end || end === 'aborted') return held.get(id) === one ? question(id, one, words, end === 'aborted') : textResult([`${id} has not ended; it went to the background while I waited: I need not wait for it, its end comes to me by itself.`, ...words.map((word) => `It ${wordText(word)}`)].join('\n'));
  held.delete(id);
  const text = end.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  const started = one.started();
  return { ...end, content: [{ type: 'text', text: `${id} ended${started === undefined ? '' : ` after ${Math.round(((one.ended ?? Date.now()) - started) / 1000)} s`}.\n${text}` }] };
}

/** Runs a command and returns its result. With `soft` (shell.exec's waited calls, a list's commands too), a command still
 *  running at its kind's soft wait (command-kinds.ts) is held under an id and the call answers with the question; background
 *  commands pass none. `waits`: told within this call when a heavy one waits for memory first, with the promise of its turn. */
export async function runCommand(shell: ShellSpawn, call: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; log?: (masked: string) => void; news?: News; soft?: boolean; why?: string; waits?: (started: () => number | undefined, turn?: Promise<unknown>, ahead?: () => number) => void }): Promise<ToolOutput> {
  const [given, { work, cut, over: ended }] = [Date.now(), startsWork(call)]; // as its task stands now: a drop while it runs ends it
  const env = checkEnv(input.env);
  const [usual, most] = input.log ? [DEFAULT_BACKGROUND_SECONDS, MAX_BACKGROUND_SECONDS] : [DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS]; // only a background command has a log
  const seconds = Math.max(1, Math.min(input.timeoutSeconds ?? usual, most));
  const limit: Limit = { seconds, ...(input.timeoutSeconds === undefined ? { most } : {}), log: input.log, news: input.news ?? new News() };
  const turn = input.soft ? tied(call.signal) : undefined; // a soft one may leave its turn (takeHeld)
  const ctx = turn ? { ...call, signal: turn.signal } : call;
  const start = async (signal = ctx.signal): Promise<Run | undefined> => {
    const { values: extra, mask } = await resolveMasked(ctx, env); // at spawn, never earlier
    return signal.aborted || cut() ? undefined : startCommand(shell, ctx, input, limit, extra, mask);
  };
  const notStarted = (why = cut()) => textResult(why ? `Stopped before the command started: its task was ${why}.${goesOn(why)}` : NOT_STARTED, true);
  let answered = false; // the call's step is its own only until it answers
  const working = () => { if (input.soft && !answered) call.waiting?.(undefined); };
  const queue = ctx.services.heavyCommands;
  let run: Run | undefined;
  try { run = queue && isHeavyCommand(input.command) ? startInTurn(queue, ctx, () => limit.log !== undefined, start, () => notStarted(), working) : await start(); } catch (error) { turn?.free(); throw error; }
  if (!run) { turn?.free(); return notStarted(); }
  if (run.started() === undefined) {
    input.waits?.(run.started, run.turn, run.ahead);
    if (input.soft) call.waiting?.(commandWords(call, input.command).queued);
  }
  // One that waits for memory answers after a build's soft wait too, also when its own limit is shorter.
  const soft = input.soft ? softSeconds(input.command, seconds) ?? (run.started() === undefined ? SOFT_SECONDS.build : undefined) : undefined;
  const go = input.soft ? call.letGo : undefined; // somebody calls its agent: the same question, now
  const early = await (soft === undefined && !go ? run.done : within(run.done, soft === undefined ? NEVER_MS : soft * 1000, go));
  answered = true;
  if (early && early !== 'aborted') { turn?.free(); return early as ToolOutput; }
  const over = ended(); // no list held it until here, so the drop itself did not reach it
  if (over) {
    const [spawned, sofar] = [run.spawned(), run.sofar()]; // its place alone is no start: its secret may still be read
    run.stop(); turn?.free();
    return !spawned ? notStarted(over) : textResult(`Stopped: its task was ${over} while it ran.${goesOn(over)} Output so far:\n${sofar}`, true);
  }
  const id = `run_${randomUUID().slice(0, 8)}`;
  const one: Held = { conversationId: ctx.conversationId ?? ctx.split?.parentConversationId, agentId: ownerKey(ctx), db: ctx.services.db, ...(ctx.split ? { splitId: ctx.split.splitId } : {}), ...work, command: input.command, words: commandWords(ctx, input.command, input.why), given, reading: { now: 0 }, kind: commandKind(input.command), soft: soft ?? seconds, limit, ...(ctx.fromPc ? { from: 'pc' as const } : ctx.fromCompany !== undefined ? { from: 'company' as const } : {}), free: turn!.free, ...run };
  held.set(id, one);
  const allWork = one.from === 'company' ? workStopSignal(ctx.services) : undefined;
  if (one.from === 'company') { one.free(); allWork?.addEventListener('abort', one.stop, { once: true }); }
  void run.done.then(() => {
    one.free();
    allWork?.removeEventListener('abort', one.stop);
    one.ended = Date.now();
    const timer = setTimeout(() => { if (held.get(id) === one) held.delete(id); }, HELD_KEEP_MS);
    timer.unref?.();
  });
  return question(id, one, undefined, early === 'aborted');
}

/** No soft wait: its hard limit ends it first (setTimeout's longest). */
const NEVER_MS = 2 ** 31 - 1;
const NOT_STARTED = 'Stopped before the command started.';
const goesOn = (over: 'dropped' | 'stopped') => (over === 'dropped' ? ' What I start from now on goes on.' : '');
/** How many wait before one that waits for memory; nothing for the next one. */
export const aheadText = (ahead?: () => number): string => { const before = ahead?.() ?? 0; return before ? ` ${before} wait${before === 1 ? 's' : ''} before it.` : ''; };
/** A wait shorter than this is not worth a word in the result. */
const WAIT_SAID_MS = 5000;

/** A heavy command: it starts when the queue lets it, and gives its place back when it ends. `alone`: nobody waits on it
 *  now (a background command, also one that moved there); else a turn a person waits on goes ahead. `none`: its result when it never starts. `working`:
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
  // Round 18: a background command's log gets whole lines, each masked as the result is, before it is written.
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
        if (done || timer !== mine) return; // it ended, or moved to the background meanwhile
        if (works !== false) delete limit.most; // false: the note says that it was quiet
        if (works === false) silent = true;
        if (!works) return cut();
        limit.seconds = most; limit.news.say({ went: { after: seconds, most } });
      });
    }, seconds * 1000);
  };
  limit.moved = () => {
    if (!done) arm();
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
      const child = bareWait(input, controller.signal) ?? shell(input.command, { cwd: input.cwd, signal: controller.signal, owner: ctx.fromPc || ctx.fromCompany ? {} : { agentId: agent, runId: ctx.runId }, env: { ...(data ? agentEnv(data, { agent }) : asAgent(process.env, agent)), ...extra, ...(mark ? { [PROGRAM_MARK]: mark } : {}) }, ...(phone ? { killTree: (pid: number, gone?: boolean) => phone.kill(pid, mark, gone) } : {}) });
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
    const note = timedOut ? `${commandCapNote(limit.seconds, limit.log ? LONGER.background : LONGER.waited, limit.most !== undefined)}\n` : byAndroid ? `${COMMAND_ENDED}\n` : '';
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
