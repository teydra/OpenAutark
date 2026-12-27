// The static "waiting on … since" line of a task bubble: who or what the work waits on, since when and why – "Paused
// by you since …" for work the person stopped (shared isPaused) – and the detail's one sentence of state (stateLine).
// 04.12.2026: a task room's resting line in the chat header (roomLine – the task opens as its room's chat).
// Owns: those texts (unit-tested in test/unit/ui/task-waiting.test.ts).
// Never: imports the store, rpc or the DOM – names come in from the caller.

import { isFinished, isPaused, type TaskView } from '../../shared/model/tasks.ts';
import { wallOf } from '../../shared/text/when.ts';
import { listTime, plainPreview, time } from '../lib/format.ts';
import { clockText, dateText } from './when-text.ts';

/** What a work task says while its agent's step waits for the person's click on a permission card (tasks/asks.ts finds the card). */
export const WAITS_FOR_YOU = 'Waits for you: allow a step';

type Waiting = Pick<TaskView, 'status' | 'waitingOn'>;

/**
 * Whether Pause is offered: work of an agent or the team that is not over and not paused (a person's own to-do has Later). Not while
 * it waits on somebody or something outside: a pause takes that wait off the task and Resume does not bring it back (runtime/tasks/owners.ts).
 */
export function canPause(task: Pick<TaskView, 'status' | 'waitingOn' | 'assigneeKind'>): boolean {
  if (isFinished(task.status) || isPaused(task) || task.assigneeKind === 'human') return false;
  return task.status !== 'waiting' || task.waitingOn?.on === 'task';
}

/**
 * Whether an open permission ask holds this run: the run it names, so a held split part never marks its agent's
 * other work. Once that run is over (it asked and ended), or in an ask of an app before 27.12.2026, it is its task's run.
 */
export function holdsRun(ask: Pick<TaskView, 'ledger'>, run: { runId?: string; taskId?: string; split?: object }, live: (runId: string) => boolean): boolean {
  const named = ask.ledger?.askedRun;
  if (named !== undefined && named === run.runId) return true;
  return !run.split && run.taskId !== undefined && ask.ledger?.askedFor === run.taskId && (named === undefined || !live(named));
}

/** A moment with its day: "Thu 26 Nov 21:20" (the agents' tasks.list form), "21:20" alone only today when `today` allows it. */
export function sinceText(ms: number, now: number, zone?: string, today = true): string {
  const day = wallOf(ms, zone).date;
  const clock = zone ? clockText(ms, zone) : time(ms); // the person's zone where the caller has it, else the device's
  return today && day === wallOf(now, zone).date ? clock : `${dateText(day)} ${clock}`;
}

/** "10:14" today, else the list's day with the time ("Mon 10:14", "12.10 10:14"), so an older time never reads as today's. */
function at(ms: number, now: number): string {
  const day = listTime(ms, now);
  const clock = time(ms);
  return day === clock ? clock : `${day} ${clock}`;
}

/** Who a wait names, in the person's words (their own id is "you"). */
function whoOf(task: Waiting, nameOf: (id: string) => string): string {
  const wait = task.waitingOn!;
  if (wait.on === 'who' || wait.on === 'paused') return !wait.who || wait.who === 'human' ? 'you' : nameOf(wait.who); // a pause: who stopped it
  if (wait.on === 'task') return (wait.ids?.length ?? 0) > 1 ? `${wait.ids!.length} tasks` : 'a task';
  return '';
}

/** "Waiting on Mara since 10:14 · why"; a wait of an earlier day with its date ("since Thu 26 Nov 21:20"). */
export function waitingLine(task: Waiting, nameOf: (id: string) => string, now = Date.now(), zone?: string): string | null {
  if (task.status !== 'waiting' || !task.waitingOn) return null;
  const wait = task.waitingOn;
  const since = sinceText(wait.since, now, zone);
  if (isPaused(task)) return `Paused by ${whoOf(task, nameOf)} since ${since}`;
  const who = whoOf(task, nameOf);
  return `${who ? `Waiting on ${who}` : 'Waiting'} since ${since} · ${plainPreview(wait.why, 90)}`;
}

type Stated = Waiting & Pick<TaskView, 'assigneeKind' | 'assigneeId' | 'running' | 'completedAt' | 'updatedAt'>;

/**
 * The task detail's one sentence of state – "Mara is on it" only while a turn really runs, "Waiting on you since 10:14",
 * "Done 10:14" (an earlier day: "Done Mon 10:14"), "Dropped"; an owner's open work between turns is "Mara has it" –
 * with `waitsForAi` (08.12.2026: no account can run the owner's work now) "Waiting for an AI model"; with `asking`
 * (09.12.2026: its agent's step waits for the person's click on a permission card, asks.ts) "Waits for you: allow a step".
 */
export function stateLine(task: Stated, nameOf: (id: string) => string, now = Date.now(), zone?: string, waitsForAi = false, asking = false): string {
  if (task.status === 'done') return `Done ${at(task.completedAt ?? task.updatedAt, now)}`;
  if (task.status === 'dropped') return 'Dropped';
  if (asking) return WAITS_FOR_YOU;
  const waiting = waitingLine(task, nameOf, now, zone);
  if (waiting) return waiting;
  if (task.assigneeKind === 'team') return 'Autark picks its owner';
  if (task.assigneeKind === 'human') return task.assigneeId && task.assigneeId !== 'human' ? `${nameOf(task.assigneeId)} has it` : 'Yours';
  const owner = task.assigneeId ? nameOf(task.assigneeId) : '';
  if (task.running) return `${owner || 'An agent'} is on it`;
  if (waitsForAi) return 'Waiting for an AI model';
  return owner ? `${owner} has it` : 'Open';
}

type Roomed = Stated & Pick<TaskView, 'kind' | 'createdBy'>;

/**
 * A task room's resting line under the chat header's title (04.12.2026): the person's own open to-do is "Yours" ("Yours ·
 * from Mara" when someone else made it), every other task its stateLine.
 */
export function roomLine(task: Roomed, nameOf: (id: string) => string, now = Date.now(), zone?: string, waitsForAi = false, asking = false): string {
  const own = task.assigneeKind === 'human' && (!task.assigneeId || task.assigneeId === 'human') && task.kind !== 'quest';
  if (!own || task.status === 'done' || task.status === 'dropped') return stateLine(task, nameOf, now, zone, waitsForAi, asking);
  return task.createdBy === 'human' ? 'Yours' : `Yours · from ${nameOf(task.createdBy)}`;
}
