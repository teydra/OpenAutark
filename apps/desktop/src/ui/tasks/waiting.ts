// The static "waiting on … since" line of a task bubble: who or what the work waits on, since when and why – "Paused
// by you since …" for work the person stopped (shared isPaused) – the detail's one sentence of state (stateLine) and
// whether the detail offers Resume, and the work's age ("Created on …", "Stuck since …") for At work and the detail.
// 04.12.2026: a task room's resting line in the chat header (roomLine – the task opens as its room's chat).
// Owns: those texts and the Resume rule (unit-tested in test/unit/ui/task-waiting.test.ts).
// Never: imports the store, rpc or the DOM – names come in from the caller.

import { stuckOf } from '../../shared/model/task-stuck.ts';
import { isPaused, waitCheckOf, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { wallOf } from '../../shared/text/when.ts';
import { listTime, plainPreview, time } from '../lib/format.ts';
import { clockText, dateText } from './when-text.ts';

type Waiting = Pick<TaskView, 'status' | 'waitingOn'>;

/** A moment with its day: "Thu 26 Nov 21:20" (the agents' tasks.list form), "21:20" alone only today when `today` allows it. */
export function sinceText(ms: number, now: number, zone?: string, today = true): string {
  const day = wallOf(ms, zone).date;
  const clock = zone ? clockText(ms, zone) : time(ms); // the person's zone where the caller has it, else the device's
  return today && day === wallOf(now, zone).date ? clock : `${dateText(day)} ${clock}`;
}

/**
 * The work's age as the agents' tasks.list says it (Mika's S9 review 27.11.2026): "Created on Thu 26 Nov 21:20" always;
 * "Stuck since …" only while the views' one stuck rule (shared/model/task-stuck.ts) calls it stuck.
 */
export function ageOf(task: Pick<Task, 'assigneeKind' | 'status' | 'waitingOn' | 'ledger' | 'at' | 'createdAt'>, now: number, zone?: string): { created: string; stuck?: string } {
  const stuck = stuckOf(task, now);
  return { created: `Created on ${sinceText(task.createdAt, now, zone, false)}`, stuck: stuck ? `Stuck since ${sinceText(stuck.since, now, zone, false)}` : undefined };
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

/**
 * bridge 0.3.31 (runtime/bridge/wait-text-1205.ts): the small note under a waiting task whose old free-text wait could not be
 * tied to one person, task or date – and/or whose follow-up date had passed and was not moved. Undefined for every other task.
 */
export function waitCheckNote(task: Pick<Task, 'status' | 'waitingOn' | 'ledger'>, now = Date.now(), zone?: string): string | undefined {
  const check = waitCheckOf(task);
  if (!check) return undefined;
  const parts: string[] = [];
  if (check.review) parts.push('Please check this wait – it could not be tied to one person, task or date, so it stays as written.');
  if (check.expired) parts.push(`Its follow-up date (${sinceText(check.expired.until, now, zone, false)}) had passed – not moved.`);
  return parts.join(' ');
}

type Stated = Waiting & Pick<TaskView, 'assigneeKind' | 'assigneeId' | 'running' | 'completedAt' | 'updatedAt'>;

/**
 * The task detail's one sentence of state – "Mara is on it" only while a turn really runs, "Waiting on you since 10:14",
 * "Done 10:14" (an earlier day: "Done Mon 10:14"), "Dropped"; an owner's open work between turns is "Mara has it".
 */
export function stateLine(task: Stated, nameOf: (id: string) => string, now = Date.now(), zone?: string): string {
  if (task.status === 'done') return `Done ${at(task.completedAt ?? task.updatedAt, now)}`;
  if (task.status === 'dropped') return 'Dropped';
  const waiting = waitingLine(task, nameOf, now, zone);
  if (waiting) return waiting;
  if (task.assigneeKind === 'team') return 'Autark picks its owner';
  if (task.assigneeKind === 'human') return task.assigneeId && task.assigneeId !== 'human' ? `${nameOf(task.assigneeId)} has it` : 'Yours';
  const owner = task.assigneeId ? nameOf(task.assigneeId) : '';
  if (task.running) return `${owner || 'An agent'} is on it`;
  return owner ? `${owner} has it` : 'Open';
}

type Roomed = Stated & Pick<TaskView, 'kind' | 'createdBy'>;

/**
 * A task room's resting line under the chat header's title (04.12.2026): the person's own open to-do is "Yours" ("Yours ·
 * from Mara" when someone else made it), every other task its stateLine.
 */
export function roomLine(task: Roomed, nameOf: (id: string) => string, now = Date.now(), zone?: string): string {
  const own = task.assigneeKind === 'human' && (!task.assigneeId || task.assigneeId === 'human') && task.kind !== 'quest';
  if (!own || task.status === 'done' || task.status === 'dropped') return stateLine(task, nameOf, now, zone);
  return task.createdBy === 'human' ? 'Yours' : `Yours · from ${nameOf(task.createdBy)}`;
}

/** Resume in the task detail: only for work the person paused – tasks.update status 'open' ends the pause and its owner goes on. */
export function canResume(task: Waiting): boolean {
  return isPaused(task);
}
