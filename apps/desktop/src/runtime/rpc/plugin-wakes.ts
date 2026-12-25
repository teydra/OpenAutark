// What a plugin's task call costs in its account (chat/plugin-account.ts), and when it is refused for that. Two limits:
//  - the account, 60 wakes of agents an hour and 200 a day, its lines included. While it rests, a call that would wake an agent
//    is refused; one that wakes nobody always goes, however many there are: a to-do for the person, a change to it, its end.
//  - 100 times a day it hands agents work, or changes work they have.
// Refused before anything is written, because what a write sets off (events, lines, wakes) is not taken back. So this file says
// beforehand whether an agent would hear of it, rather once too often, and what really woke is counted either way.
// Owns: those two answers for tasks.create, update, give and finish of a plugin. Never: whose task it is (plugin-writes.ts), or
// who wakes (tasks/lifecycle.ts).

import { SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { isFinished, isPaused, ownerOf, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { PLUGIN_ACCOUNT, pluginAccount } from '../chat/plugin-account.ts';
import type { RuntimeServices } from '../contracts.ts';
import { waitingOnTask } from '../tasks/depends.ts';
import { giversNearestFirst } from '../tasks/givers.ts';

/** Work it hands agents in a day, a change to their work included. */
export const PLUGIN_GIVES_A_DAY = 100;
const DAY = 24 * 3_600_000;
const given = new WeakMap<object, Map<string, number[]>>();

/** `work`: it hands an agent work or changes it; `hears`: an agent hears of the end; `nobody`: no agent wakes. */
export type Cost = 'work' | 'hears' | 'nobody';

const isAgent = (id: string): boolean => id !== '' && id !== SYSTEM_ID && !isHumanActor(id) && !isPluginAuthor(id);

/** Open work of an agent; what nobody has yet is nobody's. */
export const isAgentWork = (task: Task): boolean => task.assigneeKind !== 'human' && ownerOf(task) !== '';

/** What naming `to` as the receiver costs ('team' is placed with an agent in a moment). */
export const costOf = (to: string): Cost => (isHumanActor(to) ? 'nobody' : 'work');

/** What the end of this task costs: an agent hears of it when it owns the quest, handed the task on, or has work waiting for it. */
export function endCost(s: RuntimeServices, task: TaskView): Cost {
  const hears = (other: Task | undefined): boolean => other !== undefined && !isFinished(other.status) && !isPaused(other) && isAgentWork(other);
  if (task.parentId && hears(s.tasks.get(task.parentId))) return 'hears';
  if (giversNearestFirst(task).some((giver) => isAgent(giver) && giver !== ownerOf(task))) return 'hears';
  const ending = [task, ...task.steps.filter((todo) => !isFinished(todo.status))]; // a quest closes what is open in it
  return ending.some(({ id }) => waitingOnTask(s.db, id).some((waiting) => hears(s.tasks.get(waiting)))) ? 'hears' : 'nobody';
}

/** The chat a task's work is talked about in: the one of the quest it is in. A person's line there takes its wakes out again. */
function chatOf(s: RuntimeServices, taskId: string | null | undefined): string | undefined {
  let top = taskId ?? undefined;
  for (let task = top ? s.tasks.get(top) : undefined; task?.parentId; task = s.tasks.get(task.parentId)) top = task.parentId;
  return top;
}

const givesOf = (s: RuntimeServices, plugin: string): number[] => (given.get(s.db)?.get(plugin) ?? []).filter((at) => at > s.clock.now() - DAY);

function setGives(s: RuntimeServices, plugin: string, times: number[]): void {
  if (!given.has(s.db)) given.set(s.db, new Map());
  given.get(s.db)!.set(plugin, times);
}

function limited(plugin: string, message: string): WorkforceError {
  return new WorkforceError('rate_limited', message, { details: { plugin } });
}

/** Refused while the limits leave no room for what it costs. */
function room(s: RuntimeServices, plugin: string, cost: Cost): void {
  if (cost === 'nobody') return;
  const full = pluginAccount(s).full(plugin, s.clock.now());
  if (full) {
    const most = full === 'hour' ? `${PLUGIN_ACCOUNT.perHour} times in an hour` : `${PLUGIN_ACCOUNT.perDay} times in a day`;
    throw limited(plugin, `The lines and tasks of this plugin woke agents ${most}, and that is the most they can. It goes on by itself once half of that is left. What still goes: a task for the person ('human'), the end of a task no agent waits for, and a line, which stands in its chat and wakes nobody.`);
  }
  if (cost === 'work' && givesOf(s, plugin).length >= PLUGIN_GIVES_A_DAY) {
    throw limited(plugin, `This plugin gave the agents work ${PLUGIN_GIVES_A_DAY} times in the last 24 hours, and that is the most it can. A task for the person ('human') still goes.`);
  }
}

/**
 * `write` when the limits leave room for its `cost`, and then what it woke is counted; a write that fails costs only what woke.
 * All of it runs in one step: nothing else comes between the look and the count. `place`: the task whose chat it belongs to.
 */
export function onAccount(s: RuntimeServices, plugin: string, cost: Cost, place: string | null | undefined, write: () => Promise<TaskView>): Promise<TaskView>;
export function onAccount(s: RuntimeServices, plugin: string, cost: Cost, place: string | null | undefined, write: () => TaskView): TaskView;
export function onAccount(s: RuntimeServices, plugin: string, cost: Cost, place: string | null | undefined, write: () => TaskView | Promise<TaskView>): TaskView | Promise<TaskView> {
  room(s, plugin, cost);
  const now = s.clock.now();
  const account = pluginAccount(s);
  const chat = chatOf(s, place);
  let result!: TaskView | Promise<TaskView>;
  const woke = account.counting(s.wakes, plugin, now, chat, () => { result = write(); });
  if (cost !== 'work') return result;
  const later = woke.length ? undefined : account.add(plugin, now, chat); // its agent hears later: at the task's time, or once one is chosen
  setGives(s, plugin, [...givesOf(s, plugin), now]);
  if (!(result instanceof Promise)) return result;
  return result.then((task) => {
    if (!chat) for (const wake of later ? [later] : woke) wake.chat = chatOf(s, task.id); // a new task: its chat is its own
    return task;
  }, (error: unknown) => { // it failed, and calls that came meanwhile have counted too: only its own go
    if (later) account.drop(plugin, later);
    const gives = givesOf(s, plugin);
    if (gives.includes(now)) setGives(s, plugin, gives.toSpliced(gives.indexOf(now), 1));
    throw error;
  });
}
