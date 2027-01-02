// The background commands of shell.exec (`background: true`, files.ts; 16.12.2026): the call returns at once, and the agent is
// woken on its task when the command ends; one kv row per running one, so a restart before its end wakes the agent once with
// "outcome unknown" (recoverBackground).
// Round 18: each has an id; its agent stops it by id, the person's Stop or a drop of its task stops it too (no wake then),
// and its output, masked line by line, goes to a log file named in the start result.
// 23.12.2026 (2.1.177): one that a part of an agent started reports to that part, never to the agent's main turn – who reads
// its end, and when, is splits/commands.ts, which keeps its row too. Whoever started it can also wait for it inside the turn
// (waitBackground): the end read there comes a second time to nobody.
// 23.12.2026 (2.1.189): a waited command that takes longer than its kind's time can move here while it runs (toBackground,
// `wait` with `background: true`): same id, a new time limit, its output in a log – what came before the move too, of a very
// long one its start and its end –, and its end comes back like any other's. Only whoever started it moves it (heldElsewhere).
// 23.12.2026 (2.1.204): one that shows no sign of work, or that goes on past its usual time limit, tells whoever started it the
// way its end does, while it runs on; a call that waits on it answers with that at once (command-news.ts). Each command has a
// wake of its own, so that many words never push the end of another one out of a full note; its end takes the place of a word
// not read yet. The person's "Stop all" (agents/work-stop.ts) ends every one, also between turns and without a task; its agent
// reads that after the Resume, or it would wait for an end that never comes.
// 25.12.2026 (6.1.39): an end is read as soon as somebody can. A turn that already works on the same task or chat reads it at its
// next step, and a wait on a command that is over reads it there; its wake goes once that turn is done (agents/read-wakes.ts).
// Before, such an end came again in a turn of its own, over an hour later.
// Owns: which of them run, their stop, their log and the words of their end. Never: spawns a command (command.ts runCommand).

import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, open, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { offerWake, readWake } from '../../agents/read-wakes.ts';
import { ALL_STOPPED, workStopSignal } from '../../agents/work-stop.ts';
import type { AgentJob, JobDetail, JobRef } from '../../../shared/api/methods-work.ts';
import { safeRedact } from '../outputs.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { tellStopped } from '../../tasks/stop-notices.ts';
import { workTask } from '../work-task.ts';
import { SPLIT_TERMINAL } from '../../../shared/model/splits.ts';
import type { ShellSpawn } from './files.ts';
import { aheadText, commandWords, DEFAULT_BACKGROUND_SECONDS, heldCommand, heldElsewhere, MAX_BACKGROUND_SECONDS, runCommand, sayTurn, stopHeld, stopHolds, takeHeld, textResult, waitHeld, type CommandWords } from './command.ts';
import { News, within, wordText } from './command-news.ts';
import { afterRestart, waitPieces } from '../../../shared/text/wait-words.ts';

/** `part`: the part that started it and reads its end; `comesBack`: whether that part still works; `byItself`: it stopped the command.
 *  `reading`: how many calls of whoever started it wait for its end now; `done`: its result once it ends; `begun`: set when it
 *  waits for memory first – when it started, undefined while it waits; `started`: when it was given; `turn`: when its turn
 *  comes; `ahead`: how many wait before it; `words`: the lines of a wait on it; `news`: what there is to say of it while it runs; `drop`: the drop its task had
 *  before it started (tools/work-task.ts); `db`: whose company it runs for, one process can hold several. */
type Running = { conversationId?: string; waitingForMemory?: boolean; id: string; agentId: string; db?: RuntimeServices['db']; words: CommandWords; news: News; turn?: Promise<unknown>; ahead?: () => number; taskId?: string; drop?: number; controller: AbortController; stopped?: string; file: string; started: number; reading: { now: number }; done?: Promise<ToolOutput>; begun?: () => number | undefined; part?: { splitId: string; comesBack: () => boolean; byItself?: boolean } };
/** Background commands running now, by their id (round 18: each can be stopped – by its agent, the person's Stop, a drop). */
const background = new Map<string, Running>();
/** Its end brings the agent back: it wakes it, or the part that goes on with it does as it ends. What a finished part left running wakes nobody. */
const comesBack = (run: Running): boolean => run.part?.comesBack() ?? true;
/** The turn-end check: something will still wake that task. */
export function backgroundRunning(agentId: string, taskId?: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId && run.taskId === taskId && comesBack(run));
}
/** Whether any background command of this agent that will bring it back runs, on whatever task. */
export function anyBackground(agentId: string): boolean {
  return [...background.values()].some((run) => run.agentId === agentId && comesBack(run));
}
/** Ends one background or held command of this agent by its id (`splitId`: the part that asks); false when none such runs. It
 *  wakes nobody when it ends; a part whose command its origin or another part ended reads that. */
export function stopBackground(id: string, agentId: string, splitId?: string): boolean {
  if (stopHeld(id, agentId)) return true;
  const run = background.get(id);
  if (!run || run.agentId !== agentId) return false;
  const byItself = !run.part || run.part.splitId === splitId;
  run.stopped = byItself ? 'I stopped it' : splitId ? 'another part of me stopped it' : 'my origin stopped it';
  if (run.part) run.part.byItself = byItself;
  run.controller.abort();
  return true;
}
/** The person stopped the task or it was dropped (tasks/ownership.ts): its background and held commands end, waking nobody.
 *  `drop`: the drop it stands under; what started after that one goes on. */
export function stopBackgroundOf(taskId: string, why: string, drop?: number): number {
  return stopRuns((run) => run.taskId === taskId && (drop === undefined || run.drop !== drop), why);
}
/** This device left the company with this database (agents/work-stop.ts endWork): its background and held commands end, waking nobody. */
export function stopBackgroundIn(db: RuntimeServices['db'], why: string): number {
  return stopRuns((run) => run.db === db, why);
}
/** This agent was removed from the company with this database (agents/removed.ts): its background and held commands end, waking nobody. */
export function stopBackgroundOfAgent(db: RuntimeServices['db'], agentId: string, why: string): number {
  return stopRuns((run) => run.db === db && run.agentId === agentId, why);
}
function stopRuns(which: (run: Pick<Running, 'agentId' | 'taskId' | 'drop' | 'db'>) => boolean, why: string): number {
  const runs = [...background.values()].filter(which);
  for (const run of runs) { run.stopped ??= why; run.controller.abort(); } // one that is ending already keeps its reason: after "Stop all" its agent hears of it
  return runs.length + stopHolds(which);
}

/** What a part does while something it started still runs: a command here, a cloud job (cloud/tools.ts). */
export const PART_WAITS = 'If it still runs and I have nothing else to do, I end this turn with the plain text "Not finished yet: waiting for the result." That frees my place until news brings me back. To end my part and leave the result to my origin, I start with "Finished" or use agents.split_tell with end.';

const WAIT_SECONDS = 120;
/** It waits for memory and has not started (agents/heavy-queue.ts). */
const queued = (run: Running): boolean => run.begun !== undefined && run.begun() === undefined;
/** The line of a wait on this id: what the command is (shared/text/wait-words.ts); of one this PC does not know, its id.
 *  `move`: it goes to the background, nobody waits: "Moved to the background: tests". */
export function waitLine(id: string, agentId: string, move = false): string {
  const run = background.get(id);
  const one = run?.agentId === agentId ? { words: run.words, queued: queued(run) } : heldCommand(id, agentId);
  if (move) return `Moved to the background: ${waitPieces(one?.words.runs ?? '')[2]}`;
  return one ? one.words[one.queued ? 'queued' : 'runs'] : `Wait for command ${id.slice(0, 40)}`;
}
/** The last of a log's output, '' when there is none: its first line is the command. Only its end is read, for a log grows all day. */
async function lastOf(file: string, chars: number): Promise<string> {
  const log = await open(file, 'r').catch(() => undefined);
  if (!log) return '';
  try {
    const { size } = await log.stat();
    const from = Math.max(0, size - 4 * chars - 1024); // a character has at most 4 bytes
    const { buffer, bytesRead } = await log.read(Buffer.alloc(size - from), 0, size - from, from);
    const text = buffer.toString('utf8', 0, bytesRead);
    const output = from ? text.replace(/^\ufffd+/, '') : text.slice(`${text}\n`.indexOf('\n') + 1);
    return output.trim().slice(-chars);
  } catch { return ''; } finally { await log.close().catch(() => {}); }
}
/** The last of its output; of a silent one the line that no line break ended too (6.1.14): there stands the question it asks. */
const lastSaid = async (run: Running, chars: number): Promise<string> => [await lastOf(run.file, chars), run.news.open()].filter(Boolean).join('\n').slice(-chars);
/** shell.exec `wait` with a background command's id: its end, which is read then (no wake, no note), or how it stands after
 *  `seconds` – at once when it shows no sign of work any more. Undefined when this agent has none of that id running and no
 *  end of it to read – as never for another company's agent: it has none here, only its id may be one of ours. */
export async function waitBackground(id: string, ctx: ToolContext, seconds = WAIT_SECONDS): Promise<ToolOutput | undefined> {
  if (ctx.fromCompany !== undefined) return undefined;
  const run = background.get(id);
  if (!run) return endedUnread(id, ctx);
  if (!run.done || run.agentId !== ctx.agent?.id) return undefined;
  const mine = run.part?.splitId === ctx.split?.splitId;
  if (mine) run.reading.now++;
  const over = sayTurn(ctx, run, queued(run));
  const until = ctx.letGo ? AbortSignal.any([ctx.signal, ctx.letGo]) : ctx.signal; // somebody calls: how it stands, now
  const { end, words } = await (mine ? run.news.wait(run.done, seconds * 1000, until) : within(run.done, seconds * 1000, until).then((came) => ({ end: came, words: [] })))
    .finally(() => { over(); if (mine) run.reading.now--; });
  if (end === 'aborted' && ctx.signal.aborted) return textResult(`Stopped waiting for ${id}; it runs on.`, true);
  const ran = Math.round((Date.now() - (run.begun?.() ?? run.started)) / 1000); // from its start; while it waits, from when it was given
  if (end && end !== 'aborted') return { ...end, content: [{ type: 'text', text: `${id} ended after ${ran} s.` }, ...end.content] };
  const sofar = await lastSaid(run, 2000);
  const heard = words.map((word) => `It ${wordText(word)} `).join('');
  return textResult(`${id} ${queued(run) ? `has not started yet: it has waited ${ran} s for memory and starts by itself.${aheadText(run.ahead)}` : `still runs after ${ran} s; it has not ended.`} ${heard}${heard ? `shell.exec {stop: "${id}"} ends it. ` : ''}${mine ? 'I need not wait for it: its end comes to me by itself' : 'Its end goes to the one of me who started it'}. Output so far:\n${sofar || '(none yet)'}`);
}

/** The end of a command that is over, still waiting to wake its agent. Only for the agent's own turn: a part's commands have
 *  their ends in splits/commands.ts, and one the agent started reports to the agent. */
function endedUnread(id: string, ctx: ToolContext): ToolOutput | undefined {
  const note = readWake(ctx, wakeKey(id));
  return note === undefined ? undefined : textResult(note);
}

/** Its row's key is "<agent> <task> <id>" (follow). */
const BACKGROUND_NS = 'shell.background';
/** `waits`: it waits for memory and has not started. */
type BackgroundRow = { agentId: string; command: string; taskId?: string; conversationId?: string; waits?: true };
/** The one wake each command has: its end, or a restart, takes the place of a word not read yet. */
const wakeKey = (id: string): string => `command:${id}`;

/** Who is working: live commands, including those a part left running. Never list held commands or recovery rows.
 *  The id alone is not a capability: several companies share this process, and the short ids can be reused. */
function liveCommand(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): Running | undefined {
  const run = background.get(ref.id);
  return ref.kind === 'command' && run && s.db && run.db === s.db && run.agentId === ref.agentId && run.started === ref.startedAt && !hidden?.(run.conversationId) ? run : undefined;
}

export function commandJobs(s: RuntimeServices, hidden?: (chat: string | undefined) => boolean): AgentJob[] {
  const jobs: AgentJob[] = [];
  for (const run of background.values()) {
    if (!s.db || run.db !== s.db || hidden?.(run.conversationId)) continue;
    const label = run.words.label || 'Background command';
    jobs.push({
      id: run.id, agentId: run.agentId, kind: 'command', startedAt: run.started,
      label, state: run.controller.signal.aborted ? 'stopping' : run.waitingForMemory ? 'queued' : 'running',
    });
  }
  return jobs;
}

/** Read the masked tail, never the command header, a wake, or the agent's unread news. */
export async function commandDetail(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): Promise<JobDetail | undefined> {
  const run = liveCommand(s, ref, hidden);
  if (!run) return undefined;
  const output = safeRedact(s.secrets, await lastSaid(run, 2000)).slice(-2000);
  if (background.get(run.id) !== run) return undefined;
  return { ...(output ? { output } : {}), ...(run.waitingForMemory ? { note: 'Waiting for memory. It starts automatically.' } : {}) };
}

export function stopCommandJob(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): boolean {
  const run = liveCommand(s, ref, hidden);
  if (!run) return false;
  if (!run.controller.signal.aborted) {
    run.stopped = 'stopped by the person';
    run.controller.abort();
  }
  return true;
}

/** The agents a background command runs for; the next start wakes them when Autark ends before it (wakes/work-state.ts). */
export const backgroundAgents = (db: RuntimeServices['db']): string[] => new KvRepo(db).list<BackgroundRow>(BACKGROUND_NS).flatMap(({ value }) => value?.agentId ?? []);

/** At start (tasks/ownership.ts recover): each background command the last run of Autark did not see end wakes its agent
 *  once – its outcome is unknown, never rerun blindly (the last write may have failed) – and its row goes. A word of it not read yet (that it was silent, or ran on)
 *  goes too: it says that the command still runs. Under the person's "Stop all", which a crash cut off before it reached the
 *  command, its agent reads that it was stopped, as follow() tells it. Returns how many were told. */
export function recoverBackground(s: Pick<RuntimeServices, 'db' | 'wakes' | 'clock'> & Partial<Pick<RuntimeServices, 'log' | 'tasks'>>): number {
  const kv = new KvRepo(s.db);
  let woken = 0;
  for (const { key, value } of kv.list<BackgroundRow>(BACKGROUND_NS)) {
    try {
      s.db.tx(() => { // one word of each, also when Autark ends again in here
        if (value?.agentId) {
          const id = key.slice(key.lastIndexOf(' ') + 1);
          s.wakes.cancelKey?.(value.agentId, wakeKey(id));
          if (workStopSignal(s)?.aborted) tellStopped(s, { ...value, id }, `My background command "${value.command}" (${id}) was stopped: ${ALL_STOPPED}.`);
          else s.wakes.wake({ agentId: value.agentId, reason: 'retry', ...(value.taskId ? { taskId: value.taskId } : value.conversationId ? { conversationId: value.conversationId } : {}),
            note: afterRestart(`my background command "${value.command}"`, value.waits) });
        }
        kv.delete(BACKGROUND_NS, key);
      });
      if (value?.agentId) woken++;
    } catch (error) { s.log?.warn('background command not recovered', { error: String(error) }); }
  }
  return woken;
}

/** Starts the command without waiting; when it ends, its agent is woken on the task it came from with the exit code and
 *  last lines; a part's reports to that part (splits/commands.ts). Not ended with the turn; its time limit is its own, up to a day (command.ts). No polling. */
export function runInBackground(shell: ShellSpawn, ctx: ToolContext, input: { command: string; cwd: string; timeoutSeconds?: number; env?: Record<string, string>; why?: string }): ToolOutput {
  return follow(ctx, `bg_${randomUUID().slice(0, 8)}`, { command: input.command, words: commandWords(ctx, input.command, input.why) }, 'Started', (run, log) => {
    run.done = runCommand(shell, { ...ctx, signal: run.controller.signal }, { ...input, news: run.news, log, waits: (started, turn, ahead) => { run.begun = started; run.turn = turn; run.ahead = ahead; log('[waits for memory; it starts by itself]\n'); } }).catch((error: unknown) => {
      ctx.services.log?.warn('background command failed', { id: run.id, error: String(error) });
      return textResult('Could not run the command.', true);
    });
    return run.done;
  });
}

/** shell.exec `wait` with `background: true`: the command that still runs goes on here without its agent, `timeoutSeconds`
 *  from now at most. One that has ended gives its result, one already here how it stands – with the time limit it has. */
export async function toBackground(id: string, ctx: ToolContext, timeoutSeconds?: number): Promise<ToolOutput> {
  const elsewhere = heldElsewhere(id, ctx);
  if (elsewhere) return elsewhere;
  const one = takeHeld(id, ctx.agent.id, ctx.services.db);
  if (!one) {
    const stands = await waitBackground(id, ctx, 1);
    if (stands && timeoutSeconds !== undefined && background.has(id)) stands.content.unshift({ type: 'text', text: 'It was in the background already: the time limit it has stays, this timeoutSeconds is not taken.' });
    return stands ?? waitHeld(id, ctx, 1);
  }
  return follow(ctx, id, one, 'It runs on', (run, log) => {
    run.controller.signal.addEventListener('abort', one.stop, { once: true });
    run.conversationId = one.conversationId ?? run.conversationId;
    run.started = one.given;
    run.begun = one.started;
    run.turn = one.turn;
    run.ahead = one.ahead;
    one.move(Math.max(1, Math.min(timeoutSeconds ?? DEFAULT_BACKGROUND_SECONDS, MAX_BACKGROUND_SECONDS)), log, timeoutSeconds === undefined ? MAX_BACKGROUND_SECONDS : undefined);
    run.done = one.done;
    return one.done;
  });
}

/** Keeps a command as a background one from here to its end: its row, its log, whom its end reaches. `begin` starts or
 *  takes it over and returns its result to come; `how` opens the answer. `reading`: the calls that wait for its end already;
 *  `news`: what there is to say of one that ran before. */
function follow(ctx: ToolContext, id: string, input: { command: string; words: CommandWords; reading?: { now: number }; news?: News }, how: string, begin: (run: Running, log: (text: string) => void) => Promise<ToolOutput>): ToolOutput {
  const agentId = ctx.agent.id;
  const work = workTask(ctx);
  const { taskId } = work;
  // Round 18: its output, masked line by line before the write, goes to a log file files.read can follow while it runs.
  const dir = path.join(ctx.services.paths?.data ?? os.tmpdir(), 'logs', 'background');
  const file = path.join(dir, `${id}.log`);
  const news = input.news ?? new News();
  const heard = news.take().map((word) => `It ${wordText(word)} `).join('');
  const last = heard && news.open().slice(-700);
  const unread = `${heard}${last ? `Its last line, not in the log yet: ${last}\n` : ''}`;
  const run: Running = { id, agentId, db: ctx.services.db, conversationId: ctx.conversationId ?? ctx.split?.parentConversationId, words: input.words, news, ...work, controller: new AbortController(), file, started: Date.now(), reading: input.reading ?? { now: 0 } };
  background.set(id, run);
  const changed = () => { ctx.services.bus?.emit?.('jobs.changed', {}); };
  run.controller.signal.addEventListener('abort', changed, { once: true });
  const target = taskId ? { taskId } : ctx.conversationId ? { conversationId: ctx.conversationId } : {};
  const command = input.command.trim().replace(/\s+/g, ' ').slice(0, 120); // one line: the first line of its end says which command and how it ended
  const { splits } = ctx.services;
  const splitId = ctx.split?.splitId;
  if (splitId) {
    try {
      const stop = (why: string) => { run.stopped = why; run.controller.abort(); };
      if (splits?.commandStarted?.(splitId, { id, command, log: file, line: input.words.runs, stop })) run.part = { splitId, comesBack: () => { const part = splits.get(splitId); return part !== undefined && !SPLIT_TERMINAL.includes(part.split.status); } };
    } catch (error) { ctx.services.log?.warn('background command not handed to its part', { splitId, error: String(error) }); }
  }
  let writing = mkdir(dir, { recursive: true }).then(() => writeFile(file, `$ ${command}\n`)).catch(() => {});
  const log = (text: string) => { writing = writing.then(() => appendFile(file, text)).catch(() => {}); };
  // One kv row while it runs: a restart before it ends wakes its agent once (recoverBackground) instead of never. A part's has its own.
  const row = `${agentId} ${taskId ?? ''} ${id}`;
  const kv = ctx.services.db ? new KvRepo(ctx.services.db) : undefined;
  const record = (waits?: true) => { if (!run.part) try { kv?.set(BACKGROUND_NS, row, { agentId, command, ...target, ...(waits ? { waits } : {}) } satisfies BackgroundRow, Date.now()); } catch (error) { ctx.services.log?.warn('background command not recorded', { error: String(error) }); } };
  record();
  const name = `My background command "${command}" (${id})`;
  const { wakes } = ctx.services;
  const coalesceKey = wakeKey(id);
  let latest = ''; // what there is to read of it: an older word that is read late takes no newer one's wake with it
  const wake = (note: string) => { latest = note; wakes.wake({ agentId, reason: 'schedule', ...target, coalesceKey, note }); };
  /** After its wake is written, so that nothing is lost when the running turn ends first. */
  const read = (note: string) => offerWake(ctx.services, { agentId, ...target }, coalesceKey, note, () => latest === note);
  news.taker = (word) => void lastSaid(run, 700).then((last) => {
    if (background.get(id) !== run || run.stopped) return; // its end says more
    const note = `${name} ${wordText(word)} shell.exec {stop: "${id}"} ends it. Its output is in ${file}${last ? `, the last of it:\n${last}` : ': no whole line yet.'}`;
    if (run.part) splits?.commandNews?.(run.part.splitId, id, note);
    else { wake(note); read(note); }
  }).catch((error: unknown) => ctx.services.log?.warn('word of a background command not told', { id, error: String(error) }));
  const allWork = workStopSignal(ctx.services);
  const stopAll = () => { run.stopped ??= ALL_STOPPED; run.controller.abort(); };
  const ended = (text: string) => {
    background.delete(id);
    changed();
    allWork?.removeEventListener('abort', stopAll);
    const lines = text.split('\n');
    log(`\n[ended: ${run.stopped ?? lines[0]}]\n`);
    // How it ended always stays, however long its last lines are.
    const tail = [lines[0].slice(0, 300), ...(lines.length > 1 ? [lines.slice(1).slice(-20).join('\n').slice(-1700)] : [])].join('\n');
    // A wait of whoever started it has the end in its result. Not after "Stop all": that ends the waiting turn in the same moment, before it reads anything.
    const awaited = run.reading.now > 0 && run.stopped !== ALL_STOPPED;
    try {
      // 'schedule': automatic, as a watch's wake – it counts against the task's brake. A stopped one wakes nobody:
      // its agent or the person ended it on purpose, and a wake would restart work the person stopped. After "Stop all" its agent
      // reads it once that work goes on (tasks/stop-notices.ts).
      const note = `${name} ${run.stopped ? `was stopped: ${run.stopped}.` : `ended – ${tail}`}`;
      if (run.part && splits?.commandEnded?.(run.part.splitId, id, run.part.byItself || awaited ? undefined : note)) return;
      const tell = () => {
        wakes.outdateKey?.(agentId, coalesceKey, run.stopped === ALL_STOPPED ? undefined : note); // that it still runs, read or not
        if (run.stopped === ALL_STOPPED && !awaited) tellStopped(ctx.services, { id, agentId, ...target }, note);
        else if (!run.stopped && !awaited) wake(note);
        kv?.delete(BACKGROUND_NS, row);
      };
      // Kept whole or not at all: what is lost in a shutdown leaves the row, and the next start says one thing of it, never two.
      if (ctx.services.db) ctx.services.db.tx(tell); else tell();
      if (!run.stopped && !awaited) read(note);
    } catch (error) { ctx.services.log?.warn('background command wake failed', { error: String(error) }); }
  };
  const done = begin(run, log);
  if (allWork?.aborted) stopAll(); else allWork?.addEventListener('abort', stopAll, { once: true });
  if (queued(run)) { // what it waits for: first the memory, then the command. Its row says so before it starts: `turn` is heard in that moment
    const says = (waits?: true) => {
      if (!run.part) return record(waits);
      try { splits?.commandSays?.(run.part.splitId, id, input.words[waits ? 'queued' : 'runs'], waits); } catch (error) { ctx.services.log?.warn('the words of a background command not kept', { id, error: String(error) }); }
    };
    run.waitingForMemory = true;
    says(true);
    void run.turn?.then((came) => { if (came && background.get(id) === run) { run.waitingForMemory = false; says(); changed(); } });
  }
  changed();
  void done.then((out) => ended(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')));
  const then = run.part
    ? `When it ends I read its exit code and last lines at my next step. A long shell.exec with wait would keep my turn open. ${PART_WAITS}`
    : `When it ends I am woken${taskId ? ` on ${taskId}` : ''} with its exit code and last lines – no need to check on it.`;
  return { content: [{ type: 'text', text: `${queued(run) ? `Not started yet: this PC is short of memory, and heavy commands run one after another until it is back.${aheadText(run.ahead)} It starts by itself in the background as ${id}` : `${how} in the background as ${id}`}; its output goes to ${file} (files.read follows it). ${unread}${then} shell.exec with stop: "${id}" ends it.` }] };
}
