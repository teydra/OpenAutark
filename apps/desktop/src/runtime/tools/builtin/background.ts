// The calls that go on by themselves (waits/late.ts): a command, a list of them or any other tool call that took longer than its
// agent stayed with it, and what it gave away at once (`background: true`, 16.12.2026). Its output comes back when it ends: into
// the running turn, or the agent is woken; one kv row per running one, so a restart before its end wakes the agent once with
// "outcome unknown" (recoverBackground).
// Round 18: each has an id; its agent stops it by id, the person's Stop or a drop of its task stops it too (no wake then),
// and its output, masked line by line, goes to a log file named in the answer.
// 23.12.2026 (2.1.177): one that a part of an agent started reports to that part, never to the agent's main turn – who reads
// its end, and when, is splits/commands.ts, which keeps its row too. Whoever started it can also wait for it inside the turn
// (waitBackground): the end read there comes a second time to nobody.
// 23.12.2026 (2.1.204): one that shows no sign of work, or that goes on past its usual time limit, tells whoever started it the
// way its end does, while it runs on; a call that waits on it answers with that at once (command-news.ts). Each command has a
// wake of its own, so that many words never push the end of another one out of a full note; its end takes the place of a word
// not read yet. The person's "Stop all" (agents/work-stop.ts) ends every one, also between turns and without a task; its agent
// reads that after the Resume, or it would wait for an end that never comes.
// 25.12.2026 (6.1.39): an end is read as soon as somebody can. A turn that already works on the same task or chat reads it at its
// next step, and a wait on a command that is over reads it there; its wake goes once that turn is done (agents/read-wakes.ts).
// Before, such an end came again in a turn of its own, over an hour later.
// Owns: which of them run, their stop, their log and the words of their end. Never: starts one (waits/late.ts).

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
import type { Called, Runs } from '../../waits/late.ts';
import { aheadText, sayTurn, textResult, type CommandWords } from './command.ts';
import { within, wordText, type News, type Word } from './command-news.ts';
import { afterRestart } from '../../../shared/text/wait-words.ts';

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
/** A call of this agent runs here under this id, wherever its work is done: stop and wait on it are for this PC (tools/placement.ts). */
export const isOwnCall = (id: string | undefined, agentId: string): boolean => id !== undefined && background.get(id)?.agentId === agentId;
/** Ends one running call of this agent by its id (`splitId`: the part that asks); false when none such runs. It
 *  wakes nobody when it ends; a part whose command its origin or another part ended reads that. */
export function stopBackground(id: string, agentId: string, splitId?: string): boolean {
  const run = background.get(id);
  if (!run || run.agentId !== agentId) return false;
  const byItself = !run.part || run.part.splitId === splitId;
  run.stopped = byItself ? 'I stopped it' : splitId ? 'another part of me stopped it' : 'my origin stopped it';
  if (run.part) run.part.byItself = byItself;
  run.controller.abort();
  return true;
}
/** The person stopped the task or it was dropped (tasks/ownership.ts): what still runs for it ends, waking nobody.
 *  `drop`: the drop it stands under; what started after that one goes on. */
export function stopBackgroundOf(taskId: string, why: string, drop?: number): number {
  return stopRuns((run) => run.taskId === taskId && (drop === undefined || run.drop !== drop), why);
}
/** This device left the company with this database (agents/work-stop.ts endWork): what still runs ends, waking nobody. */
export function stopBackgroundIn(db: RuntimeServices['db'], why: string): number {
  return stopRuns((run) => run.db === db, why);
}
/** This agent was removed from the company with this database (agents/removed.ts): what still runs for it ends, waking nobody. */
export function stopBackgroundOfAgent(db: RuntimeServices['db'], agentId: string, why: string): number {
  return stopRuns((run) => run.db === db && run.agentId === agentId, why);
}
function stopRuns(which: (run: Pick<Running, 'agentId' | 'taskId' | 'drop' | 'db'>) => boolean, why: string): number {
  const runs = [...background.values()].filter(which);
  for (const run of runs) { run.stopped ??= why; run.controller.abort(); } // one that is ending already keeps its reason: after "Stop all" its agent hears of it
  return runs.length;
}

/** What a part does while something it started still runs: a command here, a cloud job (cloud/tools.ts). */
export const PART_WAITS = 'If it still runs and I have nothing else to do, I end this turn with the plain text "Not finished yet: waiting for the result." That frees my place until news brings me back. To end my part and leave the result to my origin, I start with "Finished" or use agents.split_tell with end.';

/** It waits for memory and has not started (agents/heavy-queue.ts). */
const queued = (run: Running): boolean => run.begun !== undefined && run.begun() === undefined;
/** The line of a look at this id: what it runs (shared/text/wait-words.ts); of one this PC does not know, its id. */
export function waitLine(id: string, agentId: string): string {
  const run = background.get(id);
  return run?.agentId === agentId ? run.words[queued(run) ? 'queued' : 'runs'] : `Wait for command ${id.slice(0, 40)}`;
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
/** shell.exec `wait`: the output of a running call when it ends within `seconds` (it is read then: no wake, no note), or how it stands –
 *  at once when it shows no sign of work any more. Another company's agent has none here, only its id may be one of ours. */
export async function waitBackground(id: string, ctx: ToolContext, seconds: number): Promise<ToolOutput> {
  const none = () => textResult(`Nothing of mine runs here as ${id}: it ended and its output was read, it was stopped, or it runs on another PC.`, true);
  if (ctx.fromCompany !== undefined) return none();
  const run = background.get(id);
  if (!run) return endedUnread(id, ctx) ?? none();
  if (!run.done || run.agentId !== ctx.agent?.id) return none();
  const mine = run.part?.splitId === ctx.split?.splitId;
  if (mine) run.reading.now++;
  const over = sayTurn(ctx, run, queued(run));
  const until = ctx.letGo ? AbortSignal.any([ctx.signal, ctx.letGo]) : ctx.signal; // something came in for it: how it stands, now
  const { end, words } = await (mine ? run.news.wait(run.done, seconds * 1000, until) : within(run.done, seconds * 1000, until).then((came) => ({ end: came, words: [] })))
    .finally(() => { over(); if (mine) run.reading.now--; });
  if (end === 'aborted' && ctx.signal.aborted) return textResult(`Stopped waiting for ${id}; it runs on.`, true);
  const ran = Math.round((Date.now() - (run.begun?.() ?? run.started)) / 1000); // from its start; while it waits, from when it was given
  if (end && end !== 'aborted') return { ...end, content: [{ type: 'text', text: `${id} ended after ${ran} s.` }, ...end.content] };
  const sofar = await lastSaid(run, 2000);
  const heard = words.map((word) => `It ${wordText(word)} `).join('');
  return textResult(`${id} ${queued(run) ? `has not started yet: it has waited ${ran} s for memory and starts by itself.${aheadText(run.ahead)}` : `still runs after ${ran} s; it has not ended.`} ${heard}${heard ? `shell.exec {stop: "${id}"} ends it. ` : ''}${mine ? 'I need not wait for it: its output comes to me by itself' : 'Its output goes to the one of me who started it'}. Output so far:\n${sofar || '(none yet)'}`);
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
type BackgroundRow = { agentId: string; command: string; tool?: true; taskId?: string; conversationId?: string; waits?: true };
/** The one wake each command has: its end, or a restart, takes the place of a word not read yet. */
const wakeKey = (id: string): string => `command:${id}`;

/** Who is working: live commands, including those a part left running. Never recovery rows.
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
          if (workStopSignal(s)?.aborted) tellStopped(s, { ...value, id }, `${ownName(value, id)} was stopped: ${ALL_STOPPED}.`);
          else s.wakes.wake({ agentId: value.agentId, reason: 'retry', ...(value.taskId ? { taskId: value.taskId } : value.conversationId ? { conversationId: value.conversationId } : {}),
            note: afterRestart(`my ${value.tool ? 'call' : 'background command'} "${value.command}"`, value.waits) });
        }
        kv.delete(BACKGROUND_NS, key);
      });
      if (value?.agentId) woken++;
    } catch (error) { s.log?.warn('background command not recovered', { error: String(error) }); }
  }
  return woken;
}

/** The first words of the answer to a call that goes on. */
function leaves(how: 'news' | 'start' | 'time', id: string, ran: number, words: readonly Word[]): string {
  if (how === 'start') return `Started as ${id}; it runs by itself.`;
  const still = `till running after ${ran} s, as ${id}; nothing was stopped, it goes on by itself.`;
  return how === 'news' ? `Something came in for me, so this call answers now: s${still}` : words.some((word) => 'quiet' in word) ? `No sign of work: s${still}` : `S${still}`;
}
/** What its notes call it. */
const ownName = (of: { command: string; tool?: true }, id: string): string => `My ${of.tool ? 'call' : 'background command'} "${of.command}" (${id})`;
/** A note holds 4,000 characters (wakes/queue.ts): what a longer output shows of its start and its end; all of it stands in its log. */
const [WHOLE, START, END] = [3200, 700, 2300];
function shown(text: string, file: string): string {
  if (text.length <= WHOLE) return text;
  return `${text.slice(0, START)}\n[… ${text.length - START - END} characters left out here; all of it: ${file}]\n${text.slice(-END)}`;
}
/** Pictures of a late output as files: a note holds only text. */
async function pictures(out: ToolOutput, base: string): Promise<string[]> {
  const files: string[] = [];
  for (const part of out.content) {
    if (part.type !== 'image') continue;
    const file = `${base}-${files.length + 1}.${part.mime === 'image/jpeg' ? 'jpg' : part.mime.slice(part.mime.indexOf('/') + 1)}`;
    await writeFile(file, Buffer.from(part.dataBase64, 'base64'));
    files.push(file);
  }
  return files;
}

/** Keeps a call that left its turn (waits/late.ts) from here to its end: its row, its log, whom its output reaches. Its time limit is its
 *  own (command.ts). `given`: when it was called; `heard`: what its call heard of it last; `how`: why it leaves. Returns the answer of its call. */
export function follow(ctx: ToolContext, call: Called & { id: string; work: ReturnType<typeof workTask>; news: News; given: number; stop: () => void; done: Promise<ToolOutput>; about: Runs; heard: Word[]; how: 'news' | 'start' | 'time' }): ToolOutput {
  const { id, work, news, about } = call;
  const agentId = ctx.agent.id;
  const { taskId } = work;
  // Round 18: its output, masked line by line before the write, goes to a log file files.read can follow while it runs.
  const dir = path.join(ctx.services.paths?.data ?? os.tmpdir(), 'logs', 'background');
  const file = path.join(dir, `${id}.log`);
  const sofar = call.how === 'start' ? '' : (about.sofar?.() ?? '').slice(-2000); // before its lines go to the log
  const heard = [...call.heard, ...news.take()].map((word) => `It ${wordText(word)} `).join('');
  const last = heard && news.open().slice(-700);
  const unread = `${heard}${last && !sofar.includes(last) ? `Its last line, not in the log yet: ${last}\n` : ''}`;
  const run: Running = { id, agentId, db: ctx.services.db, conversationId: ctx.conversationId ?? ctx.split?.parentConversationId, words: call.words, news, ...work, controller: new AbortController(), file, started: call.given, reading: { now: 0 }, done: call.done, begun: about.started, turn: about.turn, ahead: about.ahead };
  run.controller.signal.addEventListener('abort', call.stop, { once: true });
  background.set(id, run);
  const changed = () => { ctx.services.bus?.emit?.('jobs.changed', {}); };
  run.controller.signal.addEventListener('abort', changed, { once: true });
  const target = taskId ? { taskId } : ctx.conversationId ? { conversationId: ctx.conversationId } : {};
  const command = call.command.trim().replace(/\s+/g, ' ').slice(0, 120); // one line: the first line of its end says which command and how it ended
  const { splits } = ctx.services;
  const splitId = ctx.split?.splitId;
  if (splitId) {
    try {
      const stop = (why: string) => { run.stopped = why; run.controller.abort(); };
      if (splits?.commandStarted?.(splitId, { id, command, log: file, line: call.words.runs, stop })) run.part = { splitId, comesBack: () => { const part = splits.get(splitId); return part !== undefined && !SPLIT_TERMINAL.includes(part.split.status); } };
    } catch (error) { ctx.services.log?.warn('background command not handed to its part', { splitId, error: String(error) }); }
  }
  let writing = mkdir(dir, { recursive: true }).then(() => writeFile(file, `$ ${command}\n`)).catch(() => {});
  const log = (text: string) => { writing = writing.then(() => appendFile(file, text)).catch(() => {}); };
  // One kv row while it runs: a restart before it ends wakes its agent once (recoverBackground) instead of never. A part's has its own.
  const row = `${agentId} ${taskId ?? ''} ${id}`;
  const kv = ctx.services.db ? new KvRepo(ctx.services.db) : undefined;
  const record = (waits?: true) => { if (!run.part) try { kv?.set(BACKGROUND_NS, row, { agentId, command, ...(call.tool ? { tool: true as const } : {}), ...target, ...(waits ? { waits } : {}) } satisfies BackgroundRow, Date.now()); } catch (error) { ctx.services.log?.warn('background command not recorded', { error: String(error) }); } };
  record();
  const name = ownName({ command, tool: call.tool }, id);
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
  const ended = (out: ToolOutput, files: string[]) => {
    background.delete(id);
    changed();
    allWork?.removeEventListener('abort', stopAll);
    const text = [out.content.map((part) => (part.type === 'text' ? part.text : '')).filter(Boolean).join('\n'), ...files.map((each) => `Picture: ${each}`)].filter(Boolean).join('\n');
    log(`${about.move ? '' : `${text}\n`}\n[ended: ${run.stopped ?? (call.tool ? (out.isError ? 'failed' : 'done') : text.split('\n', 1)[0])}]\n`);
    // A wait of whoever started it has the end in its result. Not after "Stop all": that ends the waiting turn in the same moment, before it reads anything.
    const awaited = run.reading.now > 0 && run.stopped !== ALL_STOPPED;
    try {
      // 'schedule': automatic, as a watch's wake – it counts against the task's brake. A stopped one wakes nobody:
      // its agent or the person ended it on purpose, and a wake would restart work the person stopped. After "Stop all" its agent
      // reads it once that work goes on (tasks/stop-notices.ts).
      const note = `${name} ${run.stopped ? `was stopped: ${run.stopped}.` : call.tool ? `${out.isError ? 'failed' : 'ended'}:\n${shown(text, file)}` : `ended – ${shown(text, file)}`}`;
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
  about.move?.(log);
  if (allWork?.aborted) stopAll(); else allWork?.addEventListener('abort', stopAll, { once: true });
  if (queued(run)) { // what it waits for: first the memory, then the command. Its row says so before it starts: `turn` is heard in that moment
    const says = (waits?: true) => {
      if (!run.part) return record(waits);
      try { splits?.commandSays?.(run.part.splitId, id, call.words[waits ? 'queued' : 'runs'], waits); } catch (error) { ctx.services.log?.warn('the words of a background command not kept', { id, error: String(error) }); }
    };
    run.waitingForMemory = true;
    says(true);
    void run.turn?.then((came) => { if (came && background.get(id) === run) { run.waitingForMemory = false; says(); changed(); } });
  }
  changed();
  const over = (out: ToolOutput) => {
    if (!out.content.some((part) => part.type === 'image')) return ended(out, []);
    return pictures(out, path.join(dir, id)).catch((error: unknown) => [`not kept (${String(error).slice(0, 200)})`]).then((files) => ended(out, files));
  };
  void call.done.then(over, (error: unknown) => { ctx.services.log?.warn('late call failed', { id, error: String(error) }); return ended(textResult('It could not be finished.', true), []); });
  const ran = Math.round((Date.now() - (about.started?.() ?? call.given)) / 1000);
  const first = queued(run) ? `Not started yet: this PC is short of memory, and heavy commands run one after another until it is back.${aheadText(run.ahead)} It starts by itself, as ${id}.` : leaves(call.how, id, ran, call.heard);
  const back = `Its output comes to me by itself when it ends${run.part ? `. ${PART_WAITS}` : `${taskId ? `, on ${taskId}` : ''}: while I work, or it wakes me.`}`;
  return textResult(`${first} ${unread}${back} shell.exec {stop: "${id}"} ends it.${about.move ? ` Its log: ${file} (files.read follows it).` : ''}${sofar ? `\nOutput so far:\n${sofar}` : ''}`);
}
