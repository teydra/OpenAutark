// The jobs of one chat, pure (27.12.2026, jobs: five things one agent does are five rows, each reached and stopped on
// its own, and only what needs the person stands out). A job is a running run of the chat (lib/working.ts runsIn: the
// runtime's one rule, so work Manager gave away from here counts and other work does not) or an unfinished task that came
// from this chat (its origin, shared/model/origin.ts). A run and its task are one job; a to-do of the person that asks for a
// job is that job, never a second row. The state is the task's own (tasks/task-state.ts); nothing is stored here, so an
// answered ask leaves by itself.
// Owns: which jobs a chat has, their state and order, a row's title and words, which fold away and the fold's words. Never: the store, rpc, the DOM or
// a clock – callers pass runs, tasks and the time in.

import type { AgentActivity } from '../../shared/model/runs.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { originChat } from '../../shared/model/origin.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { TASK_STATE_WORDS, taskState } from '../tasks/task-state.ts';
import { holdsRun, sinceText, waitingLine } from '../tasks/waiting.ts';

export type JobState = 'needs-you' | 'working' | 'waiting' | 'paused' | 'open';

export interface ChatJob {
  /** The run's id while one works on it, else the task's. */
  key: string;
  state: JobState;
  run?: AgentActivity;
  task?: TaskView;
  /** The person's open to-do that asks for this job: where a tap leads. */
  ask?: string;
}

export interface JobSource {
  chatId: string;
  runs: readonly AgentActivity[];
  tasks: ReadonlyMap<string, TaskView>;
  now: number;
  zone?: string;
  /** The to-do of a step held in this chat itself (tasks/asks.ts heldIn), if one is. */
  held?: string;
}

/** The chat's jobs: what needs the person first, then what runs (in start order), then the rest by age. */
export function chatJobs(source: JobSource): ChatJob[] {
  const { chatId, runs, tasks, now, zone } = source;
  const open = [...tasks.values()].filter((task) => !isFinished(task.status) && task.kind !== 'quest');
  const asks = new Map<string, string>(); // job → the person's open to-do that asks for it
  for (const todo of open) {
    const work = todo.ledger?.askedFor;
    if (work && isMine(todo) && !asks.has(work)) asks.set(work, todo.id);
  }
  for (const task of open) {
    const todo = task.waitingOn?.ids?.map((id) => tasks.get(id)).find((one) => one && isMine(one) && !isFinished(one.status));
    if (todo && !asks.has(task.id)) asks.set(task.id, todo.id);
  }

  const steps = open.filter((todo) => isMine(todo) && (todo.ledger?.askedRun ?? todo.ledger?.askedFor) !== undefined);
  const live = (runId: string) => runs.some((run) => run.runId === runId);
  // an ask that names no run (an older app's) is the chat's own turn's – where two run here, neither is guessed: its card stands in the chat
  const turns = runs.filter((run) => !run.split && !run.taskId);
  const unnamed = source.held !== undefined && tasks.get(source.held)?.ledger?.askedRun === undefined ? source.held : undefined;

  const jobs: ChatJob[] = [];
  const shown = new Set<string>();
  for (const run of runs) {
    const task = run.taskId ? tasks.get(run.taskId) : undefined;
    const ask = steps.find((todo) => holdsRun(todo, run, live))?.id ?? (turns.length === 1 && turns[0] === run ? unnamed : undefined);
    jobs.push({ key: run.runId, state: ask ? 'needs-you' : 'working', run, ...(task ? { task } : {}), ...(ask ? { ask } : {}) });
    if (run.taskId) shown.add(run.taskId);
    if (ask) shown.add(ask);
  }

  const rest: ChatJob[] = [];
  for (const task of open) {
    if (shown.has(task.id) || isMine(task) || originChat(task.origin) !== chatId) continue;
    const ask = asks.get(task.id);
    const asked = ask !== undefined && shown.has(ask); // the row of the turn or job it holds already leads there: one question, one row
    if (asked && tasks.get(ask)!.ledger?.askedFor === task.id) continue;
    const own = taskState({ ...task, steps: [] }, now, zone); // a part that needs the person is a row of its own
    const needs = !asked && (own === 'needs-you' || (ask !== undefined && own !== 'paused' && taskState({ ...tasks.get(ask)!, steps: [] }, now, zone) === 'needs-you'));
    rest.push({ key: task.id, state: needs ? 'needs-you' : own === 'needs-you' ? 'waiting' : (own as JobState), task, ...(needs && ask ? { ask } : {}) });
    if (needs && ask) shown.add(ask);
  }
  for (const todo of open) {
    if (shown.has(todo.id) || !isMine(todo) || originChat(todo.origin) !== chatId) continue;
    if (taskState({ ...todo, steps: [] }, now, zone) !== 'needs-you') continue; // a later or own reminder asks for nothing now
    rest.push({ key: todo.id, state: 'needs-you', task: todo, ask: todo.id });
  }
  rest.sort((a, b) => a.task!.createdAt - b.task!.createdAt || (a.key < b.key ? -1 : 1));

  const all = [...jobs, ...rest];
  return [...all.filter((job) => job.state === 'needs-you'), ...all.filter((job) => job.state === 'working'), ...all.filter((job) => job.state !== 'needs-you' && job.state !== 'working')];
}

/** What always has its own row (needs the person, or works now) and what folds under one quiet line. */
export function foldJobs(jobs: readonly ChatJob[]): { rows: ChatJob[]; folded: ChatJob[] } {
  const stands = (job: ChatJob) => job.state === 'needs-you' || job.state === 'working';
  return { rows: jobs.filter(stands), folded: jobs.filter((job) => !stands(job)) };
}

/** How long a paused job keeps the fold's line on screen by itself, so its Resume stays in reach. */
const PAUSED_SHOWN_MS = 24 * 3_600_000;

/** Whether the fold's line stands: beside other rows, or alone while a job was paused within the last day. A quiet chat stays quiet. */
export function foldStands(rows: readonly ChatJob[], folded: readonly ChatJob[], now: number): boolean {
  if (!folded.length) return false;
  return rows.length > 0 || folded.some((job) => job.state === 'paused' && now - (job.task?.waitingOn?.since ?? 0) < PAUSED_SHOWN_MS);
}

/** The fold's line: one job by its name ("Also paused: Order the banners"), several counted ("3 more: 2 waiting, 1 paused"); alone, without
 *  the "also" and the "more" ('' when nothing folds). */
export function foldText(folded: readonly ChatJob[], alone = false): string {
  const title = folded.length === 1 ? folded[0].task?.title : undefined;
  if (title) return alone ? `${folded[0].state[0].toUpperCase()}${folded[0].state.slice(1)}: ${title}` : `Also ${folded[0].state}: ${title}`;
  const parts = (['waiting', 'paused', 'open'] as const)
    .map((state) => ({ state, count: folded.filter((job) => job.state === state).length }))
    .filter((part) => part.count > 0)
    .map((part) => `${part.count} ${part.state}`)
    .join(', ');
  return !parts || alone ? parts : `${folded.length} more: ${parts}`;
}

/** The job's name on its row: its task's title. A part's label already says it (live-text.ts), a turn in the chat itself has
 *  none, in the task's own room it stands above, and work from elsewhere that only wrote here keeps its title to itself. */
export function jobTitle(job: ChatJob, chatId: string): string | undefined {
  const { run, task } = job;
  if (!task || run?.split || task.id === chatId) return undefined;
  return originChat(task.origin) === chatId || run?.conversationId === chatId ? task.title : undefined;
}

export interface JobWords {
  tasks: ReadonlyMap<string, TaskView>;
  nameOf: (id: string) => string;
  now: number;
  zone?: string;
  /** Its owner's work waits for an AI model (lib/working.ts heldTask). */
  waitsForAi?: boolean;
}

/** What a job without a run says beside its title: the question it needs an answer to, what it waits on, or when it starts. */
export function jobText(job: ChatJob, words: JobWords): string {
  const { tasks, nameOf, now, zone } = words;
  const task = job.task;
  if (!task) return TASK_STATE_WORDS[job.state];
  if (job.state === 'needs-you') {
    const ask = job.ask !== undefined && job.ask !== task.id ? tasks.get(job.ask)?.title : undefined;
    const why = ask ?? (task.waitingOn?.on === 'who' ? task.waitingOn.why : undefined);
    return why ? `${TASK_STATE_WORDS['needs-you']}: ${why}` : TASK_STATE_WORDS['needs-you'];
  }
  if (job.state === 'working') return TASK_STATE_WORDS.working;
  if (words.waitsForAi) return 'Waiting for an AI model';
  const waiting = waitingLine(task, nameOf, now, zone);
  if (waiting) return waiting;
  return task.at !== undefined && task.at > now ? `Starts ${sinceText(task.at, now, zone)}` : TASK_STATE_WORDS[job.state];
}
